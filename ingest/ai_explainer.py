"""
Build-time verified AI explainer & civic jargon glossary.

Architecture guarantee:
- Always extracts deterministic plain-English definitions for Houston civic, MUD, H-GAC,
  and municipal bond jargon ($0, zero hallucination).
- Optionally refines summaries via Gemini API (GEMINI_API_KEY) or OpenAI (OPENAI_API_KEY)
  at build time. Every LLM output MUST pass validate.verify_item_grounding() (verbatim
  quoteSpan substring check + grounded dollarAmount check). Any ungrounded output is
  automatically rejected and falls back cleanly to the deterministic verified item.
"""

from __future__ import annotations

import json
import os
import re
from typing import Sequence

import httpx

from validate import (
    GlossaryTermModel,
    PulseItemModel,
    SourceChunk,
    verify_item_grounding,
)

# Verified plain-English glossary for recurring Houston/Texas civic & municipal finance jargon
CIVIC_GLOSSARY: tuple[tuple[str, str, str], ...] = (
    (
        r"\bmunicipal utility district|\bmud\b",
        "Municipal Utility District (MUD)",
        "An independent local special district that builds and runs water, sewer, and drainage systems and levies its own property tax rate.",
    ),
    (
        r"\bh-gac\b|houston-galveston area council|metropolitan planning organization",
        "H-GAC / Metropolitan Planning Organization",
        "The 13-county regional planning council that allocates billions in federal highway, transit, and disaster-recovery funds across Greater Houston.",
    ),
    (
        r"\bgeneral obligation\b|\bvoted bond",
        "General Obligation (GO) Bond",
        "Voter-approved municipal debt repaid through local property taxes to fund major capital projects like hospitals, roads, parks, or flood control.",
    ),
    (
        r"\brevenue bond",
        "Revenue Bond",
        "Municipal debt repaid from project revenues (like housing rents, tolls, or water bills) rather than general property taxes.",
    ),
    (
        r"\bcommercial paper",
        "Commercial Paper Notes",
        "Short-term municipal borrowing used to finance capital projects flexibly before rolling debt into long-term bonds.",
    ),
    (
        r"\binterlocal agreement",
        "Interlocal Agreement",
        "A formal contract allowing two Texas public agencies (such as Harris County and a MUD or city) to share funding, services, or infrastructure.",
    ),
    (
        r"\bfee in lieu",
        "Fee in Lieu of Land Dedication",
        "A fee paid by developers instead of setting aside physical parkland; Houston uses these funds to buy or improve neighborhood parks.",
    ),
    (
        r"\bcdbg-dr\b|\bcdbg-mit\b",
        "CDBG-DR / CDBG-MIT",
        "Federal HUD Disaster Recovery and Mitigation block grants funding flood protection, home repairs, and infrastructure resilience.",
    ),
    (
        r"\barpa\b",
        "ARPA Funds",
        "Federal American Rescue Plan Act dollars allocated to local governments for housing, public health, and community recovery.",
    ),
    (
        r"\bappropriating\b",
        "Appropriation",
        "Formal legislative approval authorizing a city or county to spend a specific dollar amount from a designated public fund.",
    ),
    (
        r"\bpublic utility commission\b|\bpuc\b",
        "Public Utility Commission (PUC)",
        "The Texas state agency regulating electric utilities, grid reliability, and retail power market rules.",
    ),
    (
        r"\brnav\b",
        "RNAV Air Traffic Routes",
        "Satellite-guided flight paths designed by the FAA to modernize aircraft routing and airport approaches.",
    ),
)


def extract_glossary_terms(texts: Sequence[str], max_terms: int = 3) -> list[GlossaryTermModel]:
    combined = " ".join(texts)
    found: list[GlossaryTermModel] = []
    seen: set[str] = set()
    for pattern, term, definition in CIVIC_GLOSSARY:
        if term in seen:
            continue
        if re.search(pattern, combined, flags=re.IGNORECASE):
            found.append(GlossaryTermModel(term=term, definition=definition))
            seen.add(term)
        if len(found) >= max_terms:
            break
    return found


