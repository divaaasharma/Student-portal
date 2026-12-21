"""Grounded voice pipeline: agents emit claims; composer only sees verified claims.

Retrieve -> gate -> generate -> two-stage verify -> compose by confidence tier.
Personalization (student history) may route topics but never evidences medical facts.
"""
from __future__ import annotations

import re
from collections.abc import Awaitable, Callable, Sequence
from enum import Enum
from typing import Any, Literal

from pydantic import BaseModel, Field, field_validator, model_validator


class ClaimKind(str, Enum):
    FACT = "fact"
    NUMBER = "number"
    DRUG = "drug"
    CITATION = "citation"


class ConfidenceTier(str, Enum):
    VERIFIED = "verified"
    PARTIAL = "partial"
    UNVERIFIED = "unsupported"


class GroundingPolicy(str, Enum):
    GROUNDED_ONLY = "grounded_only"
    LABELLED_GENERAL_KNOWLEDGE = "labelled_general_knowledge"


class SourceType(str, Enum):
    DOCUMENT = "document"
    PUBMED = "pubmed"
    LABEL = "label"
    CASE = "case"
    STUDENT_HISTORY = "student_history"
    RESEARCH_BRIEF = "research_brief"


class AgentName(str, Enum):
    TUTOR = "tutor"
    QUIZ = "quiz"
    REVISION = "revision"
    DRUG = "drug"
    RESEARCH = "research"
    CASE_SIMULATOR = "case_simulator"
    PLANNER = "planner"


AGENT_GROUNDING_POLICY: dict[str, GroundingPolicy] = {
    AgentName.DRUG.value: GroundingPolicy.GROUNDED_ONLY,
    AgentName.RESEARCH.value: GroundingPolicy.GROUNDED_ONLY,
    AgentName.CASE_SIMULATOR.value: GroundingPolicy.GROUNDED_ONLY,
    AgentName.QUIZ.value: GroundingPolicy.GROUNDED_ONLY,
    AgentName.TUTOR.value: GroundingPolicy.LABELLED_GENERAL_KNOWLEDGE,
    AgentName.REVISION.value: GroundingPolicy.GROUNDED_ONLY,
    AgentName.PLANNER.value: GroundingPolicy.GROUNDED_ONLY,
}

MIN_RETRIEVAL_SCORE: dict[str, float] = {
    AgentName.DRUG.value: 0.62,
    AgentName.RESEARCH.value: 0.55,
    AgentName.CASE_SIMULATOR.value: 0.50,
    AgentName.QUIZ.value: 0.52,
    AgentName.TUTOR.value: 0.45,
    AgentName.REVISION.value: 0.48,
    AgentName.PLANNER.value: 0.40,
}

REFERENCE_PRONOUNS = re.compile(
    r"\b(that|those|it|this|my notes|the paper i saved|continue|that case|explain that again)\b",
    re.I,
)
PMID_RE = re.compile(r"\bPMID[:\s]*(\d{6,9})\b", re.I)
DOI_RE = re.compile(r"\b10\.\d{4,9}/[-._;()/:A-Z0-9]+\b", re.I)
NUMBER_RE = re.compile(
    r"\b\d+(?:\.\d+)?\s*(?:mg|mcg|g|kg|ml|mL|L|mmol|mEq|%|bpm|mmHg|years?|days?|hours?|hr)\b",
    re.I,
)
DRUG_TOKEN_RE = re.compile(r"\b[A-Z][a-z]+(?:mab|nib|pril|sartan|statin|azole|cillin|mycin|done|pine)\b")


class SourcePassage(BaseModel):
    source_id: str = Field(min_length=1)
    text: str = Field(min_length=1)
    source_type: SourceType
    title: str | None = None
    meta: dict[str, Any] = Field(default_factory=dict)

    @field_validator("text")
    @classmethod
    def collapse_ws(cls, value: str) -> str:
        return " ".join(value.split())


