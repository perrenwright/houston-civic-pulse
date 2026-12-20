from __future__ import annotations

import ftplib
import io
import xml.etree.ElementTree as ET
from datetime import datetime, timezone
from typing import Any

from cache_db import CivicCache
from validate import SourceChunk, normalize_whitespace

TLC_FTP_HOST = "ftp.legis.state.tx.us"
DEFAULT_SESSION = "90R"


def _utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def fetch_texas_bills_ftp(
    cache: CivicCache,
    *,
    session: str = DEFAULT_SESSION,
    limit: int = 3,
    refresh: bool = False,
    offline: bool = False,
) -> list[dict[str, Any]]:
    """
    Fetch Texas Legislature bills from the official anonymous TLC FTP server
    (ftp://ftp.legis.state.tx.us/bills/{session}/billhistory/house_bills/).
    Avoids scraping capitol.texas.gov HTML.
    """
    cache_url = f"ftp://{TLC_FTP_HOST}/bills/{session}/billhistory/house_bills"
    cached = None if refresh else cache.get("texas_tlc_ftp", cache_url)

    if cached is not None:
        raw_records: list[dict[str, Any]] = cached["payload"]
        fetched_at = cached["fetched_at"]
    elif offline:
        return []
    else:
        raw_records = []
        ftp = ftplib.FTP(TLC_FTP_HOST, timeout=20)
        try:
            ftp.login()  # anonymous keyless login
            # Check whether requested session exists; fall back to latest available session folder
            sessions = ftp.nlst("/bills")
            session_names = [s.split("/")[-1] for s in sessions]
            target_session = session if session in session_names else (
                "90R" if "90R" in session_names else "89R"
            )
            base_dir = f"/bills/{target_session}/billhistory/house_bills"
            subdirs = sorted(ftp.nlst(base_dir))
            xml_files: list[str] = []
            # Prefiled bills typically start at HB00100_HB00199 (HB 1-99 are reserved for Speaker priorities)
            for subdir in subdirs:
                try:
                    entries = [f for f in ftp.nlst(subdir) if f.lower().endswith(".xml")]
                except ftplib.error_perm:
                    continue
                if entries:
                    xml_files.extend(entries[:12])
                if len(xml_files) >= 12:
                    break

            for remote_path in xml_files:
                buf = io.BytesIO()
                ftp.retrbinary(f"RETR {remote_path}", buf.write)
                xml_bytes = buf.getvalue()
                try:
                    root = ET.fromstring(xml_bytes)
                except ET.ParseError:
                    continue

                bill_id = normalize_whitespace(root.attrib.get("bill") or "")
                caption_el = root.find(".//caption")
                caption = normalize_whitespace(caption_el.text if caption_el is not None else "")
                last_action_el = root.find(".//lastaction")
                last_action = normalize_whitespace(
                    last_action_el.text if last_action_el is not None else "Prefiled"
                )
                authors_el = root.find(".//authors")
                authors = normalize_whitespace(authors_el.text if authors_el is not None else "")

                if not bill_id or len(caption) < 35:
                    continue

                raw_records.append(
                    {
                        "session": target_session,
                        "bill": bill_id,
                        "caption": caption,
                        "lastAction": last_action,
                        "authors": authors,
                    }
                )
                if len(raw_records) >= limit * 3:
                    break
        finally:
            try:
                ftp.quit()
            except Exception:
                pass
        fetched_at = cache.set("texas_tlc_ftp", cache_url, raw_records)

    # Prefer Houston/urban-impactful captions (housing, flood, transit, property tax, energy, schools)
    priority_terms = ("flood", "housing", "property tax", "electric", "grid", "school", "water", "transit", "municipal", "county")
    ranked = sorted(
        raw_records,
        key=lambda r: sum(1 for t in priority_terms if t in r["caption"].lower()),
        reverse=True,
    )

    results: list[dict[str, Any]] = []
    for rec in ranked[:limit]:
        sess = rec["session"]
        # TLC XML bill attribute often includes session prefix like "90(R) HB 101"
        raw_bill = rec["bill"]
        clean_bill = raw_bill.split(")", 1)[-1].strip() if ")" in raw_bill else raw_bill
        bill_compact = clean_bill.replace(" ", "")
        source_url = f"https://capitol.texas.gov/BillLookup/History.aspx?LegSess={sess}&Bill={bill_compact}"
        action_date = None
        parts = rec["lastAction"].split(" ")
        if parts and "/" in parts[0]:
            try:
                dt = datetime.strptime(parts[0], "%m/%d/%Y")
                action_date = dt.strftime("%Y-%m-%d")
            except ValueError:
                action_date = None

        chunk_text = (
            f"{sess} {clean_bill} (Author: {rec['authors'] or 'Filed'}; Status: {rec['lastAction']}): "
            f"{rec['caption']}"
        )
        chunk = SourceChunk(
            chunk_text=chunk_text,
            section_ref=f"Texas {sess} {clean_bill} Bill Caption (TLC XML)",
            source_url=source_url,
            fetched_at=fetched_at or _utc_now(),
        )
        results.append(
            {
                "id": f"tx-{sess.lower()}-{bill_compact.lower()}",
                "officialRef": f"{clean_bill} ({sess})",
                "rawTitle": rec["caption"],
                "jurisdiction": "texas",
                "category": "bill",
                "status": rec["lastAction"].split(" ", 2)[-1] if " " in rec["lastAction"] else "Prefiled",
                "actionDate": action_date,
                "dollarAmount": None,
                "parseStatus": "verified-xml",
                "chunk": chunk,
            }
        )

    return results