def _call_gemini_json(api_key: str, prompt: str) -> dict | None:
    url = (
        "https://generativelanguage.googleapis.com/v1beta/models/"
        f"gemini-2.0-flash:generateContent?key={api_key}"
    )
    payload = {
        "contents": [{"parts": [{"text": prompt}]}],
        "generationConfig": {
            "temperature": 0.1,
            "responseMimeType": "application/json",
        },
    }
    with httpx.Client(
        timeout=20.0,
        transport=httpx.HTTPTransport(local_address="0.0.0.0"),
    ) as client:
        resp = client.post(url, json=payload)
        resp.raise_for_status()
        data = resp.json()
    raw_text = data["candidates"][0]["content"]["parts"][0]["text"]
    return json.loads(raw_text)


def _call_openai_json(api_key: str, prompt: str) -> dict | None:
    payload = {
        "model": "gpt-4o-mini",
        "temperature": 0.1,
        "response_format": {"type": "json_object"},
        "messages": [
            {
                "role": "system",
                "content": "You translate official Houston civic records into plain English. Never invent numbers or facts.",
            },
            {"role": "user", "content": prompt},
        ],
    }
    with httpx.Client(
        timeout=20.0,
        transport=httpx.HTTPTransport(local_address="0.0.0.0"),
        headers={"Authorization": f"Bearer {api_key}"},
    ) as client:
        resp = client.post("https://api.openai.com/v1/chat/completions", json=payload)
        resp.raise_for_status()
        data = resp.json()
    return json.loads(data["choices"][0]["message"]["content"])


def enrich_item_with_verified_ai(
    item: PulseItemModel,
    chunk: SourceChunk,
) -> PulseItemModel:
    """
    Attach plain-English jargon glossary terms and, if GEMINI_API_KEY or OPENAI_API_KEY is
    configured at build time, refine title/summary/bullets while enforcing strict zero-hallucination
    citation & numeric validation.
    """
    glossary = extract_glossary_terms(
        [item.title, item.summary, chunk.chunk_text, item.agency]
    )
    enriched = item.model_copy(update={"glossary": glossary})

    # Respect SPEC 5.4: never paraphrase PDF excerpt fallbacks with AI
    if item.isExcerptFallback:
        return enriched

    gemini_key = (os.getenv("GEMINI_API_KEY") or "").strip()
    openai_key = (os.getenv("OPENAI_API_KEY") or "").strip()
    if not gemini_key and not openai_key:
        return enriched

    prompt = (
        "Translate this official public record into clear, neutral, resident-friendly plain English.\n"
        "Return strict JSON with keys: title (<= 85 chars), summary (2 crisp sentences), "
        "impactBullets (array of 2-3 concise bullets; last bullet starts with 'Action: '), "
        "quoteSpan (EXACT verbatim substring copied unchanged from SOURCE_TEXT).\n"
        "Rules: Never invent dollar figures, dates, or claims absent from SOURCE_TEXT.\n\n"
        f"OFFICIAL_REF: {item.officialRef}\n"
        f"AGENCY: {item.agency}\n"
        f"STATUS: {item.status}\n"
        f"SOURCE_TEXT: {chunk.chunk_text}\n"
    )

    try:
        parsed = (
            _call_gemini_json(gemini_key, prompt)
            if gemini_key
            else _call_openai_json(openai_key, prompt)
        )
        if not isinstance(parsed, dict):
            return enriched

        candidate_quote = str(parsed.get("quoteSpan") or item.citations[0].quoteSpan)
        candidate_citations = [
            item.citations[0].model_copy(update={"quoteSpan": candidate_quote})
        ]
        candidate = enriched.model_copy(
            update={
                "title": str(parsed.get("title") or enriched.title)[:96],
                "summary": str(parsed.get("summary") or enriched.summary),
                "impactBullets": [
                    str(b).strip()
                    for b in (parsed.get("impactBullets") or enriched.impactBullets)
                    if str(b).strip()
                ][:3],
                "citations": candidate_citations,
                "aiEnhanced": True,
            }
        )
        # Zero-hallucination gate: reject AI rewrite if quoteSpan or dollarAmount fails grounding
        if verify_item_grounding(candidate, [chunk]):
            return enriched
        return candidate
    except Exception:
        return enriched
