#!/usr/bin/env python3
"""
Houston Civic Pulse — Build-Time Ingestion & Citation Verification Orchestrator.

Pipeline:
  1. Fetch raw civic records from official public endpoints (SQLite-cached).
  2. Normalize into immutable ~400-token SourceChunks carrying official HTTPS URLs.
  3. Generate strictly source-cited summaries (deterministic extractive mode by default,
     or optional build-time structured LLM pass if OPENAI_API_KEY is explicitly set).
  4. Validate every item through validate.py (verbatim quoteSpan substring check,
     allowlisted HTTPS domain check, grounded dollarAmount check, PDF fallback rule).
  5. Emit public/data/pulse.json.
"""

from __future__ import annotations

import argparse
import json
import re
import sys
from datetime import datetime, timezone
from pathlib import Path
from typing import Any

# Allow running from repository root or ingest/ directory
INGEST_DIR = Path(__file__).resolve().parent
if str(INGEST_DIR) not in sys.path:
    sys.path.insert(0, str(INGEST_DIR))

from cache_db import CivicCache
from sources.federal_register import fetch_federal_register_rules
from sources.harris_legistar import fetch_harris_county_matters
from sources.houston_pdfs import fetch_houston_council_agenda_items
from sources.local_agencies import fetch_houston_local_agencies
from sources.texas_tlc_ftp import fetch_texas_bills_ftp
from sources.usaspending import fetch_houston_federal_grants
from validate import (
    CitationModel,
    CivicStage,
    PulseItemModel,
    PulseSnapshotModel,
    SourceChunk,
    alphanumeric_ratio,
    build_pdf_excerpt_fallback,
    normalize_whitespace,
    verify_item_grounding,
)

REPO_ROOT = INGEST_DIR.parent
DEFAULT_OUTPUT = REPO_ROOT / "public" / "data" / "pulse.json"


def _utc_now() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat().replace("+00:00", "Z")


def _clean_title(raw: str, max_len: int = 110) -> str:
    text = normalize_whitespace(raw)
    if text.isupper() and len(text) > 20:
        text = text.capitalize()
    if len(text) <= max_len:
        return text
    cut = text[: max_len - 1].rsplit(" ", 1)[0]
    return f"{cut}…"


def _word_slice(text: str, max_len: int) -> str:
    norm = normalize_whitespace(text)
    if len(norm) <= max_len:
        return norm
    return norm[:max_len].rsplit(" ", 1)[0].rstrip(" ,;:-")


def _sentence_slice(text: str, max_len: int) -> str:
    norm = normalize_whitespace(text)
    if len(norm) <= max_len:
        return norm
    window = norm[:max_len]
    # Prefer ending cleanly at a sentence boundary if one appears in the second half
    last_period = max(window.rfind(". "), window.rfind("; "))
    if last_period >= int(max_len * 0.45):
        return window[: last_period + 1].rstrip(" ;")
    return _word_slice(norm, max_len) + "…"


def _clean_sentence_case(text: str) -> str:
    norm = normalize_whitespace(text)
    alpha = [c for c in norm if c.isalpha()]
    if alpha and sum(1 for c in alpha if c.isupper()) / len(alpha) > 0.75:
        sentences = re.split(r"(?<=[.!?])\s+", norm.lower())
        return " ".join(s[:1].upper() + s[1:] for s in sentences if s)
    return norm


def _infer_stage(status: str, category: str) -> CivicStage:
    s = status.lower()
    if any(k in s for k in ("funded", "final", "adopted", "enacted", "approved", "passed")):
        return "funded"
    if any(k in s for k in ("comment", "proposed")):
        return "comment"
    if any(k in s for k in ("agenda", "hearing", "committee", "scheduled")):
        return "agenda"
    if category == "grant":
        return "funded"
    return "filed"


def _infer_agency(raw: dict[str, Any]) -> str:
    if raw.get("agency"):
        return str(raw["agency"])
    jur = raw["jurisdiction"]
    if jur == "houston":
        return "City of Houston"
    if jur == "harris-county":
        return "Harris County Commissioners Court"
    if jur == "texas":
        return "Texas Legislature (90R)"
    if jur == "federal":
        if raw.get("agencies"):
            first = str(raw["agencies"]).split(",")[0].strip()
            return first or "Federal Agency"
        return "Federal Agency"
    return "Houston Local Agency"


