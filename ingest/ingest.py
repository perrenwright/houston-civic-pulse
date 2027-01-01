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

from ai_explainer import enrich_item_with_verified_ai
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
    CivicTopic,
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


ACRONYM_FIXES: tuple[tuple[str, str], ...] = (
    (r"\bhisd\b", "HISD"),
    (r"\bhcfcd\b", "HCFCD"),
    (r"\bhctra\b", "HCTRA"),
    (r"\bmetro\b", "METRO"),
    (r"\bmud\b", "MUD"),
    (r"\bhud\b", "HUD"),
    (r"\bfema\b", "FEMA"),
    (r"\bepa\b", "EPA"),
    (r"\bfaa\b", "FAA"),
    (r"\bdoj\b", "DOJ"),
    (r"\barpa\b", "ARPA"),
    (r"\bcdbg-dr\b", "CDBG-DR"),
    (r"\bcdbg-mit\b", "CDBG-MIT"),
    (r"\bstem\b", "STEM"),
    (r"\brtefp\b", "RTEFP"),
    (r"\bfy(\d{2})\b", r"FY\1"),
    (r"\bcity of houston\b", "City of Houston"),
    (r"\bharris county\b", "Harris County"),
    (r"\bport of houston authority\b", "Port of Houston Authority"),
    (r"\bhouston isd\b", "Houston ISD"),
    (r"\btexas\b", "Texas"),
    (r"\bu\.s\.\b", "U.S."),
)


def _restore_acronyms(text: str) -> str:
    out = text
    for pat, repl in ACRONYM_FIXES:
        out = re.sub(pat, repl, out, flags=re.IGNORECASE)
    return out


def _clean_sentence_case(text: str) -> str:
    norm = normalize_whitespace(text)
    norm = re.sub(r"[;:]+\s*''", ": ", norm)
    norm = norm.replace("''", '"').replace(".; ", ". ")
    alpha = [c for c in norm if c.isalpha()]
    if alpha and sum(1 for c in alpha if c.isupper()) / len(alpha) > 0.70:
        sentences = re.split(r"(?<=[.!?])\s+", norm.lower())
        norm = " ".join(s[:1].upper() + s[1:] for s in sentences if s)
    return _restore_acronyms(norm)


def _end_sentence(text: str) -> str:
    clean = text.rstrip()
    if not clean:
        return clean
    if clean[-1] in ".!?…":
        return clean
    return f"{clean}."


