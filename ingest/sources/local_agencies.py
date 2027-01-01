from __future__ import annotations

import re
from datetime import datetime, timezone
from typing import Any, Optional

import httpx

from cache_db import CivicCache
from validate import SourceChunk, normalize_whitespace

LEGISTAR_BASE = "https://webapi.legistar.com/v1/harriscountytx"
LEGISTAR_PORTAL = "https://harriscountytx.legistar.com/LegislationDetail.aspx"
USASPENDING_SEARCH_URL = "https://api.usaspending.gov/api/v2/search/spending_by_award/"

BROWSER_UA = (
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) "
    "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36"
)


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


def _detect_legistar_agency(title: str, body_name: str) -> Optional[tuple[str, str]]:
    """Return (slug, canonical agency name) when a Legistar item belongs to a special-purpose local agency."""
    combined = f"{body_name} {title}".lower()
    if "flood control" in combined or "hcfcd" in combined:
        return ("hcfcd", "Harris County Flood Control District (HCFCD)")
    if "toll road" in combined or "hctra" in combined:
        return ("hctra", "Harris County Toll Road Authority (HCTRA)")
    if "harris health" in combined or "hospital district" in combined:
        return ("harris-health", "Harris Health System")
    return None


def fetch_local_agency_legistar_items(
    cache: CivicCache,
    *,
    limit: int = 3,
    refresh: bool = False,
    offline: bool = False,
) -> list[dict[str, Any]]:
    """
    Pull recent Flood Control District (HCFCD), Toll Road Authority (HCTRA), and Harris Health
    items from the official Harris County Legistar OData endpoint.
    """
    url = f"{LEGISTAR_BASE}/matters?$top=100&$orderby=MatterId%20desc"
    cached = None if refresh else cache.get("local_agencies_legistar", url)

    if cached is not None:
        raw_items = cached["payload"]
        fetched_at = cached["fetched_at"]
    elif offline:
        return []
    else:
        with httpx.Client(
            timeout=25.0,
            follow_redirects=True,
            transport=httpx.HTTPTransport(local_address="0.0.0.0"),
            headers={"Accept": "application/json", "User-Agent": BROWSER_UA},
        ) as client:
            resp = client.get(url)
            resp.raise_for_status()
            raw_items = resp.json()
        fetched_at = cache.set("local_agencies_legistar", url, raw_items)

    by_agency: dict[str, list[dict[str, Any]]] = {}
    for matter in raw_items:
        title = normalize_whitespace(matter.get("MatterTitle") or matter.get("MatterName") or "")
        file_num = normalize_whitespace(matter.get("MatterFile") or "")
        body_name = normalize_whitespace(matter.get("MatterBodyName") or "Commissioners Court")
        if not title or len(title) < 45 or not file_num:
            continue
        if any(s in title.lower() for s in ("minutes of", "executive session", "notice of a public meeting")):
            continue

        agency_hit = _detect_legistar_agency(title, body_name)
        if not agency_hit:
            continue
        slug, agency_name = agency_hit

        matter_id = matter.get("MatterId")
        guid = matter.get("MatterGuid") or ""
        source_url = (
            f"{LEGISTAR_PORTAL}?ID={matter_id}&GUID={guid}"
            if matter_id and guid
            else "https://harriscountytx.legistar.com/Legislation.aspx"
        )
        intro_date = (matter.get("MatterIntroDate") or "")[:10] or None
        status_name = normalize_whitespace(matter.get("MatterStatusName") or "On Agenda")
        matter_type = normalize_whitespace(matter.get("MatterTypeName") or "Agency Item")
        dollar_val = _parse_dollar(title)

        lower = title.lower()
        category = (
            "grant"
            if "grant" in lower
            else ("budget" if (dollar_val is not None or "budget" in lower or "fund" in lower or "contract" in lower) else "ordinance")
        )

        chunk_text = f"{agency_name} — File #{file_num} ({matter_type}, Status: {status_name}): {title}"
        chunk = SourceChunk(
            chunk_text=chunk_text,
            section_ref=f"{agency_name} · File #{file_num}",
            source_url=source_url,
            fetched_at=fetched_at or _utc_now(),
        )
        record = {
            "id": f"agency-{slug}-{re.sub(r'[^a-z0-9]+', '-', file_num.lower()).strip('-')}",
            "officialRef": f"{slug.upper()} #{file_num}",
            "rawTitle": title,
            "sourceKind": "legistar",
            "jurisdiction": "local-agency",
            "agency": agency_name,
            "category": category,
            "status": status_name,
            "actionDate": intro_date,
            "dollarAmount": dollar_val,
            "parseStatus": "verified-api",
            "chunk": chunk,
        }
        by_agency.setdefault(slug, []).append(record)

    # Pick diverse representation across HCFCD, HCTRA, and Harris Health (preferring dollar-cited items)
    selected: list[dict[str, Any]] = []
    for slug in ("hcfcd", "hctra", "harris-health"):
        candidates = by_agency.get(slug, [])
        if not candidates:
            continue
        candidates.sort(key=lambda r: (r["dollarAmount"] is not None, r["dollarAmount"] or 0), reverse=True)
        selected.append(candidates[0])

    # Fill up to limit if one agency had no recent items
    if len(selected) < limit:
        for slug in ("hcfcd", "hctra", "harris-health"):
            for rec in by_agency.get(slug, [])[1:]:
                selected.append(rec)
                if len(selected) >= limit:
                    break
            if len(selected) >= limit:
                break

    return selected[:limit]


