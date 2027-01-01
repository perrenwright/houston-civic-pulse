from __future__ import annotations

import re
from dataclasses import dataclass
from typing import Literal, Optional, Sequence
from urllib.parse import urlparse

from pydantic import BaseModel, Field, field_validator

ALLOWED_DOMAINS: tuple[str, ...] = (
    "legistar.com",
    "granicus.com",
    "houstontx.gov",
    "capitol.texas.gov",
    "legis.state.tx.us",
    "federalregister.gov",
    "usaspending.gov",
    "data.texas.gov",
)

ItemCategory = Literal["bill", "ordinance", "budget", "bond", "grant", "regulation"]
Jurisdiction = Literal["houston", "harris-county", "local-agency", "texas", "federal"]
CivicTopic = Literal[
    "public-safety",
    "flood-water",
    "transit-roads",
    "housing-taxes",
    "schools-colleges",
    "health-environment",
]
ParseStatus = Literal["verified-api", "verified-xml", "pdf-excerpt", "xlsx-row"]
CivicStage = Literal["filed", "agenda", "comment", "funded"]


@dataclass(frozen=True)
class SourceChunk:
    """Immutable chunk of fetched source text with provenance metadata."""

    chunk_text: str
    section_ref: str
    source_url: str
    fetched_at: str


def normalize_whitespace(text: str) -> str:
    return re.sub(r"\s+", " ", text or "").strip()


def alphanumeric_ratio(text: str) -> float:
    cleaned = re.sub(r"\s+", "", text or "")
    if not cleaned:
        return 0.0
    alnum = sum(1 for ch in cleaned if ch.isalnum())
    return alnum / len(cleaned)


def is_allowlisted_https_url(url: str) -> bool:
    parsed = urlparse(url)
    if parsed.scheme != "https" or not parsed.hostname:
        return False
    host = parsed.hostname.lower()
    return any(host == domain or host.endswith(f".{domain}") for domain in ALLOWED_DOMAINS)


def extract_numeric_tokens(text: str) -> list[float]:
    """Extract USD numbers (including million/billion shorthand) for amount grounding checks."""
    values: list[float] = []
    # Match scaled values like "$45.2 million" or "$1.3 billion"
    for match in re.finditer(
        r"\$?\s*([0-9]{1,3}(?:,[0-9]{3})+|[0-9]+(?:\.[0-9]+)?)\s*(million|billion|thousand)?\b",
        text,
        flags=re.IGNORECASE,
    ):
        raw_num = match.group(1).replace(",", "")
        unit = (match.group(2) or "").lower()
        try:
            val = float(raw_num)
        except ValueError:
            continue
        if unit == "billion":
            val *= 1_000_000_000
        elif unit == "million":
            val *= 1_000_000
        elif unit == "thousand":
            val *= 1_000
        values.append(val)
    return values


def dollar_amount_is_grounded(dollar_amount: float, candidate_texts: Sequence[str]) -> bool:
    """Assert that a non-null dollarAmount appears verbatim or numerically equivalent in source text."""
    combined = " ".join(candidate_texts)
    # Direct integer or comma-formatted string check
    rounded = int(round(dollar_amount))
    direct_forms = {
        str(rounded),
        f"{rounded:,}",
        f"{dollar_amount:,.2f}",
        f"{dollar_amount:.2f}",
    }
    if any(form in combined for form in direct_forms):
        return True

    # Tolerance match against parsed numeric tokens (handles "$12.5 million" == 12500000)
    for token_val in extract_numeric_tokens(combined):
        if token_val == 0:
            continue
        if abs(token_val - dollar_amount) <= max(1.0, abs(dollar_amount) * 0.005):
            return True
    return False


class CitationModel(BaseModel):
    quoteSpan: str = Field(min_length=10)
    sectionRef: str = Field(min_length=2)
    sourceUrl: str
    fetchedAt: str

    @field_validator("sourceUrl")
    @classmethod
    def check_official_url(cls, value: str) -> str:
        if not is_allowlisted_https_url(value):
            raise ValueError(
                f"Citation sourceUrl '{value}' must use https:// on an allowlisted official domain."
            )
        return value


class GlossaryTermModel(BaseModel):
    term: str = Field(min_length=2)
    definition: str = Field(min_length=10)