def _plain_headline(raw: dict[str, Any]) -> str:
    """Turn dense legislative/docket captions into concise, resident-readable headlines."""
    text = normalize_whitespace(raw["rawTitle"])
    jur = raw["jurisdiction"]

    if jur == "houston":
        text = re.sub(
            r"^(?:ORDINANCE|RESOLUTION|MOTION)\s+(?:AMENDING|APPROVING AND AUTHORIZING|APPROVING AND ADOPTING|APPROPRIATING)\s+",
            lambda m: m.group(0).split(" ", 1)[1].capitalize() + " ",
            text,
            flags=re.IGNORECASE,
        )
        text = re.sub(r"OF THE CODE OF ORDINANCES,\s*HOUSTON,\s*TEXAS,\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r";\s*containing findings.*$", "", text, flags=re.IGNORECASE)
        text = _restore_acronyms(text)
    elif jur in ("harris-county", "local-agency") and raw.get("sourceKind") != "usaspending":
        text = re.sub(
            r"^Request(?:\s+by\s+.{2,55}?)?\s+for\s+approval\s+(?:to\s+execute\s+|to\s+accept\s+|of\s+)?(?:an?\s+)?",
            "",
            text,
            flags=re.IGNORECASE,
        )
        text = re.sub(
            r"^award on the basis of (?:lowest and best bid|best proposal meeting requirements)\s+with\s+",
            "Contract award with ",
            text,
            flags=re.IGNORECASE,
        )
        text = text[:1].upper() + text[1:] if text else text
        if raw.get("mudName"):
            mud = str(raw["mudName"])
            if mud.lower() not in text.lower():
                text = f"{mud}: {text}"
        text = _restore_acronyms(text)
    elif jur == "texas":
        text = re.sub(r"^Relating to\s+(?:the\s+)?", "", text, flags=re.IGNORECASE)
        text = text[:1].upper() + text[1:] if text else text
        text = _restore_acronyms(text)
    elif raw.get("sourceKind") == "usaspending" or (jur == "federal" and raw["category"] == "grant"):
        agency_short = str(raw.get("federalAgency") or raw.get("agency") or "Federal Agency")
        if "Community Planning and Development" in agency_short:
            agency_short = "HUD Disaster Recovery"
        elif "Federal Emergency Management" in agency_short:
            agency_short = "FEMA"
        elif "Federal Highway Administration" in agency_short:
            agency_short = "U.S. DOT / FHWA"
        elif "Department of Education" in agency_short:
            agency_short = "U.S. Dept. of Education"
        recip = _restore_acronyms(str(raw.get("agency") if jur == "local-agency" else raw.get("recipient", "Houston")).title())
        text = f"{agency_short} Grant — {recip}"

    return _clean_title(text, max_len=92)


def _action_bullet_for(jur: str, category: str, stage: CivicStage, agency_name: str) -> str:
    if jur == "local-agency" and "H-GAC" in agency_name:
        return "Action: Review H-GAC regional plans and email your County Commissioner or City Council Member (who sit on H-GAC)."
    if category == "bond":
        return "Action: Review bond repayment terms (property tax vs. revenue) and email your County Commissioner with questions."
    if jur == "houston":
        return "Action: Email your Houston City Council Member before the vote using the draft below."
    if jur == "texas":
        return "Action: Email your Texas State Rep or Senator to weigh in during the 90th Session."
    if jur == "local-agency" and "Municipal Utility" in agency_name:
        return "Action: Email your County Commissioner below, or look up your exact MUD board via TCEQ/HCAD."
    if jur == "local-agency" and stage == "agenda":
        return "Action: Share feedback with your Harris County Commissioner before the Commissioners Court vote."
    if jur == "harris-county":
        return "Action: Contact your Harris County Commissioner before Commissioners Court takes action."
    if stage == "comment":
        return "Action: Submit public comments via the official Federal Register link or contact your U.S. Representative."
    if category == "regulation":
        return "Action: Review the published federal rule and contact your U.S. Representative with feedback or questions."
    return "Action: Review official grant details and email your U.S. Representative or local officials with oversight questions."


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


def _infer_topic(raw: dict[str, Any], agency_name: str) -> CivicTopic:
    text = f"{agency_name} {raw.get('rawTitle', '')} {raw.get('rawDescription', '')}".lower()
    if any(
        re.search(pat, text)
        for pat in (
            r"\bsheriff\b",
            r"\bconstable\b",
            r"\bpolice\b",
            r"\bfire department\b",
            r"\bhfd\b",
            r"\bhpd\b",
            r"justice assistance",
            r"forensic",
            r"firearm",
            r"transit security",
            r"district attorney",
            r"criminal",
        )
    ):
        return "public-safety"
    if any(
        re.search(pat, text)
        for pat in (
            r"\bschool",
            r"\bhisd\b",
            r"\bcollege\b",
            r"upward bound",
            r"\bmagnet\b",
            r"\bstem\b",
            r"\bstudent",
            r"\beducation\b",
        )
    ):
        return "schools-colleges"
    if any(
        re.search(pat, text)
        for pat in (
            r"\bflood",
            r"\bhcfcd\b",
            r"municipal utility district",
            r"\bmud\b",
            r"wastewater",
            r"disaster recovery",
            r"cdbg-dr",
            r"cdbg-mit",
            r"mitigation",
        )
    ):
        return "flood-water"
    if any(
        re.search(pat, text)
        for pat in (
            r"\bmetro\b",
            r"\bh-gac\b",
            r"houston-galveston",
            r"toll road",
            r"\bhctra\b",
            r"port of houston",
            r"trucking",
            r"highway",
            r"aviation",
            r"air traffic",
            r"\brnav\b",
            r"\btransit\b",
        )
    ):
        return "transit-roads"
    if any(
        re.search(pat, text)
        for pat in (
            r"harris health",
            r"hospital district",
            r"medicaid",
            r"hazardous waste",
            r"\bepa\b",
            r"electric utility",
            r"refinery",
        )
    ):
        return "health-environment"
    return "housing-taxes"


def _deterministic_normalize(raw: dict[str, Any], city_id: str = "houston") -> PulseItemModel:
    """
    Build a strictly grounded, plain-English, action-oriented PulseItem from a fetched SourceChunk.
    If the record is a noisy/PDF agenda item, uses build_pdf_excerpt_fallback() per SPEC 5.4.
    """
    chunk: SourceChunk = raw["chunk"]
    quote_span = _word_slice(chunk.chunk_text, 280)
    agency_name = _infer_agency(raw)
    if "Community Planning and Development" in agency_name:
        agency_name = "U.S. HUD (Community Planning)"
    stage = _infer_stage(raw["status"], raw["category"])
    topic = _infer_topic(raw, agency_name)
    headline = _plain_headline(raw)

    if raw.get("forceExcerptFallback") or (
        raw["parseStatus"] == "pdf-excerpt" and alphanumeric_ratio(chunk.chunk_text) < 0.70
    ):
        fallback_item = build_pdf_excerpt_fallback(
            item_id=raw["id"],
            city_id=city_id,
            official_ref=raw["officialRef"],
            title=headline,
            jurisdiction=raw["jurisdiction"],
            agency=agency_name,
            topic=topic,
            category=raw["category"],
            status=raw["status"],
            stage=stage,
            action_date=raw.get("actionDate"),
            dollar_amount=raw.get("dollarAmount"),
            chunk=chunk,
        )
        return enrich_item_with_verified_ai(fallback_item, chunk)

    jur = raw["jurisdiction"]
    ref = raw["officialRef"]
    raw_title = normalize_whitespace(raw["rawTitle"])
    dollar = raw.get("dollarAmount")
    is_usaspending = raw.get("sourceKind") == "usaspending" or (
        jur == "federal" and raw["category"] == "grant"
    )
    action_bullet = _action_bullet_for(jur, raw["category"], stage, agency_name)

    if is_usaspending and dollar is not None:
        fed_agency = str(raw.get("federalAgency") or raw.get("agency") or "A federal agency")
        if "Community Planning and Development" in fed_agency:
            fed_agency = "U.S. HUD"
        recipient_label = (
            agency_name
            if jur == "local-agency"
            else _restore_acronyms(str(raw.get("recipient", "Houston")).title())
        )
        desc = _clean_sentence_case(_sentence_slice(raw.get("rawDescription") or raw_title, 220))
        desc = re.sub(r"^Purpose:\s*", "", desc, flags=re.IGNORECASE)
        summary = f"{fed_agency} awarded ${dollar:,.2f} to {recipient_label}. Scope: {_end_sentence(desc)}"
        bullets = [
            f"Funding: ${dollar:,.2f} verified federal award to {recipient_label}.",
            f"Awarding agency: {fed_agency} ({ref}).",
            action_bullet,
        ]
    elif jur == "local-agency":
        clean_desc = _end_sentence(_restore_acronyms(_sentence_slice(raw_title, 250)))
        summary = f"{agency_name} — {clean_desc}"
        bullets = []
        if dollar is not None:
            bullets.append(f"Funding: ${dollar:,.2f} cited in official Harris County docket ({ref}).")
        bullets.append(f"Status: {raw['status']} before Harris County Commissioners Court.")
        bullets.append(action_bullet)
    elif jur == "harris-county":
        clean_desc = _end_sentence(_restore_acronyms(_sentence_slice(raw_title, 250)))
        summary = clean_desc
        bullets = []
        if dollar is not None:
            bullets.append(f"Funding: ${dollar:,.2f} cited in official docket ({ref}).")
        bullets.append(f"Status: {raw['status']} — Harris County Commissioners Court.")
        bullets.append(action_bullet)
    elif jur == "texas":
        clean_caption = _end_sentence(_restore_acronyms(_sentence_slice(raw_title, 240)))
        lead = clean_caption[0].lower() + clean_caption[1:] if clean_caption.lower().startswith("relating") else clean_caption
        summary = f"Proposed Texas bill ({ref}) {lead}"
        bullets = [
            f"Legislative status: {raw['status']} for the 90th Texas Regular Session.",
            action_bullet,
        ]
    elif jur == "federal":
        summary = _end_sentence(_restore_acronyms(_sentence_slice(raw.get("rawAbstract") or raw_title, 260)))
        bullets = [
            f"Issuing agency: {raw.get('agencies') or agency_name} ({raw['status']}).",
            action_bullet,
        ]
    else:
        summary = _word_slice(raw_title, 260)
        bullets = [f"Official source record: {ref}.", action_bullet]

    item = PulseItemModel(
        id=raw["id"],
        cityId=city_id,
        officialRef=ref,
        title=headline,
        jurisdiction=jur,
        agency=agency_name,
        topic=topic,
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
                topic=topic,
                category=raw["category"],
                status=raw["status"],
                stage=stage,
                action_date=raw.get("actionDate"),
                dollar_amount=dollar,
                chunk=chunk,
            )
        raise ValueError("Grounding validation failed:\n" + "\n".join(errors))

    return enrich_item_with_verified_ai(item, chunk)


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