def _classify_grant_agency(recipient: str) -> Optional[tuple[str, str]]:
    r = recipient.upper()
    if "METROPOLITAN TRANSIT" in r or "METRO" in r:
        return ("metro", "METRO (Harris County Transit)")
    if "PORT OF HOUSTON" in r:
        return ("port-houston", "Port of Houston Authority")
    if "HOUSTON INDEPENDENT SCHOOL" in r or "HOUSTON ISD" in r:
        return ("hisd", "Houston ISD (HISD)")
    if "FLOOD CONTROL" in r:
        return ("hcfcd", "Harris County Flood Control District (HCFCD)")
    if "HARRIS COUNTY HOSPITAL" in r or "HARRIS HEALTH" in r:
        return ("harris-health", "Harris Health System")
    return None


def fetch_local_agency_grants(
    cache: CivicCache,
    *,
    limit: int = 3,
    refresh: bool = False,
    offline: bool = False,
) -> list[dict[str, Any]]:
    """
    Query USAspending.gov API v2 for active federal grants awarded to Houston special-purpose
    public agencies: METRO, Port of Houston Authority, and Houston ISD (HISD).
    """
    cache_key_url = f"{USASPENDING_SEARCH_URL}?local_agencies=metro,port,hisd&fy=2025-2027"
    cached = None if refresh else cache.get("local_agencies_usaspending", cache_key_url)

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
                {"start_date": "2024-10-01", "end_date": "2027-12-31"}
            ],
            "recipient_search_text": [
                "METROPOLITAN TRANSIT AUTHORITY",
                "PORT OF HOUSTON",
                "HOUSTON INDEPENDENT SCHOOL DISTRICT",
            ],
        },
        "limit": 30,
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
        with httpx.Client(
            timeout=25.0,
            follow_redirects=True,
            transport=httpx.HTTPTransport(local_address="0.0.0.0"),
        ) as client:
            resp = client.post(
                USASPENDING_SEARCH_URL,
                json=body,
                headers={"Content-Type": "application/json", "Accept": "application/json"},
            )
            resp.raise_for_status()
            payload = resp.json()
        fetched_at = cache.set("local_agencies_usaspending", cache_key_url, payload)

    by_agency: dict[str, list[dict[str, Any]]] = {}
    for row in payload.get("results", []):
        award_id = normalize_whitespace(str(row.get("Award ID") or ""))
        recipient = normalize_whitespace(str(row.get("Recipient Name") or ""))
        description = normalize_whitespace(str(row.get("Description") or ""))
        federal_agency = normalize_whitespace(
            str(row.get("Awarding Sub Agency") or row.get("Awarding Agency") or "Federal Agency")
        )
        amount = row.get("Award Amount")
        start_date = row.get("Start Date")
        internal_id = row.get("generated_internal_id")

        agency_hit = _classify_grant_agency(recipient)
        if not agency_hit or not award_id or not description or len(description) < 15 or not amount or float(amount) <= 0:
            continue
        slug, agency_name = agency_hit

        amount_num = round(float(amount), 2)
        source_url = (
            f"https://www.usaspending.gov/award/{internal_id}"
            if internal_id
            else "https://www.usaspending.gov/search"
        )
        chunk_text = (
            f"Federal Grant Award {award_id} from {federal_agency} to {recipient} "
            f"in the amount of ${amount_num:,.2f}: {description}"
        )
        chunk = SourceChunk(
            chunk_text=chunk_text,
            section_ref=f"{agency_name} · USAspending {award_id}",
            source_url=source_url,
            fetched_at=fetched_at or _utc_now(),
        )
        rec = {
            "id": f"agency-{slug}-{re.sub(r'[^a-z0-9]+', '-', award_id.lower()).strip('-')}",
            "officialRef": f"{slug.upper()} Grant {award_id}",
            "rawTitle": f"{agency_name}: {federal_agency} Grant",
            "rawDescription": description,
            "recipient": recipient,
            "federalAgency": federal_agency,
            "sourceKind": "usaspending",
            "jurisdiction": "local-agency",
            "agency": agency_name,
            "category": "grant",
            "status": "Funded Federal Award",
            "actionDate": start_date,
            "dollarAmount": amount_num,
            "parseStatus": "verified-api",
            "chunk": chunk,
        }
        by_agency.setdefault(slug, []).append(rec)

    selected: list[dict[str, Any]] = []
    for slug in ("metro", "port-houston", "hisd"):
        if by_agency.get(slug):
            selected.append(by_agency[slug][0])

    if len(selected) < limit:
        for slug in ("metro", "port-houston", "hisd"):
            for rec in by_agency.get(slug, [])[1:]:
                selected.append(rec)
                if len(selected) >= limit:
                    break
            if len(selected) >= limit:
                break

    return selected[:limit]


