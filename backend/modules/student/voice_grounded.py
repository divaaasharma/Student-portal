"""Grounded voice entrypoint for POST /api/student/assistant/voice (Python API)."""
from __future__ import annotations

import os
from typing import Any

from sqlalchemy.orm import Session

from modules.student.grounding import (
    Abstain,
    AgentTurnOutput,
    Claim,
    ClaimKind,
    ComposerScript,
    RouterPlan,
    TurnGroundingMetrics,
    compose_script,
    gate_retrieval,
    quote_in_passage,
    router_needs_history_clarification,
    verify_turn_outputs,
)
from modules.student.grounding_retriever import passages_by_id, retrieve_for_student
from modules.student.student_context import StudentContext


def grounding_enabled() -> bool:
    return os.getenv("STUDENT_VOICE_GROUNDING", "").strip().lower() in {"1", "true", "yes"}


async def handle_grounded_voice_turn(
    db: Session,
    user,
    utterance: str,
    ctx: StudentContext,
    *,
    router_plan: RouterPlan | None = None,
) -> dict[str, Any]:
    """Retrieve -> gate -> verify claims -> compose. Agents are stubbed until the orchestrator lands."""
    plan = router_plan or RouterPlan(
        intent="answer",
        agents=["tutor"],
        token_budget=512,
        resolved_utterance=utterance,
        topic=utterance[:120],
    )

    clarify = router_needs_history_clarification(utterance, plan, ctx.relevant_history)
    if clarify:
        script = compose_script([], ctx.composer_style(), TurnGroundingMetrics(abstain=True), abstain=clarify)
        return _payload(script, plan)

    hits = retrieve_for_student(db, user, plan.resolved_utterance)
    passage_map = passages_by_id(hits)

    gated = gate_retrieval(hits, plan.agents[0] if plan.agents else "tutor")
    if isinstance(gated, Abstain):
        script = compose_script([], ctx.composer_style(), TurnGroundingMetrics(abstain=True), abstain=gated)
        return _payload(script, plan)

    # Stub agent: one claim per top passage until LLM agents return Claim lists.
    claims: list[Claim] = []
    for hit in hits[:2]:
        excerpt = hit.passage.text[:280]
        quote = excerpt[:120] if len(excerpt) > 120 else excerpt
        if not quote_in_passage(quote, hit.passage.text):
            quote = hit.passage.text[: min(80, len(hit.passage.text))]
        claims.append(
            Claim(
                text=excerpt,
                source_id=hit.passage.source_id,
                quote=quote,
                kind=ClaimKind.FACT,
            )
        )

    outputs = [AgentTurnOutput(agent=plan.agents[0] if plan.agents else "tutor", claims=claims)]
    verified, metrics = await verify_turn_outputs(outputs, passage_map)
    script = compose_script(verified, ctx.composer_style(), metrics)
    return _payload(script, plan)


def _payload(script: ComposerScript, plan: RouterPlan) -> dict[str, Any]:
    return {
        "text": script.speech,
        "screen_markdown": script.screen_markdown,
        "tools_used": ["voice", "grounding", *plan.agents],
        "pending_confirmation": None,
        "grounding": {
            "metrics": script.metrics.model_dump(),
            "verified_claims": [c.model_dump() for c in script.verified_claims],
            "abstain": script.abstain.model_dump() if script.abstain else None,
            "plan": plan.model_dump(),
        },
    }