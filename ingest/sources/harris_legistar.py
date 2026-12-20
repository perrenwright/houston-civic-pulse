from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any, Optional

import httpx

from cache_db import CivicCache
from validate import SourceChunk, normalize_whitespace

LEGISTAR_BASE = "https://webapi.legistar.com/v1/harriscountytx"
LEGISTAR_PORTAL = "https://harriscountytx.legistar.com/LegislationDetail.aspx"


def _utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _parse_dollar(text: str) -> Optional[float]:
    match = re.search(r"\$\s*([0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]{1,2})?)", text)
    if not match:
        return None
    try:
        return float(match.group(1).replace(",", ""))
    except ValueError:
        return None


def fetch_harris_county_matters(
    cache: CivicCache,
    *,
    limit: int = 4,
    refresh: bool = False,
    offline: bool = False,
) -> list[dict[str, Any]]:
    """
    Fetch recent Harris County Commissioners Court matters from the public Legistar REST/OData API.
    Respects the 1,000 rows/call OData limit via $top.
    """
    url = f"{LEGISTAR_BASE}/matters?$top=60&$orderby=MatterId%20desc"
    cached = None if refresh else cache.get("harris_legistar", url)

    if cached is not None:
        raw_items = cached["payload"]
        fetched_at = cached["fetched_at"]
    elif offline:
        return []
    else:
        with httpx.Client(
            timeout=20.0,
            follow_redirects=True,
            headers={
                "Accept": "application/json",
                "User-Agent": "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36",
            },
        ) as client:
            resp = client.get(url)
            resp.raise_for_status()
            raw_items = resp.json()
        fetched_at = cache.set("harris_legistar", url, raw_items)

    selected: list[dict[str, Any]] = []
    for matter in raw_items:
        title = normalize_whitespace(matter.get("MatterTitle") or matter.get("MatterName") or "")
        file_num = normalize_whitespace(matter.get("MatterFile") or "")
        if not title or len(title) < 40 or not file_num:
            continue
        # Skip purely clerical/blank entries
        lower = title.lower()
        if any(
            skip in lower
            for skip in (
                "minutes of",
                "executive session",
                "proclamation recognizing",
                "notice of a public meeting",
            )
        ):
            continue

        matter_id = matter.get("MatterId")
        guid = matter.get("MatterGuid") or ""
        source_url = (
            f"{LEGISTAR_PORTAL}?ID={matter_id}&GUID={guid}"
            if matter_id and guid
            else "https://harriscountytx.legistar.com/Legislation.aspx"
        )
        intro_date = (matter.get("MatterIntroDate") or "")[:10] or None
        status_name = normalize_whitespace(matter.get("MatterStatusName") or "On Agenda")
        matter_type = normalize_whitespace(matter.get("MatterTypeName") or "Commissioners Court Item")
        body_name = normalize_whitespace(matter.get("MatterBodyName") or "Commissioners Court")

        dollar_val = _parse_dollar(title)
        category = "budget" if ("budget" in lower or "appropriation" in lower or "fund" in lower) else (
            "grant" if "grant" in lower else "ordinance"
        )

        chunk_text = f"File #{file_num} ({matter_type} - {body_name}, Status: {status_name}): {title}"
        chunk = SourceChunk(
            chunk_text=chunk_text,
            section_ref=f"Legistar File #{file_num}",
            source_url=source_url,
            fetched_at=fetched_at or _utc_now(),
        )

        selected.append(
            {
                "id": f"hc-{re.sub(r'[^a-z0-9]+', '-', file_num.lower()).strip('-')}",
                "officialRef": f"File #{file_num}",
                "rawTitle": title,
                "jurisdiction": "harris-county",
                "category": category,
                "status": status_name,
                "actionDate": intro_date,
                "dollarAmount": dollar_val,
                "parseStatus": "verified-api",
                "chunk": chunk,
            }
        )
        if len(selected) >= limit:
            break

    return selected
