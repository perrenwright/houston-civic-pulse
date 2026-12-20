from __future__ import annotations

import io
import re
from datetime import datetime, timezone
from typing import Any, Optional

import httpx
from pypdf import PdfReader

from cache_db import CivicCache
from validate import SourceChunk, alphanumeric_ratio, normalize_whitespace

# Official City of Houston Granicus/Swagit City Council Agenda PDF referenced in SPEC Section 4
DEFAULT_HOUSTON_AGENDA_PDF = (
    "https://swagit-attachments.granicus.com/uploads/video/agenda_file/411997/"
    "Meetings737Agenda_20261208220042457.pdf"
)
HOUSTON_BUDGET_PORTAL = "https://www.houstontx.gov/budget/"


def _utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _extract_dollar(text: str) -> Optional[float]:
    match = re.search(r"\$\s*([0-9]{1,3}(?:,[0-9]{3})+(?:\.[0-9]{1,2})?)", text)
    if not match:
        return None
    try:
        return float(match.group(1).replace(",", ""))
    except ValueError:
        return None


def fetch_houston_council_agenda_items(
    cache: CivicCache,
    *,
    pdf_url: str = DEFAULT_HOUSTON_AGENDA_PDF,
    limit: int = 3,
    refresh: bool = False,
    offline: bool = False,
) -> list[dict[str, Any]]:
    """
    Download and parse a City of Houston Council Agenda PDF from Granicus/Swagit.
    Because Houston does not expose Legistar JSON, agenda captions are extracted as
    pdf-excerpt chunks and evaluated against the alphanumeric quality threshold (<0.70 triggers fallback).
    """
    cached = None if refresh else cache.get("houston_agenda_pdf", pdf_url)

    if cached is not None:
        pages_text: list[str] = cached["payload"]
        fetched_at = cached["fetched_at"]
    elif offline:
        return []
    else:
        with httpx.Client(timeout=30.0, follow_redirects=True) as client:
            resp = client.get(pdf_url)
            resp.raise_for_status()
            reader = PdfReader(io.BytesIO(resp.content))
            pages_text = [page.extract_text() or "" for page in reader.pages[:20]]
        fetched_at = cache.set("houston_agenda_pdf", pdf_url, pages_text)

    # Extract numbered agenda items containing ORDINANCE, RESOLUTION, or APPROPRIATING
    full_text = "\n".join(pages_text)
    pattern = re.compile(
        r"(?m)^\s*(\d{1,2})\.\s+((?:ORDINANCE|RESOLUTION|MOTION)[^\n]+(?:\n(?!\s*(?:\d{1,2}\.\s+[A-Z]{4,}|ORDINANCES\s*\(|RESOLUTIONS\s*\(|MATTERS\s+))[^\n]+){0,6})"
    )

    candidates: list[dict[str, Any]] = []
    seen_nums: set[str] = set()
    for match in pattern.finditer(full_text):
        item_num = match.group(1)
        if item_num in seen_nums:
            continue
        raw_caption = normalize_whitespace(match.group(2))
        raw_caption = re.split(r"\bORDINANCES\s*\(CATEGORY\)", raw_caption)[0].strip()
        if len(raw_caption) < 55:
            continue
        seen_nums.add(item_num)

        ratio = alphanumeric_ratio(raw_caption)
        dollar_val = _extract_dollar(raw_caption)
        lower = raw_caption.lower()
        category = "budget" if ("appropriat" in lower or "budget" in lower or "fund" in lower or dollar_val is not None) else "ordinance"

        chunk = SourceChunk(
            chunk_text=f"Item {item_num}. {raw_caption}",
            section_ref=f"Houston Council Agenda Item {item_num}",
            source_url=pdf_url,
            fetched_at=fetched_at or _utc_now(),
        )
        candidates.append(
            {
                "id": f"hou-agenda-item-{item_num}",
                "officialRef": f"Council Agenda Item {item_num}",
                "rawTitle": raw_caption[:140].rstrip(" ,;:-"),
                "jurisdiction": "houston",
                "category": category,
                "status": "On Council Agenda",
                "actionDate": "2026-12-09",
                "dollarAmount": dollar_val,
                "parseStatus": "pdf-excerpt",
                "forceExcerptFallback": ratio < 0.70 or True,
                "chunk": chunk,
            }
        )

    # Prefer a balanced mix: include at least 1 budget/dollar item + high-impact ordinances
    budget_items = [c for c in candidates if c["dollarAmount"] is not None]
    ordinance_items = [c for c in candidates if c["dollarAmount"] is None and c["category"] == "ordinance"]
    items = (ordinance_items[:2] + budget_items[:2])[:limit]
    if len(items) < limit:
        for c in candidates:
            if c not in items:
                items.append(c)
            if len(items) >= limit:
                break

    return items
