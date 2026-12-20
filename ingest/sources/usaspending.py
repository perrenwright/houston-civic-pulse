from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

import httpx

from cache_db import CivicCache
from validate import SourceChunk, normalize_whitespace

USASPENDING_SEARCH_URL = "https://api.usaspending.gov/api/v2/search/spending_by_award/"


def _utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def fetch_houston_federal_grants(
    cache: CivicCache,
    *,
    limit: int = 2,
    refresh: bool = False,
    offline: bool = False,
) -> list[dict[str, Any]]:
    """
    Query USAspending.gov v2 POST spending_by_award for recent federal grants/cooperative agreements
    (award_type_codes 02, 03, 04, 05) awarded to Houston / Harris County recipients.
    """
    cache_key_url = f"{USASPENDING_SEARCH_URL}?city=Houston&state=TX&types=02-05"
    cached = None if refresh else cache.get("usaspending", cache_key_url)

    body = {
        "fields": [
            "Award ID",
            "Recipient Name",
            "Start Date",
            "End Date",
            "Award Amount",
            "Awarding Agency",
            "Awarding Sub Agency",
            "Description",
            "generated_internal_id",
        ],
        "filters": {
            "award_type_codes": ["02", "03", "04", "05"],
            "place_of_performance_locations": [
                {"country": "USA", "state": "TX", "city": "HOUSTON"}
            ],
            "time_period": [
                {"start_date": "2025-10-01", "end_date": "2026-12-31"}
            ],
            "recipient_search_text": ["CITY OF HOUSTON", "HARRIS COUNTY", "METRO"],
        },
        "limit": 15,
        "page": 1,
        "sort": "Award Amount",
        "order": "desc",
    }

    if cached is not None:
        payload = cached["payload"]
        fetched_at = cached["fetched_at"]
    elif offline:
        return []
    else:
        with httpx.Client(timeout=25.0, follow_redirects=True) as client:
            resp = client.post(
                USASPENDING_SEARCH_URL,
                json=body,
                headers={"Content-Type": "application/json", "Accept": "application/json"},
            )
            resp.raise_for_status()
            payload = resp.json()
        fetched_at = cache.set("usaspending", cache_key_url, payload)

    results: list[dict[str, Any]] = []
    for row in payload.get("results", []):
        award_id = normalize_whitespace(str(row.get("Award ID") or ""))
        recipient = normalize_whitespace(str(row.get("Recipient Name") or ""))
        description = normalize_whitespace(str(row.get("Description") or ""))
        agency = normalize_whitespace(str(row.get("Awarding Sub Agency") or row.get("Awarding Agency") or "Federal Agency"))
        amount = row.get("Award Amount")
        start_date = row.get("Start Date")
        internal_id = row.get("generated_internal_id")

        if not award_id or not description or len(description) < 20 or not amount or float(amount) <= 0:
            continue

        amount_num = round(float(amount), 2)
        source_url = (
            f"https://www.usaspending.gov/award/{internal_id}"
            if internal_id
            else "https://www.usaspending.gov/search"
        )
        chunk_text = (
            f"Federal Grant Award {award_id} from {agency} to {recipient} "
            f"in the amount of ${amount_num:,.2f}: {description}"
        )
        chunk = SourceChunk(
            chunk_text=chunk_text,
            section_ref=f"USAspending Award {award_id}",
            source_url=source_url,
            fetched_at=fetched_at or _utc_now(),
        )
        results.append(
            {
                "id": f"fed-grant-{award_id.lower().replace(' ', '-')}",
                "officialRef": f"Grant {award_id}",
                "rawTitle": f"{agency} Grant to {recipient.title()}",
                "rawDescription": description,
                "recipient": recipient,
                "agency": agency,
                "jurisdiction": "federal",
                "category": "grant",
                "status": "Funded Federal Award",
                "actionDate": start_date,
                "dollarAmount": amount_num,
                "parseStatus": "verified-api",
                "chunk": chunk,
            }
        )
        if len(results) >= limit:
            break

    return results