def fetch_harris_mud_items(
    cache: CivicCache,
    *,
    limit: int = 2,
    refresh: bool = False,
    offline: bool = False,
) -> list[dict[str, Any]]:
    """
    Fetch recent Harris County Municipal Utility District (MUD) items from Legistar
    (water, wastewater, drainage, road, and bond/interlocal agreements).
    """
    url = (
        f"{LEGISTAR_BASE}/matters"
        "?$top=8&$orderby=MatterId%20desc"
        "&$filter=substringof('Municipal%20Utility%20District',MatterTitle)"
    )
    cached = None if refresh else cache.get("harris_muds_legistar", url)

    if cached is not None:
        raw_items = cached["payload"]
        fetched_at = cached["fetched_at"]
    elif offline:
        return []
    else:
        with httpx.Client(
            timeout=20.0,
            follow_redirects=True,
            transport=httpx.HTTPTransport(local_address="0.0.0.0"),
            headers={"Accept": "application/json", "User-Agent": BROWSER_UA},
        ) as client:
            resp = client.get(url)
            resp.raise_for_status()
            raw_items = resp.json()
        fetched_at = cache.set("harris_muds_legistar", url, raw_items)

    results: list[dict[str, Any]] = []
    for matter in raw_items:
        title = normalize_whitespace(matter.get("MatterTitle") or matter.get("MatterName") or "")
        file_num = normalize_whitespace(matter.get("MatterFile") or "")
        if not title or len(title) < 40 or not file_num:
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
        matter_type = normalize_whitespace(matter.get("MatterTypeName") or "MUD Agreement")
        dollar_val = _parse_dollar(title)

        mud_match = re.search(
            r"([A-Z][A-Za-z0-9.\s&-]{1,40}?Municipal Utility District(?:\s+No\.?\s*[0-9A-Za-z-]+)?)",
            title,
        )
        mud_label = normalize_whitespace(mud_match.group(1)) if mud_match else "Harris County MUD"

        chunk_text = f"{mud_label} — File #{file_num} ({matter_type}, Status: {status_name}): {title}"
        chunk = SourceChunk(
            chunk_text=chunk_text,
            section_ref=f"{mud_label} · Legistar File #{file_num}",
            source_url=source_url,
            fetched_at=fetched_at or _utc_now(),
        )
        results.append(
            {
                "id": f"agency-mud-{re.sub(r'[^a-z0-9]+', '-', file_num.lower()).strip('-')}",
                "officialRef": f"MUD File #{file_num}",
                "rawTitle": title,
                "mudName": mud_label,
                "sourceKind": "legistar",
                "jurisdiction": "local-agency",
                "agency": "Municipal Utility Districts (MUDs)",
                "category": "budget" if dollar_val is not None else "ordinance",
                "status": status_name,
                "actionDate": intro_date,
                "dollarAmount": dollar_val,
                "parseStatus": "verified-api",
                "chunk": chunk,
            }
        )
        if len(results) >= limit:
            break

    return results