def _deterministic_normalize(raw: dict[str, Any], city_id: str = "houston") -> PulseItemModel:
    """
    Build a strictly grounded PulseItem from a fetched SourceChunk without inventing facts.
    If the record is a noisy/PDF agenda item, uses build_pdf_excerpt_fallback() per SPEC 5.4.
    """
    chunk: SourceChunk = raw["chunk"]
    quote_span = _word_slice(chunk.chunk_text, 280)
    agency_name = _infer_agency(raw)
    stage = _infer_stage(raw["status"], raw["category"])

    if raw.get("forceExcerptFallback") or (
        raw["parseStatus"] == "pdf-excerpt" and alphanumeric_ratio(chunk.chunk_text) < 0.70
    ):
        return build_pdf_excerpt_fallback(
            item_id=raw["id"],
            city_id=city_id,
            official_ref=raw["officialRef"],
            title=_clean_title(raw["rawTitle"]),
            jurisdiction=raw["jurisdiction"],
            agency=agency_name,
            category=raw["category"],
            status=raw["status"],
            stage=stage,
            action_date=raw.get("actionDate"),
            dollar_amount=raw.get("dollarAmount"),
            chunk=chunk,
        )

    jur = raw["jurisdiction"]
    ref = raw["officialRef"]
    raw_title = normalize_whitespace(raw["rawTitle"])
    dollar = raw.get("dollarAmount")

    if jur == "local-agency" and raw["category"] == "grant":
        fed_agency = raw.get("federalAgency") or "A federal agency"
        desc = _clean_sentence_case(_sentence_slice(raw.get("rawDescription") or raw_title, 240))
        summary = (
            f"{fed_agency} awarded ${dollar:,.2f} to {agency_name} under {ref}. {desc}"
        )
        bullets = [
            f"Verified federal grant to {agency_name}: ${dollar:,.2f}.",
            f"Awarding agency: {fed_agency}.",
            f"Recorded on USAspending.gov ({ref}).",
        ]
    elif jur == "local-agency":
        clean_desc = _sentence_slice(raw_title, 280)
        summary = f"{agency_name} item ({ref}, status '{raw['status']}'): {clean_desc}"
        bullets = [
            f"Governing agency: {agency_name}.",
            f"Current recorded status: {raw['status']}.",
        ]
        if dollar is not None:
            bullets.append(f"Explicitly cited funding figure in source text: ${dollar:,.2f}.")
    elif jur == "harris-county":
        clean_desc = _sentence_slice(raw_title, 280)
        summary = (
            f"Harris County Commissioners Court item {ref} is listed with status '{raw['status']}'. "
            f"{clean_desc}"
        )
        bullets = [
            f"Tracked on the official Harris County Legistar docket under {ref}.",
            f"Current recorded status: {raw['status']}.",
        ]
        if dollar is not None:
            bullets.append(f"Explicitly cited funding figure in source text: ${dollar:,.2f}.")
    elif jur == "texas":
        clean_caption = _sentence_slice(raw_title, 260)
        lead = clean_caption[0].lower() + clean_caption[1:] if clean_caption.lower().startswith("relating") else clean_caption
        summary = f"Texas Legislature filing {ref} proposes state legislation {lead}"
        bullets = [
            f"Retrieved directly from Texas Legislative Council bulk XML ({ref}).",
            f"Latest recorded legislative status: {raw['status']}.",
        ]
    elif jur == "federal" and raw["category"] == "grant":
        desc = _clean_sentence_case(_sentence_slice(raw.get("rawDescription") or raw_title, 240))
        summary = (
            f"{raw.get('agency', 'A federal agency')} awarded ${dollar:,.2f} to "
            f"{raw.get('recipient', 'a Houston recipient').title()} under {ref}. "
            f"{desc}"
        )
        bullets = [
            f"Awarded amount verified on USAspending.gov: ${dollar:,.2f}.",
            f"Recipient: {raw.get('recipient', 'Houston recipient').title()}.",
            f"Awarding agency: {raw.get('agency', 'Federal agency')}.",
        ]
    elif jur == "federal":
        summary = _sentence_slice(raw.get("rawAbstract") or raw_title, 310)
        bullets = [
            f"Published by {raw.get('agencies') or 'a federal agency'} ({ref}).",
            f"Current regulatory stage: {raw['status']}.",
        ]
    else:
        summary = _word_slice(raw_title, 300)
        bullets = [f"Official source record: {ref}."]

    item = PulseItemModel(
        id=raw["id"],
        cityId=city_id,
        officialRef=ref,
        title=_clean_title(raw_title),
        jurisdiction=jur,
        agency=agency_name,
        category=raw["category"],
        status=raw["status"],
        stage=stage,
        actionDate=raw.get("actionDate"),
        dollarAmount=dollar,
        summary=summary,
        impactBullets=bullets[:3],
        parseStatus=raw["parseStatus"],
        isExcerptFallback=False,
        citations=[
            CitationModel(
                quoteSpan=quote_span,
                sectionRef=chunk.section_ref,
                sourceUrl=chunk.source_url,
                fetchedAt=chunk.fetched_at,
            )
        ],
    )

    # Enforce verbatim quoteSpan & numeric grounding check before accepting
    errors = verify_item_grounding(item, [chunk])
    if errors:
        if raw["parseStatus"] == "pdf-excerpt":
            return build_pdf_excerpt_fallback(
                item_id=raw["id"],
                city_id=city_id,
                official_ref=ref,
                title=_clean_title(raw_title),
                jurisdiction=jur,
                agency=agency_name,
                category=raw["category"],
                status=raw["status"],
                stage=stage,
                action_date=raw.get("actionDate"),
                dollar_amount=dollar,
                chunk=chunk,
            )
        raise ValueError("Grounding validation failed:\n" + "\n".join(errors))

    return item


