"""Tests for Pydantic grounding pipeline."""
from __future__ import annotations

import unittest

from modules.student.grounding import (
    Abstain,
    Claim,
    ClaimKind,
    ConfidenceTier,
    RetrievalHit,
    SourcePassage,
    SourceType,
    gate_retrieval,
    quote_in_passage,
    validate_claim_quote,
    verify_deterministic,
)


class GroundingTests(unittest.TestCase):
    def test_quote_must_be_substring(self):
        passage = SourcePassage(
            source_id="doc-1",
            text="HFrEF reduces ejection fraction below 40 percent.",
            source_type=SourceType.DOCUMENT,
        )
        good = Claim(
            text="ejection fraction below 40 percent",
            source_id="doc-1",
            quote="ejection fraction below 40 percent",
            kind=ClaimKind.FACT,
        )
        bad = Claim(
            text="ejection fraction below 50 percent",
            source_id="doc-1",
            quote="made up span",
            kind=ClaimKind.FACT,
        )
        self.assertTrue(validate_claim_quote(good, {passage.source_id: passage}).ok)
        self.assertFalse(validate_claim_quote(bad, {passage.source_id: passage}).ok)

    def test_student_history_cannot_evidence_medical_claim(self):
        passage = SourcePassage(
            source_id="hist-1",
            text="dx_missed yesterday",
            source_type=SourceType.STUDENT_HISTORY,
        )
        claim = Claim(
            text="you missed STEMI yesterday",
            source_id="hist-1",
            quote="dx_missed yesterday",
            kind=ClaimKind.FACT,
            general_knowledge=False,
        )
        verdict = verify_deterministic(claim, passage)
        self.assertFalse(verdict.ok)

    def test_gate_abstains_without_hits_for_drug_agent(self):
        result = gate_retrieval([], "drug")
        self.assertIsInstance(result, Abstain)
        self.assertTrue(result.offer_pubmed)

    def test_number_check_requires_exact_unit_in_source(self):
        passage = SourcePassage(
            source_id="label-1",
            text="Initial dose 5 mg once daily.",
            source_type=SourceType.LABEL,
        )
        claim = Claim(
            text="Start at 50 mg daily",
            source_id="label-1",
            quote="5 mg once daily",
            kind=ClaimKind.NUMBER,
        )
        self.assertFalse(verify_deterministic(claim, passage).ok)

    def test_quote_in_passage_casefold(self):
        self.assertTrue(quote_in_passage("Heart Failure", "heart failure is common"))

    def test_grounded_only_passes_strong_hit(self):
        hit = RetrievalHit(
            score=0.8,
            passage=SourcePassage(
                source_id="p1",
                text="metoprolol",
                source_type=SourceType.LABEL,
            ),
        )
        out = gate_retrieval([hit], "drug")
        self.assertIsInstance(out, list)
        self.assertEqual(len(out), 1)


if __name__ == "__main__":
    unittest.main()