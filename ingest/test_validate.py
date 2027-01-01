from __future__ import annotations

import unittest

from pydantic import ValidationError

from ai_explainer import extract_glossary_terms
from validate import (
    CitationModel,
    PulseItemModel,
    SourceChunk,
    build_pdf_excerpt_fallback,
    verify_item_grounding,
)


class TestZeroHallucinationValidator(unittest.TestCase):
    def setUp(self) -> None:
        self.chunk = SourceChunk(
            chunk_text="File #26-8378: Transfer $2,220,000 Subsidy Funds to Harris County Housing Finance Corporation.",
            section_ref="Legistar File #26-8378",
            source_url="https://harriscountytx.legistar.com/LegislationDetail.aspx?ID=50393",
            fetched_at="2026-12-20T18:22:50Z",
        )

    def test_accepts_verbatim_quote_and_grounded_dollar_amount(self) -> None:
        item = PulseItemModel(
            id="hc-26-8378",
            cityId="houston",
            officialRef="File #26-8378",
            title="Harris County Housing Subsidy Transfer",
            jurisdiction="harris-county",
            agency="Harris County Commissioners Court",
            topic="housing-taxes",
            category="budget",
            status="Agenda Ready",
            stage="agenda",
            actionDate="2026-12-10",
            dollarAmount=2220000.0,
            summary="Transfers $2,220,000 in subsidy funds to Harris County Housing Finance Corporation.",
            impactBullets=["Transfers $2.22M for local housing initiatives."],
            parseStatus="verified-api",
            isExcerptFallback=False,
            citations=[
                CitationModel(
                    quoteSpan="Transfer $2,220,000 Subsidy Funds to Harris County Housing Finance Corporation.",
                    sectionRef=self.chunk.section_ref,
                    sourceUrl=self.chunk.source_url,
                    fetchedAt=self.chunk.fetched_at,
                )
            ],
        )
        self.assertEqual(verify_item_grounding(item, [self.chunk]), [])

    def test_rejects_hallucinated_quote_span(self) -> None:
        item = PulseItemModel(
            id="hc-26-8378",
            cityId="houston",
            officialRef="File #26-8378",
            title="Harris County Housing Subsidy Transfer",
            jurisdiction="harris-county",
            agency="Harris County Commissioners Court",
            topic="housing-taxes",
            category="budget",
            status="Agenda Ready",
            stage="agenda",
            actionDate="2026-12-10",
            dollarAmount=2220000.0,
            summary="Transfers $2,220,000 in subsidy funds to Harris County Housing Finance Corporation.",
            impactBullets=["Transfers $2.22M for local housing initiatives."],
            parseStatus="verified-api",
            isExcerptFallback=False,
            citations=[
                CitationModel(
                    quoteSpan="This sentence does not exist anywhere in the source text.",
                    sectionRef=self.chunk.section_ref,
                    sourceUrl=self.chunk.source_url,
                    fetchedAt=self.chunk.fetched_at,
                )
            ],
        )
        errors = verify_item_grounding(item, [self.chunk])
        self.assertEqual(len(errors), 1)
        self.assertIn("not found verbatim", errors[0])

    def test_rejects_ungrounded_dollar_amount(self) -> None:
        item = PulseItemModel(
            id="hc-26-8378",
            cityId="houston",
            officialRef="File #26-8378",
            title="Harris County Housing Subsidy Transfer",
            jurisdiction="harris-county",
            agency="Harris County Commissioners Court",
            topic="housing-taxes",
            category="budget",
            status="Agenda Ready",
            stage="agenda",
            actionDate="2026-12-10",
            dollarAmount=9999999.0,
            summary="Transfers funds to Harris County Housing Finance Corporation.",
            impactBullets=["Contains an unverified amount."],
            parseStatus="verified-api",
            isExcerptFallback=False,
            citations=[
                CitationModel(
                    quoteSpan="Transfer $2,220,000 Subsidy Funds to Harris County Housing Finance Corporation.",
                    sectionRef=self.chunk.section_ref,
                    sourceUrl=self.chunk.source_url,
                    fetchedAt=self.chunk.fetched_at,
                )
            ],
        )
        errors = verify_item_grounding(item, [self.chunk])
        self.assertEqual(len(errors), 1)
        self.assertIn("dollarAmount", errors[0])

    def test_rejects_non_allowlisted_domain(self) -> None:
        with self.assertRaises(ValidationError):
            CitationModel(
                quoteSpan="Transfer $2,220,000 Subsidy Funds to Harris County.",
                sectionRef="Item 1",
                sourceUrl="https://example.com/fake-record",
                fetchedAt="2026-12-20T18:22:50Z",
            )

    def test_pdf_excerpt_fallback_preserves_verbatim_text_and_sets_flag(self) -> None:
        pdf_chunk = SourceChunk(
            chunk_text="Item 13. ORDINANCE AMENDING CHAPTER 42 OF THE CODE OF ORDINANCES, HOUSTON, TEXAS.",
            section_ref="Houston Council Agenda Item 13",
            source_url="https://swagit-attachments.granicus.com/uploads/video/agenda_file/411997/Meetings737Agenda_20261208220042457.pdf",
            fetched_at="2026-12-20T18:22:49Z",
        )
        fallback = build_pdf_excerpt_fallback(
            item_id="hou-13",
            city_id="houston",
            official_ref="Council Agenda Item 13",
            title="Chapter 42 Parks Amendment",
            jurisdiction="houston",
            agency="City of Houston",
            topic="housing-taxes",
            category="ordinance",
            status="On Council Agenda",
            stage="agenda",
            action_date="2026-12-09",
            dollar_amount=None,
            chunk=pdf_chunk,
        )
        self.assertTrue(fallback.isExcerptFallback)
        self.assertEqual(fallback.parseStatus, "pdf-excerpt")
        self.assertEqual(verify_item_grounding(fallback, [pdf_chunk]), [])

    def test_extracts_mud_hgac_and_bond_glossary_terms(self) -> None:
        terms = extract_glossary_terms(
            [
                "Harris County Municipal Utility District No. 495 Interlocal Agreement",
                "General Obligation Bond and H-GAC regional plan",
            ],
            max_terms=4,
        )
        names = [t.term for t in terms]
        self.assertIn("Municipal Utility District (MUD)", names)
        self.assertIn("General Obligation (GO) Bond", names)
        self.assertIn("H-GAC / Metropolitan Planning Organization", names)


if __name__ == "__main__":
    unittest.main()