class Claim(BaseModel):
    """Agent output: must cite a retrieved passage with a literal quote span."""

    text: str = Field(min_length=1)
    source_id: str = Field(min_length=1)
    quote: str = Field(min_length=1)
    kind: ClaimKind = ClaimKind.FACT
    general_knowledge: bool = False

    @field_validator("text", "quote")
    @classmethod
    def strip_text(cls, value: str) -> str:
        return " ".join(value.split())

    @model_validator(mode="after")
    def general_knowledge_requires_tutor_policy(self) -> Claim:
        if self.general_knowledge and self.kind in {ClaimKind.DRUG, ClaimKind.CITATION}:
            raise ValueError("Drug and citation claims cannot be marked general_knowledge.")
        return self


class VerifiedClaim(Claim):
    tier: ConfidenceTier
    spoken_prefix: str = ""
    on_screen: str | None = None


class RetrievalHit(BaseModel):
    passage: SourcePassage
    score: float = Field(ge=0.0, le=1.0)


class Abstain(BaseModel):
    reason: str
    offer_pubmed: bool = False
    clarifying_question: str | None = None


class SemanticVerdict(str, Enum):
    SUPPORTED = "supported"
    PARTIAL = "partial"
    UNSUPPORTED = "unsupported"


class DeterministicVerdict(BaseModel):
    ok: bool
    issues: list[str] = Field(default_factory=list)


class AgentTurnOutput(BaseModel):
    """Agents return claims, never final prose."""

    agent: str
    claims: list[Claim] = Field(default_factory=list)
    decoding: dict[str, Any] = Field(
        default_factory=lambda: {"temperature": 0.0, "json_schema": True, "max_tokens": 512}
    )


class RouterPlan(BaseModel):
    intent: str
    risk: Literal["low", "medium", "high"] = "low"
    agents: list[str]
    token_budget: int = Field(ge=64, le=4096)
    resolved_utterance: str
    topic: str | None = None
    history_entity_ref: str | None = None


class TurnGroundingMetrics(BaseModel):
    claims_total: int = 0
    claims_dropped: int = 0
    claims_partial: int = 0
    abstain: bool = False
    unsupported_after_retry: int = 0


class ComposerScript(BaseModel):
    """Speech + on-screen card; composer never sees raw model knowledge."""

    speech: str
    screen_markdown: str
    metrics: TurnGroundingMetrics
    verified_claims: list[VerifiedClaim] = Field(default_factory=list)
    abstain: Abstain | None = None


SemanticJudge = Callable[[SourcePassage, Claim], Awaitable[SemanticVerdict]]


def normalize_for_match(text: str) -> str:
    return " ".join(text.lower().split())


def quote_in_passage(quote: str, passage_text: str) -> bool:
    if not quote or not passage_text:
        return False
    if quote in passage_text:
        return True
    return normalize_for_match(quote) in normalize_for_match(passage_text)


def validate_claim_quote(claim: Claim, passages: dict[str, SourcePassage]) -> DeterministicVerdict:
    issues: list[str] = []
    passage = passages.get(claim.source_id)
    if passage is None:
        issues.append(f"unknown source_id {claim.source_id}")
        return DeterministicVerdict(ok=False, issues=issues)
    if passage.source_type == SourceType.STUDENT_HISTORY:
        issues.append("student_history cannot evidence a medical claim")
        return DeterministicVerdict(ok=False, issues=issues)
    if claim.general_knowledge:
        return DeterministicVerdict(ok=len(issues) == 0, issues=issues)
    if not quote_in_passage(claim.quote, passage.text):
        issues.append("quote is not a literal substring of the retrieved passage")
    return DeterministicVerdict(ok=len(issues) == 0, issues=issues)


def _numbers_in(text: str) -> set[str]:
    return {m.group(0).lower().replace(" ", "") for m in NUMBER_RE.finditer(text)}


def _citations_in(text: str) -> set[str]:
    found: set[str] = set()
    found.update(m.group(1) for m in PMID_RE.finditer(text))
    found.update(m.group(0).lower() for m in DOI_RE.finditer(text))
    return found