def fetch_hgac_items(
    cache: CivicCache,
    *,
    limit: int = 2,
    refresh: bool = False,
    offline: bool = False,
) -> list[dict[str, Any]]:
    """
    Fetch active regional planning/infrastructure federal grants awarded to
    H-GAC (Houston-Galveston Area Council) from USAspending.gov API v2.
    """
    cache_key_url = f"{USASPENDING_SEARCH_URL}?agency=hgac&fy=2024-2027"
    cached = None if refresh else cache.get("hgac_usaspending", cache_key_url)

    body = {
        "fields": [
            "Award ID",
            "Recipient Name",
            "Start Date",
            "Award Amount",
            "Awarding Agency",
            "Awarding Sub Agency",
            "Description",
            "generated_internal_id",
        ],
        "filters": {
            "award_type_codes": ["02", "03", "04", "05"],
            "time_period": [{"start_date": "2023-10-01", "end_date": "2027-12-31"}],
            "recipient_search_text": ["HOUSTON GALVESTON AREA COUNCIL", "HOUSTON-GALVESTON"],
        },
        "limit": 8,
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
        with httpx.Client(
            timeout=25.0,
            follow_redirects=True,
            transport=httpx.HTTPTransport(local_address="0.0.0.0"),
        ) as client:
            resp = client.post(
                USASPENDING_SEARCH_URL,
                json=body,
                headers={"Content-Type": "application/json", "Accept": "application/json"},
            )
            resp.raise_for_status()
            payload = resp.json()
        fetched_at = cache.set("hgac_usaspending", cache_key_url, payload)

    results: list[dict[str, Any]] = []
    for row in payload.get("results", []):
        award_id = normalize_whitespace(str(row.get("Award ID") or ""))
        recipient = normalize_whitespace(str(row.get("Recipient Name") or ""))
        description = normalize_whitespace(str(row.get("Description") or ""))
        federal_agency = normalize_whitespace(
            str(row.get("Awarding Sub Agency") or row.get("Awarding Agency") or "Federal Agency")
        )
        amount = row.get("Award Amount")
        start_date = row.get("Start Date")
        internal_id = row.get("generated_internal_id")

        if not award_id or not description or len(description) < 15 or not amount or float(amount) <= 0:
            continue

        amount_num = round(float(amount), 2)
        source_url = (
            f"https://www.usaspending.gov/award/{internal_id}"
            if internal_id
            else "https://www.usaspending.gov/search"
        )
        chunk_text = (
            f"Federal Grant Award {award_id} from {federal_agency} to {recipient} "
            f"in the amount of ${amount_num:,.2f}: {description}"
        )
        chunk = SourceChunk(
            chunk_text=chunk_text,
            section_ref=f"H-GAC · USAspending {award_id}",
            source_url=source_url,
            fetched_at=fetched_at or _utc_now(),
        )
        results.append(
            {
                "id": f"agency-hgac-{re.sub(r'[^a-z0-9]+', '-', award_id.lower()).strip('-')[:24]}",
                "officialRef": f"H-GAC Grant {award_id[:18]}",
                "rawTitle": f"H-GAC Regional Planning Grant ({federal_agency})",
                "rawDescription": description,
                "recipient": recipient,
                "federalAgency": federal_agency,
                "sourceKind": "usaspending",
                "jurisdiction": "local-agency",
                "agency": "H-GAC (Regional Council)",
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


def fetch_municipal_bond_items(
    cache: CivicCache,
    *,
    limit: int = 2,
    refresh: bool = False,
    offline: bool = False,
) -> list[dict[str, Any]]:
    """
    Fetch real municipal bond program updates, revenue bond resolutions, and general obligation
    debt actions from Harris County Legistar (Harris Health 2023 Voted Bond Program,
    Housing Finance Revenue Bonds, General Obligation Commercial Paper).
    """
    url = (
        f"{LEGISTAR_BASE}/matters"
        "?$top=8&$orderby=MatterId%20desc"
        "&$filter=substringof('Bond%20Program',MatterTitle)"
        "%20or%20substringof('Revenue%20Bond',MatterTitle)"
        "%20or%20substringof('General%20Obligation',MatterTitle)"
        "%20or%20substringof('Certificates%20of%20Obligation',MatterTitle)"
    )
    cached = None if refresh else cache.get("harris_muni_bonds_legistar", url)

    if cached is not None:
        raw_items = cached["payload"]
        fetched_at = cached["fetched_at"]
    elif offline:
        return []
    else:
        with httpx.Client(
            timeout=20.0,
            follow_redirects=True,
            transport=httpx.HTTPTransport(local_address="0.0.0.0"),
            headers={"Accept": "application/json", "User-Agent": BROWSER_UA},
        ) as client:
            resp = client.get(url)
            resp.raise_for_status()
            raw_items = resp.json()
        fetched_at = cache.set("harris_muni_bonds_legistar", url, raw_items)

    results: list[dict[str, Any]] = []
    for matter in raw_items:
        title = normalize_whitespace(matter.get("MatterTitle") or matter.get("MatterName") or "")
        file_num = normalize_whitespace(matter.get("MatterFile") or "")
        if not title or len(title) < 40 or not file_num:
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
        matter_type = normalize_whitespace(matter.get("MatterTypeName") or "Bond Action")
        dollar_val = _parse_dollar(title)

        lower = title.lower()
        if "harris health" in lower or "hospital district" in lower:
            agency_name = "Harris Health System (Bond Program)"
            jur = "local-agency"
        elif "housing finance" in lower:
            agency_name = "Harris County Housing Finance Corp."
            jur = "local-agency"
        else:
            agency_name = "Harris County Public Finance (Bonds)"
            jur = "harris-county"

        chunk_text = f"{agency_name} — File #{file_num} ({matter_type}, Status: {status_name}): {title}"
        chunk = SourceChunk(
            chunk_text=chunk_text,
            section_ref=f"{agency_name} · File #{file_num}",
            source_url=source_url,
            fetched_at=fetched_at or _utc_now(),
        )
        results.append(
            {
                "id": f"bond-hc-{re.sub(r'[^a-z0-9]+', '-', file_num.lower()).strip('-')}",
                "officialRef": f"Bond File #{file_num}",
                "rawTitle": title,
                "sourceKind": "legistar",
                "jurisdiction": jur,
                "agency": agency_name,
                "category": "bond",
                "status": status_name,
                "actionDate": intro_date,
                "dollarAmount": dollar_val,
                "parseStatus": "verified-api",
                "chunk": chunk,
            }
        )
        if len(results) >= limit:
            break

    return results


def fetch_community_college_grants(
    cache: CivicCache,
    *,
    limit: int = 2,
    refresh: bool = False,
    offline: bool = False,
) -> list[dict[str, Any]]:
    """
    Fetch active federal workforce, STEM, and student-support grants awarded to
    Greater Houston community college districts (HCC, Lone Star College, San Jacinto College).
    """
    cache_key_url = f"{USASPENDING_SEARCH_URL}?agency=community_colleges&fy=2024-2027"
    cached = None if refresh else cache.get("colleges_usaspending", cache_key_url)

    body = {
        "fields": [
            "Award ID",
            "Recipient Name",
            "Start Date",
            "Award Amount",
            "Awarding Agency",
            "Awarding Sub Agency",
            "Description",
            "generated_internal_id",
        ],
        "filters": {
            "award_type_codes": ["02", "03", "04", "05"],
            "time_period": [{"start_date": "2023-10-01", "end_date": "2027-12-31"}],
            "recipient_search_text": [
                "HOUSTON COMMUNITY COLLEGE",
                "LONE STAR COLLEGE",
                "SAN JACINTO COMMUNITY COLLEGE",
            ],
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
        with httpx.Client(
            timeout=25.0,
            follow_redirects=True,
            transport=httpx.HTTPTransport(local_address="0.0.0.0"),
        ) as client:
            resp = client.post(
                USASPENDING_SEARCH_URL,
                json=body,
                headers={"Content-Type": "application/json", "Accept": "application/json"},
            )
            resp.raise_for_status()
            payload = resp.json()
        fetched_at = cache.set("colleges_usaspending", cache_key_url, payload)

    by_college: dict[str, list[dict[str, Any]]] = {}
    for row in payload.get("results", []):
        award_id = normalize_whitespace(str(row.get("Award ID") or ""))
        recipient = normalize_whitespace(str(row.get("Recipient Name") or ""))
        description = normalize_whitespace(str(row.get("Description") or ""))
        federal_agency = normalize_whitespace(
            str(row.get("Awarding Sub Agency") or row.get("Awarding Agency") or "U.S. Dept. of Education")
        )
        amount = row.get("Award Amount")
        start_date = row.get("Start Date")
        internal_id = row.get("generated_internal_id")

        if not award_id or len(description) < 20 or not amount or float(amount) <= 0:
            continue
        # Skip older pandemic CARES boilerplate in favor of active academic/STEM grants
        if "cares program" in description.lower():
            continue

        ru = recipient.upper()
        if "HOUSTON" in ru:
            slug, agency_name = ("hcc", "Houston Community College (HCC)")
        elif "LONE STAR" in ru:
            slug, agency_name = ("lone-star", "Lone Star College System")
        elif "SAN JACINTO" in ru:
            slug, agency_name = ("san-jacinto", "San Jacinto College")
        else:
            continue

        amount_num = round(float(amount), 2)
        source_url = (
            f"https://www.usaspending.gov/award/{internal_id}"
            if internal_id
            else "https://www.usaspending.gov/search"
        )
        chunk_text = (
            f"Federal Grant Award {award_id} from {federal_agency} to {recipient} "
            f"in the amount of ${amount_num:,.2f}: {description}"
        )
        chunk = SourceChunk(
            chunk_text=chunk_text,
            section_ref=f"{agency_name} · USAspending {award_id}",
            source_url=source_url,
            fetched_at=fetched_at or _utc_now(),
        )
        rec = {
            "id": f"agency-{slug}-{re.sub(r'[^a-z0-9]+', '-', award_id.lower()).strip('-')[:22]}",
            "officialRef": f"{slug.upper()} Grant {award_id[:16]}",
            "rawTitle": f"{agency_name}: {federal_agency} Grant",
            "rawDescription": description,
            "recipient": recipient,
            "federalAgency": federal_agency,
            "sourceKind": "usaspending",
            "jurisdiction": "local-agency",
            "agency": agency_name,
            "category": "grant",
            "status": "Funded Federal Award",
            "actionDate": start_date,
            "dollarAmount": amount_num,
            "parseStatus": "verified-api",
            "chunk": chunk,
        }
        by_college.setdefault(slug, []).append(rec)

    selected: list[dict[str, Any]] = []
    for slug in ("hcc", "lone-star", "san-jacinto"):
        if by_college.get(slug):
            selected.append(by_college[slug][0])
        if len(selected) >= limit:
            break
    return selected


def fetch_public_safety_legistar_items(
    cache: CivicCache,
    *,
    limit: int = 1,
    refresh: bool = False,
    offline: bool = False,
) -> list[dict[str, Any]]:
    """
    Fetch recent Harris County Constable / District Attorney public safety items from Legistar.
    """
    url = (
        f"{LEGISTAR_BASE}/matters"
        "?$top=6&$orderby=MatterId%20desc"
        "&$filter=substringof('Constable',MatterTitle)%20or%20substringof('District%20Attorney',MatterTitle)"
    )
    cached = None if refresh else cache.get("public_safety_legistar", url)

    if cached is not None:
        raw_items = cached["payload"]
        fetched_at = cached["fetched_at"]
    elif offline:
        return []
    else:
        with httpx.Client(
            timeout=20.0,
            follow_redirects=True,
            transport=httpx.HTTPTransport(local_address="0.0.0.0"),
            headers={"Accept": "application/json", "User-Agent": BROWSER_UA},
        ) as client:
            resp = client.get(url)
            resp.raise_for_status()
            raw_items = resp.json()
        fetched_at = cache.set("public_safety_legistar", url, raw_items)

    results: list[dict[str, Any]] = []
    for matter in raw_items:
        title = normalize_whitespace(matter.get("MatterTitle") or matter.get("MatterName") or "")
        file_num = normalize_whitespace(matter.get("MatterFile") or "")
        if not title or len(title) < 45 or not file_num:
            continue
        if "oaths of office" in title.lower():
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
        matter_type = normalize_whitespace(matter.get("MatterTypeName") or "Public Safety")
        dollar_val = _parse_dollar(title)
        agency_name = (
            "Harris County District Attorney"
            if "district attorney" in title.lower()
            else "Harris County Constables (Public Safety)"
        )
        chunk_text = f"{agency_name} — File #{file_num} ({matter_type}, Status: {status_name}): {title}"
        chunk = SourceChunk(
            chunk_text=chunk_text,
            section_ref=f"{agency_name} · File #{file_num}",
            source_url=source_url,
            fetched_at=fetched_at or _utc_now(),
        )
        results.append(
            {
                "id": f"safety-hc-{re.sub(r'[^a-z0-9]+', '-', file_num.lower()).strip('-')}",
                "officialRef": f"Safety File #{file_num}",
                "rawTitle": title,
                "sourceKind": "legistar",
                "jurisdiction": "local-agency",
                "agency": agency_name,
                "category": "grant" if "grant" in title.lower() else "budget",
                "status": status_name,
                "actionDate": intro_date,
                "dollarAmount": dollar_val,
                "parseStatus": "verified-api",
                "chunk": chunk,
            }
        )
        if len(results) >= limit:
            break
    return results


def fetch_houston_local_agencies(
    cache: CivicCache,
    *,
    refresh: bool = False,
    offline: bool = False,
) -> list[dict[str, Any]]:
    """Aggregate live items across H-GAC, Municipal Bonds, MUDs, Community Colleges, Public Safety, METRO, HCFCD, HCTRA, Port Houston, and HISD."""
    items: list[dict[str, Any]] = []
    for sub_fn in (
        lambda: fetch_hgac_items(cache, limit=2, refresh=refresh, offline=offline),
        lambda: fetch_municipal_bond_items(cache, limit=2, refresh=refresh, offline=offline),
        lambda: fetch_community_college_grants(cache, limit=2, refresh=refresh, offline=offline),
        lambda: fetch_public_safety_legistar_items(cache, limit=1, refresh=refresh, offline=offline),
        lambda: fetch_harris_mud_items(cache, limit=2, refresh=refresh, offline=offline),
        lambda: fetch_local_agency_legistar_items(cache, limit=3, refresh=refresh, offline=offline),
        lambda: fetch_local_agency_grants(cache, limit=3, refresh=refresh, offline=offline),
    ):
        try:
            items.extend(sub_fn())
        except Exception:
            continue
    return items
