from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import httpx

from cache_db import CivicCache
from validate import SourceChunk, normalize_whitespace

FEDERAL_REGISTER_API = "https://www.federalregister.gov/api/v1/documents.json"


def _utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def fetch_federal_register_rules(
    cache: CivicCache,
    *,
    limit: int = 2,
    refresh: bool = False,
    offline: bool = False,
) -> list[dict[str, Any]]:
    """
    Fetch recent federal proposed/final rules relevant to Houston & Texas
    (flooding, FEMA, EPA, DOT/transit, energy, Gulf Coast) via Federal Register v1 REST API (no key).
    """
    params = (
        "per_page=20"
        "&order=newest"
        "&conditions[publication_date][gte]=2026-06-01"
        "&conditions[type][]=PRORULE"
        "&conditions[type][]=RULE"
        "&conditions[term]=Texas"
    )
    url = f"{FEDERAL_REGISTER_API}?{params}"
    cached = None if refresh else cache.get("federal_register", url)

    if cached is not None:
        payload = cached["payload"]
        fetched_at = cached["fetched_at"]
    elif offline:
        return []
    else:
        with httpx.Client(timeout=20.0, follow_redirects=True) as client:
            resp = client.get(url, headers={"Accept": "application/json"})
            resp.raise_for_status()
            payload = resp.json()
        fetched_at = cache.set("federal_register", url, payload)

    results: list[dict[str, Any]] = []
    for doc in payload.get("results", []):
        doc_num = normalize_whitespace(doc.get("document_number") or "")
        title = normalize_whitespace(doc.get("title") or "")
        abstract = normalize_whitespace(doc.get("abstract") or "")
        html_url = doc.get("html_url") or ""
        pub_date = doc.get("publication_date")
        doc_type = doc.get("type") or "Rule"
        agencies = ", ".join(
            a.get("name", "") for a in (doc.get("agencies") or []) if a.get("name")
        )

        if not doc_num or not title or len(abstract) < 40 or not html_url.startswith("https://"):
            continue

        status = "Open Comment / Proposed Rule" if doc_type == "Proposed Rule" else "Published Final Rule"
        chunk_text = f"Document {doc_num} ({agencies}): {title}. {abstract}"
        chunk = SourceChunk(
            chunk_text=chunk_text,
            section_ref=f"Federal Register Doc. {doc_num}",
            source_url=html_url,
            fetched_at=fetched_at or _utc_now(),
        )
        results.append(
            {
                "id": f"fed-fr-{doc_num.lower()}",
                "officialRef": f"FR Doc. {doc_num}",
                "rawTitle": title,
                "rawAbstract": abstract,
                "agencies": agencies,
                "jurisdiction": "federal",
                "category": "regulation",
                "status": status,
                "actionDate": pub_date,
                "dollarAmount": None,
                "parseStatus": "verified-api",
                "chunk": chunk,
            }
        )
        if len(results) >= limit:
            break

    return results