class PulseItemModel(BaseModel):
    id: str = Field(min_length=3)
    cityId: str = Field(min_length=2)
    officialRef: str = Field(min_length=2)
    title: str = Field(min_length=5)
    jurisdiction: Jurisdiction
    agency: str = Field(min_length=2)
    topic: CivicTopic
    category: ItemCategory
    status: str = Field(min_length=2)
    stage: CivicStage
    actionDate: Optional[str] = None
    dollarAmount: Optional[float] = None
    summary: str = Field(min_length=15)
    impactBullets: list[str] = Field(min_length=1, max_length=3)
    glossary: list[GlossaryTermModel] = Field(default_factory=list)
    aiEnhanced: bool = False
    parseStatus: ParseStatus
    isExcerptFallback: bool = False
    citations: list[CitationModel] = Field(min_length=1)


class PulseSnapshotModel(BaseModel):
    schemaVersion: Literal["1.0"] = "1.0"
    cityId: str
    asOf: str
    items: list[PulseItemModel] = Field(min_length=1)


def verify_item_grounding(item: PulseItemModel, chunks: Sequence[SourceChunk]) -> list[str]:
    """
    Validate zero-hallucination constraints against raw fetched source chunks:
    1. Every citation.quoteSpan must be a verbatim normalized substring of a source chunk.
    2. Every citation.sourceUrl must match the allowlist (also enforced by Pydantic).
    3. Non-null dollarAmount must appear verbatim/numerically inside citation quotes or source chunks.
    """
    errors: list[str] = []
    normalized_chunks = [normalize_whitespace(c.chunk_text) for c in chunks]

    for idx, citation in enumerate(item.citations):
        norm_quote = normalize_whitespace(citation.quoteSpan)
        if not any(norm_quote in chunk for chunk in normalized_chunks):
            errors.append(
                f"[{item.id}] Citation #{idx + 1} quoteSpan not found verbatim in source chunks: {norm_quote[:80]!r}"
            )

    if item.dollarAmount is not None:
        search_pool = [c.quoteSpan for c in item.citations] + [c.chunk_text for c in chunks]
        if not dollar_amount_is_grounded(item.dollarAmount, search_pool):
            errors.append(
                f"[{item.id}] dollarAmount {item.dollarAmount} is not grounded in source chunks or citations."
            )

    return errors


def _word_safe_slice(text: str, max_len: int) -> str:
    norm = normalize_whitespace(text)
    if len(norm) <= max_len:
        return norm
    return norm[:max_len].rsplit(" ", 1)[0].rstrip(" ,;:-")


def build_pdf_excerpt_fallback(
    *,
    item_id: str,
    city_id: str,
    official_ref: str,
    title: str,
    jurisdiction: Jurisdiction,
    agency: str,
    topic: CivicTopic,
    category: ItemCategory,
    status: str,
    stage: CivicStage = "agenda",
    action_date: Optional[str],
    dollar_amount: Optional[float],
    chunk: SourceChunk,
) -> PulseItemModel:
    """
    Graceful PDF fallback rule (SPEC Section 5.4):
    Never fabricate prose if PDF text is noisy or fails quoteSpan validation.
    Emit the verbatim agenda caption text directly as summary and flag isExcerptFallback=True.
    """
    verbatim_excerpt = _word_safe_slice(chunk.chunk_text, 420)
    if len(verbatim_excerpt) < 15:
        verbatim_excerpt = normalize_whitespace(f"{official_ref}: {title}")

    grounded_amount = (
        dollar_amount
        if dollar_amount is not None and dollar_amount_is_grounded(dollar_amount, [chunk.chunk_text])
        else None
    )

    bullets = [
        "Action: Email your Houston City Council Member before the Council vote using the draft below.",
        f"Verify full terms under {official_ref} in the official City of Houston agenda PDF.",
    ]
    if grounded_amount is not None:
        bullets.insert(0, f"Cited funding in agenda caption: ${grounded_amount:,.2f}.")

    return PulseItemModel(
        id=item_id,
        cityId=city_id,
        officialRef=official_ref,
        title=title,
        jurisdiction=jurisdiction,
        agency=agency,
        topic=topic,
        category=category,
        status=status,
        stage=stage,
        actionDate=action_date,
        dollarAmount=grounded_amount,
        summary=verbatim_excerpt,
        impactBullets=bullets[:3],
        parseStatus="pdf-excerpt",
        isExcerptFallback=True,
        citations=[
            CitationModel(
                quoteSpan=_word_safe_slice(chunk.chunk_text, 280),
                sectionRef=chunk.section_ref,
                sourceUrl=chunk.source_url,
                fetchedAt=chunk.fetched_at,
            )
        ],
    )