def verify_deterministic(claim: Claim, passage: SourcePassage) -> DeterministicVerdict:
    base = validate_claim_quote(claim, {passage.source_id: passage})
    issues = list(base.issues)

    if claim.kind == ClaimKind.NUMBER:
        claim_nums = _numbers_in(claim.text) | _numbers_in(claim.quote)
        passage_nums = _numbers_in(passage.text)
        missing = [n for n in claim_nums if n not in passage_nums]
        if missing:
            issues.append(f"numbers not in source: {', '.join(sorted(missing))}")

    if claim.kind == ClaimKind.CITATION:
        claim_ids = _citations_in(claim.text) | _citations_in(claim.quote)
        passage_ids = _citations_in(passage.text)
        missing = [c for c in claim_ids if c not in passage_ids]
        if missing:
            issues.append(f"citations not in source: {', '.join(sorted(missing))}")

    if claim.kind == ClaimKind.DRUG:
        drugs = {m.group(0).lower() for m in DRUG_TOKEN_RE.finditer(claim.text)}
        drugs |= {m.group(0).lower() for m in DRUG_TOKEN_RE.finditer(claim.quote)}
        blob = passage.text.lower()
        missing = [d for d in drugs if d not in blob]
        if missing:
            issues.append(f"drug tokens not in label/passage: {', '.join(sorted(missing))}")

    return DeterministicVerdict(ok=not issues, issues=issues)


async def verify_semantic(
    claim: Claim,
    passage: SourcePassage,
    judge: SemanticJudge | None,
) -> SemanticVerdict:
    if claim.general_knowledge:
        return SemanticVerdict.SUPPORTED
    if judge is None:
        return SemanticVerdict.SUPPORTED if quote_in_passage(claim.quote, passage.text) else SemanticVerdict.UNSUPPORTED
    return await judge(passage, claim)


def tier_from_verdicts(det: DeterministicVerdict, sem: SemanticVerdict) -> ConfidenceTier | None:
    if not det.ok or sem == SemanticVerdict.UNSUPPORTED:
        return None
    if sem == SemanticVerdict.PARTIAL:
        return ConfidenceTier.PARTIAL
    return ConfidenceTier.VERIFIED


def spoken_prefix_for(tier: ConfidenceTier, passage: SourcePassage) -> str:
    label = passage.title or passage.source_id
    if tier == ConfidenceTier.VERIFIED:
        if passage.source_type == SourceType.LABEL:
            return "From the FDA label"
        if passage.source_type == SourceType.PUBMED:
            return "From your saved PubMed source"
        if passage.source_type == SourceType.DOCUMENT:
            return "From your notes"
        return f"From {label}"
    if tier == ConfidenceTier.PARTIAL:
        return f"The source says part of this; I could not confirm every detail in {label}."
    return "I could not verify this."


def gate_retrieval(hits: Sequence[RetrievalHit], agent: str) -> Abstain | list[RetrievalHit]:
    policy = AGENT_GROUNDING_POLICY.get(agent, GroundingPolicy.GROUNDED_ONLY)
    min_score = MIN_RETRIEVAL_SCORE.get(agent, 0.5)
    if not hits:
        if policy == GroundingPolicy.GROUNDED_ONLY:
            return Abstain(
                reason="no_source",
                offer_pubmed=True,
                clarifying_question="I can't find this in your notes or sources. Want me to search PubMed?",
            )
        return []
    best = max(hits, key=lambda h: h.score)
    if best.score < min_score and policy == GroundingPolicy.GROUNDED_ONLY:
        return Abstain(
            reason="low_retrieval_score",
            offer_pubmed=True,
            clarifying_question="I can't find this in your notes or sources. Want me to search PubMed?",
        )
    return list(hits)


def router_needs_history_clarification(utterance: str, plan: RouterPlan, relevant_history: list[dict]) -> Abstain | None:
    if not REFERENCE_PRONOUNS.search(utterance):
        return None
    if plan.history_entity_ref:
        return None
    refs = {str(row.get("entity_ref") or "") for row in relevant_history}
    if refs & {""}:
        refs.discard("")
    if not refs:
        return Abstain(
            reason="unresolved_reference",
            clarifying_question="Which notes, paper, or case do you mean?",
        )
    if len(refs) > 1 and not plan.history_entity_ref:
        return Abstain(
            reason="ambiguous_reference",
            clarifying_question="Do you mean your most recent document, paper, or case?",
        )
    return None