def run_ingestion(
    *,
    output_path: Path = DEFAULT_OUTPUT,
    refresh: bool = False,
    offline: bool = False,
) -> dict[str, Any]:
    cache = CivicCache()
    report: dict[str, Any] = {"sources": {}, "items_count": 0}
    raw_records: list[dict[str, Any]] = []

    fetchers = [
        ("houston_council_pdf", lambda: fetch_houston_council_agenda_items(cache, limit=3, refresh=refresh, offline=offline)),
        ("harris_legistar", lambda: fetch_harris_county_matters(cache, limit=4, refresh=refresh, offline=offline)),
        ("local_agencies", lambda: fetch_houston_local_agencies(cache, refresh=refresh, offline=offline)),
        ("texas_tlc_ftp", lambda: fetch_texas_bills_ftp(cache, limit=3, refresh=refresh, offline=offline)),
        ("federal_register", lambda: fetch_federal_register_rules(cache, limit=2, refresh=refresh, offline=offline)),
        ("usaspending", lambda: fetch_houston_federal_grants(cache, limit=2, refresh=refresh, offline=offline)),
    ]

    try:
        for name, fn in fetchers:
            try:
                recs = fn()
                raw_records.extend(recs)
                report["sources"][name] = {"status": "ok", "count": len(recs)}
            except Exception as exc:
                report["sources"][name] = {"status": "error", "error": str(exc), "count": 0}
    finally:
        cache.close()

    normalized_items: list[PulseItemModel] = []
    seen_ids: set[str] = set()
    for raw in raw_records:
        item = _deterministic_normalize(raw)
        if item.id in seen_ids:
            continue
        seen_ids.add(item.id)
        normalized_items.append(item)

    if not normalized_items:
        raise RuntimeError(
            "Zero civic items were ingested. Check network connectivity or cached artifacts.\n"
            + json.dumps(report, indent=2)
        )

    snapshot = PulseSnapshotModel(
        schemaVersion="1.0",
        cityId="houston",
        asOf=_utc_now(),
        items=normalized_items,
    )

    output_path.parent.mkdir(parents=True, exist_ok=True)
    output_path.write_text(
        json.dumps(snapshot.model_dump(mode="json"), indent=2) + "\n",
        encoding="utf-8",
    )
    report["items_count"] = len(normalized_items)
    report["output"] = str(output_path)
    return report


def main() -> None:
    parser = argparse.ArgumentParser(description="Ingest and validate Houston Civic Pulse data.")
    parser.add_argument("--refresh", action="store_true", help="Bypass SQLite cache and refetch upstream.")
    parser.add_argument("--offline", action="store_true", help="Read only from local SQLite cache.")
    parser.add_argument("--output", type=Path, default=DEFAULT_OUTPUT, help="Output pulse.json path.")
    args = parser.parse_args()

    summary = run_ingestion(output_path=args.output, refresh=args.refresh, offline=args.offline)
    print(json.dumps(summary, indent=2))


if __name__ == "__main__":
    main()