def detect_high_risk_disagreement(claims: Sequence[Claim]) -> Abstain | None:
    doses: dict[str, set[str]] = {}
    for claim in claims:
        if claim.kind != ClaimKind.NUMBER and "mg" not in claim.text.lower():
            continue
        key = claim.source_id
        doses.setdefault(key, set()).update(_numbers_in(claim.text))
    for source_id, values in doses.items():
        if len(values) > 1:
            return Abstain(
                reason="sources_disagree",
                clarifying_question=f"Sources disagree on dosing for {source_id}. Showing both on screen.",
            )
    return None


async def verify_agent_claims(
    output: AgentTurnOutput,
    passages: dict[str, SourcePassage],
    *,
    judge: SemanticJudge | None = None,
    retry_once: bool = True,
) -> tuple[list[VerifiedClaim], TurnGroundingMetrics]:
    metrics = TurnGroundingMetrics(claims_total=len(output.claims))
    verified: list[VerifiedClaim] = []
    dropped = 0
    partial = 0
    unsupported_after_retry = 0

    for claim in output.claims:
        passage = passages.get(claim.source_id)
        if passage is None:
            dropped += 1
            continue
        det = verify_deterministic(claim, passage)
        sem = await verify_semantic(claim, passage, judge)
        if not det.ok and retry_once:
            unsupported_after_retry += 1
            dropped += 1
            continue
        tier = tier_from_verdicts(det, sem)
        if tier is None:
            dropped += 1
            continue
        if tier == ConfidenceTier.PARTIAL:
            partial += 1
        prefix = spoken_prefix_for(tier, passage)
        if claim.general_knowledge and output.agent == AgentName.TUTOR.value:
            prefix = "General knowledge, not from your notes"
        verified.append(
            VerifiedClaim(
                **claim.model_dump(),
                tier=tier,
                spoken_prefix=prefix,
                on_screen=claim.text,
            )
        )

    metrics.claims_dropped = dropped
    metrics.claims_partial = partial
    metrics.unsupported_after_retry = unsupported_after_retry
    return verified, metrics


def compose_script(
    verified: Sequence[VerifiedClaim],
    style: dict[str, Any],
    metrics: TurnGroundingMetrics,
    *,
    abstain: Abstain | None = None,
) -> ComposerScript:
    if abstain is not None:
        metrics = metrics.model_copy(update={"abstain": True})
        speech = abstain.clarifying_question or abstain.reason
        screen = speech
        if abstain.reason == "sources_disagree":
            screen = "**Sources disagree**\n\n" + "\n".join(f"- {c.text}" for c in verified[:4])
        return ComposerScript(
            speech=speech,
            screen_markdown=screen,
            metrics=metrics,
            verified_claims=list(verified),
            abstain=abstain,
        )

    lines: list[str] = []
    cards: list[str] = []
    for claim in verified:
        line = f"{claim.spoken_prefix}: {claim.text}"
        lines.append(line)
        cards.append(f"- **{claim.tier.value}** {claim.text}")
    if not lines:
        metrics = metrics.model_copy(update={"abstain": True})
        fallback = Abstain(reason="no_verified_claims", offer_pubmed=True)
        return ComposerScript(
            speech=fallback.clarifying_question or "I couldn't verify an answer from your sources.",
            screen_markdown="No verified claims for this turn.",
            metrics=metrics,
            abstain=fallback,
        )

    name = style.get("name") or "there"
    speech = f"{name}, " + " ".join(lines[:3])
    screen = "### Verified points\n" + "\n".join(cards)
    return ComposerScript(
        speech=speech,
        screen_markdown=screen,
        metrics=metrics,
        verified_claims=list(verified),
    )


async def verify_turn_outputs(
    outputs: Sequence[AgentTurnOutput],
    passages: dict[str, SourcePassage],
    *,
    judge: SemanticJudge | None = None,
) -> tuple[list[VerifiedClaim], TurnGroundingMetrics]:
    all_verified: list[VerifiedClaim] = []
    combined = TurnGroundingMetrics()
    for output in outputs:
        verified, metrics = await verify_agent_claims(output, passages, judge=judge)
        all_verified.extend(verified)
        combined.claims_total += metrics.claims_total
        combined.claims_dropped += metrics.claims_dropped
        combined.claims_partial += metrics.claims_partial
        combined.unsupported_after_retry += metrics.unsupported_after_retry
    disagree = detect_high_risk_disagreement([c for c in all_verified])
    if disagree:
        combined.abstain = True
    return all_verified, combined