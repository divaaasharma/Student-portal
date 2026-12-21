"""Navbar-wide personalization layer for the voice orchestrator.

Flow per voice turn:
  utterance -> ContextBuilder.build() -> StudentContext
            -> router(utterance, ctx.router_brief())
            -> each agent gets ctx.slice_for(agent)  (allowlisted fields only)
            -> composer gets ctx.composer_style()
After every turn / navbar action -> ActivityLogger.log() -> student_activity table.

Assumes: asyncpg-style ``db`` (fetch/fetchrow/execute), Redis ``cache``, ``embed(text)->list[float]``.
"""
from __future__ import annotations

import json
from dataclasses import asdict, dataclass, field
from datetime import date, datetime, timezone
from enum import Enum
from typing import Any, Callable

from modules.student.grounding import (
    Abstain,
    AgentTurnOutput,
    RouterPlan,
    TurnGroundingMetrics,
    compose_script,
    gate_retrieval,
    router_needs_history_clarification,
    verify_turn_outputs,
)


# ───────────────────────── 1. Navbar sources → event types ─────────────────────────
class Source(str, Enum):
    DASHBOARD = "dashboard"
    VOICE = "voice_assistant"
    COMMUNITIES = "communities"
    PERSONAL_CHATS = "personal_chats"
    DOC_ANALYSER = "document_analyser"
    CLINICAL_CASES = "clinical_cases"
    MED_RESEARCH = "medical_research"
    STUDY = "study"
    ANATOMY = "anatomy"
    SETTINGS = "settings"


# event_type examples per source (emit these from each module's backend route)
EVENTS = {
    Source.VOICE: ["turn", "explained_twice", "saved_card", "reported_wrong"],
    Source.STUDY: ["quiz_answer", "flashcard_review", "topic_opened", "plan_created"],
    Source.CLINICAL_CASES: ["case_started", "case_completed", "dx_missed", "investigation_ordered"],
    Source.MED_RESEARCH: ["search", "paper_opened", "paper_saved", "briefing_read"],
    Source.DOC_ANALYSER: ["doc_uploaded", "doc_question", "doc_summary_viewed"],
    Source.ANATOMY: ["structure_viewed", "region_quizzed", "layer_toggled"],
    Source.COMMUNITIES: ["joined", "question_posted", "thread_viewed", "answer_saved"],
    Source.PERSONAL_CHATS: ["topic_discussed"],  # topic tags ONLY, never message text
    Source.DASHBOARD: ["widget_clicked", "goal_set", "exam_date_set"],
    Source.SETTINGS: ["language", "voice", "verbosity", "briefing_time", "privacy_toggle"],
}

SQL_MIGRATION = """
CREATE EXTENSION IF NOT EXISTS vector;

CREATE TABLE IF NOT EXISTS student_activity (
  id            BIGSERIAL PRIMARY KEY,
  student_id    UUID NOT NULL,
  source        TEXT NOT NULL,
  event_type    TEXT NOT NULL,
  subtopic_id   BIGINT NULL,
  topic_text    TEXT NULL,
  entity_ref    TEXT NULL,
  outcome       TEXT NULL,
  payload       JSONB NOT NULL DEFAULT '{}',
  embedding     VECTOR(768) NULL,
  ts            TIMESTAMPTZ NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ix_student_activity_student_ts ON student_activity (student_id, ts DESC);
CREATE INDEX IF NOT EXISTS ix_student_activity_student_source_ts ON student_activity (student_id, source, ts DESC);
CREATE INDEX IF NOT EXISTS ix_student_activity_student_subtopic ON student_activity (student_id, subtopic_id);
CREATE INDEX IF NOT EXISTS ix_student_activity_embedding_hnsw ON student_activity USING hnsw (embedding vector_cosine_ops);

CREATE TABLE IF NOT EXISTS context_consent (
  student_id UUID NOT NULL,
  source TEXT NOT NULL,
  enabled BOOLEAN DEFAULT TRUE,
  PRIMARY KEY (student_id, source)
);
"""


def _payload_dict(raw: Any) -> dict:
    if isinstance(raw, dict):
        return raw
    if isinstance(raw, str) and raw.strip():
        try:
            parsed = json.loads(raw)
            return parsed if isinstance(parsed, dict) else {}
        except json.JSONDecodeError:
            return {}
    return {}


def _as_date(value: Any) -> date | None:
    if value is None:
        return None
    if isinstance(value, date) and not isinstance(value, datetime):
        return value
    if isinstance(value, datetime):
        return value.date()
    return None


def days_until_exam(exam_date: Any, *, anchor: date | None = None) -> int | None:
    day = _as_date(exam_date)
    if day is None:
        return None
    today = anchor or datetime.now(timezone.utc).date()
    return (day - today).days


# ───────────────────────── 2. Activity logger (call from every navbar module) ─────────────────────────
class ActivityLogger:
    def __init__(self, db, embed, cache):
        self.db, self.embed, self.cache = db, embed, cache

    async def log(
        self,
        student_id,
        source: Source,
        event_type: str,
        *,
        subtopic_id=None,
        topic_text=None,
        entity_ref=None,
        outcome=None,
        payload=None,
        is_drug: bool | None = None,
    ):
        if not await self._consented(student_id, source):
            return
        body = dict(payload or {})
        if is_drug is not None:
            body["is_drug"] = bool(is_drug)
        vec = await self.embed(topic_text) if topic_text else None
        await self.db.execute(
            """INSERT INTO student_activity
               (student_id, source, event_type, subtopic_id, topic_text, entity_ref, outcome, payload, embedding)
               VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9)""",
            student_id,
            source.value,
            event_type,
            subtopic_id,
            topic_text,
            entity_ref,
            outcome,
            json.dumps(body),
            vec,
        )
        await self.cache.delete(f"ctx:{student_id}")

    async def _consented(self, student_id, source: Source) -> bool:
        if source in (Source.PERSONAL_CHATS, Source.COMMUNITIES):
            r = await self.db.fetchrow(
                "SELECT enabled FROM context_consent WHERE student_id=$1 AND source=$2",
                student_id,
                source.value,
            )
            return bool(r and r["enabled"])
        r = await self.db.fetchrow(
            "SELECT enabled FROM context_consent WHERE student_id=$1 AND source=$2",
            student_id,
            source.value,
        )
        return True if r is None else bool(r["enabled"])


# ───────────────────────── 3. The context object ─────────────────────────
@dataclass
class StudentContext:
    name: str = ""
    language: str = "en"
    verbosity: str = "brief"
    exam_target: str | None = None
    days_to_exam: int | None = None
    weak_topics: list[dict] = field(default_factory=list)
    strong_topics: list[str] = field(default_factory=list)
    cards_due: int = 0
    streak_days: int = 0
    recent_topics: list[dict] = field(default_factory=list)
    recent_searches: list[str] = field(default_factory=list)
    saved_papers: list[dict] = field(default_factory=list)
    active_docs: list[dict] = field(default_factory=list)
    recent_cases: list[dict] = field(default_factory=list)
    anatomy_regions: list[str] = field(default_factory=list)
    community_interests: list[str] = field(default_factory=list)
    peer_chat_topics: list[str] = field(default_factory=list)
    last_voice_turns: list[dict] = field(default_factory=list)
    relevant_history: list[dict] = field(default_factory=list)

    def router_brief(self) -> str:
        parts = [
            f"exam={self.exam_target} in {self.days_to_exam}d" if self.exam_target else "",
            "weak=" + ", ".join(t["topic"] for t in self.weak_topics[:3]),
            "recent=" + ", ".join(t["topic"] for t in self.recent_topics[:4]),
            "docs=" + ", ".join(d["title"] for d in self.active_docs[:2]),
            f"due_cards={self.cards_due}",
            "last_turn=" + (self.last_voice_turns[0]["utterance"] if self.last_voice_turns else ""),
        ]
        return " | ".join(p for p in parts if p and not p.endswith("="))

    def composer_style(self) -> dict:
        return {
            "language": self.language,
            "verbosity": self.verbosity,
            "register": "exam" if self.exam_target else "plain",
            "name": self.name,
        }

    def slice_for(self, agent: str) -> dict:
        if agent not in SLICES:
            raise KeyError(f"Unknown agent: {agent}")
        s = SLICES[agent](self)
        s["relevant_history"] = self.relevant_history[:5]
        s["style"] = self.composer_style()
        return s


SLICES: dict[str, Callable[[StudentContext], dict]] = {
    "tutor": lambda c: {
        "weak_topics": c.weak_topics[:5],
        "recent_topics": c.recent_topics[:5],
        "active_docs": c.active_docs,
        "anatomy_regions": c.anatomy_regions,
        "last_voice_turns": c.last_voice_turns[:3],
    },
    "quiz": lambda c: {
        "weak_topics": c.weak_topics,
        "recent_topics": c.recent_topics[:5],
        "active_docs": c.active_docs,
        "exam_target": c.exam_target,
        "recent_cases_missed": [x for x in c.recent_cases if x.get("missed")],
    },
    "revision": lambda c: {
        "cards_due": c.cards_due,
        "weak_topics": c.weak_topics,
        "recent_topics": c.recent_topics,
        "days_to_exam": c.days_to_exam,
    },
    "drug": lambda c: {
        "recent_drug_mentions": [t for t in c.recent_topics if t.get("is_drug")][:5],
        "recent_cases": c.recent_cases[:3],
    },
    "research": lambda c: {
        "recent_searches": c.recent_searches,
        "saved_papers": c.saved_papers,
        "subjects_in_progress": [t["topic"] for t in c.recent_topics[:6]],
        "weak_topics": c.weak_topics[:3],
        "community_interests": c.community_interests,
    },
    "case_simulator": lambda c: {
        "recent_cases": c.recent_cases,
        "weak_topics": c.weak_topics[:5],
        "anatomy_regions": c.anatomy_regions,
        "exam_target": c.exam_target,
    },
    "planner": lambda c: {
        "days_to_exam": c.days_to_exam,
        "exam_target": c.exam_target,
        "weak_topics": c.weak_topics,
        "cards_due": c.cards_due,
        "streak_days": c.streak_days,
        "active_docs": c.active_docs,
        "recent_topics": c.recent_topics[:8],
    },
}


# ───────────────────────── 4. Context builder ─────────────────────────
HALF_LIFE_DAYS = 7.0
SOURCE_WEIGHT = {
    "study": 1.0,
    "voice_assistant": 0.9,
    "clinical_cases": 1.0,
    "document_analyser": 0.8,
    "medical_research": 0.7,
    "anatomy": 0.7,
    "dashboard": 0.3,
    "communities": 0.4,
    "personal_chats": 0.3,
    "settings": 0.0,
}


def _decay(ts: datetime) -> float:
    if ts.tzinfo is None:
        ts = ts.replace(tzinfo=timezone.utc)
    age_days = (datetime.now(timezone.utc) - ts).total_seconds() / 86400
    return 0.5 ** (age_days / HALF_LIFE_DAYS)


def aggregate_recent_topics(acts: list[dict], *, now: datetime | None = None) -> list[dict]:
    """Pure helper: decayed topic heat from activity rows (for tests and builder)."""
    anchor = now or datetime.now(timezone.utc)
    heat: dict[str, dict] = {}

    def decay(ts: datetime) -> float:
        if ts.tzinfo is None:
            ts = ts.replace(tzinfo=timezone.utc)
        age_days = (anchor - ts).total_seconds() / 86400
        return 0.5 ** (age_days / HALF_LIFE_DAYS)

    for row in acts:
        topic = row.get("topic_text")
        if not topic:
            continue
        ts = row["ts"]
        if isinstance(ts, datetime) and ts.tzinfo is None:
            ts = ts.replace(tzinfo=timezone.utc)
        weight = SOURCE_WEIGHT.get(str(row.get("source") or ""), 0.3) * decay(ts)
        key = topic.lower()
        entry = heat.setdefault(
            key,
            {"topic": topic, "weight": 0.0, "sources": set(), "is_drug": False},
        )
        entry["weight"] += weight
        entry["sources"].add(str(row.get("source") or ""))
        payload = _payload_dict(row.get("payload"))
        if payload.get("is_drug"):
            entry["is_drug"] = True

    ranked = sorted(heat.values(), key=lambda item: -item["weight"])[:10]
    for item in ranked:
        item["sources"] = sorted(item["sources"])
        item["weight"] = round(item["weight"], 2)
    return ranked


class ContextBuilder:
    def __init__(self, db, cache, embed):
        self.db, self.cache, self.embed = db, cache, embed

    async def build(self, student_id, utterance: str | None = None) -> StudentContext:
        snap = await self._snapshot(student_id)
        ctx = StudentContext(**snap)
        if utterance:
            ctx.relevant_history = await self._semantic_recall(student_id, utterance)
        return ctx

    async def _snapshot(self, sid) -> dict:
        key = f"ctx:{sid}"
        hit = await self.cache.get(key)
        if hit:
            return json.loads(hit)

        db = self.db
        st = await db.fetchrow(
            "SELECT name, language, verbosity, exam_target, exam_date FROM students WHERE id=$1",
            sid,
        )
        mastery = await db.fetch(
            """SELECT s.name topic, m.score, m.last_seen_at FROM mastery m
               JOIN subtopics s ON s.id=m.subtopic_id WHERE m.student_id=$1
               ORDER BY m.score ASC LIMIT 8""",
            sid,
        )
        due = await db.fetchval("SELECT count(*) FROM cards WHERE student_id=$1 AND due_at<=now()", sid)
        acts = await db.fetch(
            """SELECT source, event_type, topic_text, entity_ref, outcome, payload, ts
               FROM student_activity WHERE student_id=$1 AND ts > now() - interval '30 days'
               ORDER BY ts DESC LIMIT 500""",
            sid,
        )
        turns = await db.fetch(
            """SELECT t.utterance, t.intent, t.ts FROM turns t JOIN sessions s ON s.id=t.session_id
               WHERE s.student_id=$1 ORDER BY t.ts DESC LIMIT 5""",
            sid,
        )

        recent_topics = aggregate_recent_topics([dict(a) for a in acts])

        def by(src: str, ev: str | None = None) -> list:
            return [a for a in acts if a["source"] == src and (ev is None or a["event_type"] == ev)]

        snap = StudentContext(
            name=st["name"] if st else "",
            language=st["language"] if st else "en",
            verbosity=st["verbosity"] if st else "brief",
            exam_target=st["exam_target"] if st else None,
            days_to_exam=days_until_exam(st["exam_date"]) if st else None,
            weak_topics=[
                {
                    "topic": m["topic"],
                    "score": float(m["score"]),
                    "last_seen": m["last_seen_at"].isoformat(),
                }
                for m in mastery
                if m["score"] < 0.6
            ],
            strong_topics=[m["topic"] for m in mastery if m["score"] >= 0.85],
            cards_due=due or 0,
            recent_topics=recent_topics,
            recent_searches=[a["topic_text"] for a in by("medical_research", "search") if a["topic_text"]][:8],
            saved_papers=[
                {"ref": a["entity_ref"], "title": _payload_dict(a["payload"]).get("title")}
                for a in by("medical_research", "paper_saved")
            ][:5],
            active_docs=await self._active_docs(sid),
            recent_cases=[
                {
                    "id": a["entity_ref"],
                    "dx": _payload_dict(a["payload"]).get("dx"),
                    "missed": a["event_type"] == "dx_missed",
                }
                for a in by("clinical_cases")
            ][:5],
            anatomy_regions=list(dict.fromkeys(a["topic_text"] for a in by("anatomy") if a["topic_text"]))[:5],
            community_interests=list(dict.fromkeys(a["topic_text"] for a in by("communities") if a["topic_text"]))[:5],
            peer_chat_topics=list(dict.fromkeys(a["topic_text"] for a in by("personal_chats") if a["topic_text"]))[:5],
            last_voice_turns=[{"utterance": t["utterance"], "intent": t["intent"]} for t in turns],
        )
        data = asdict(snap)
        await self.cache.set(key, json.dumps(data, default=str), ex=300)
        return data

    async def _active_docs(self, sid):
        rows = await self.db.fetch(
            """SELECT d.id, d.title FROM documents d
               LEFT JOIN student_activity a ON a.entity_ref = d.id::text AND a.student_id=$1
               WHERE d.owner_id=$1 GROUP BY d.id ORDER BY max(a.ts) DESC NULLS LAST LIMIT 3""",
            sid,
        )
        return [{"id": str(r["id"]), "title": r["title"]} for r in rows]

    async def _semantic_recall(self, sid, utterance, k=5):
        vec = await self.embed(utterance)
        rows = await self.db.fetch(
            """SELECT source, event_type, topic_text, entity_ref, ts,
                      1 - (embedding <=> $2) AS sim
               FROM student_activity
               WHERE student_id=$1 AND embedding IS NOT NULL
               ORDER BY embedding <=> $2 LIMIT $3""",
            sid,
            vec,
            k,
        )
        return [dict(r) for r in rows if r["sim"] > 0.55]


# ───────────────────────── 5. Orchestrator integration ─────────────────────────
class VoiceOrchestrator:
    """Replaces the 'Route' (step 4) and 'Compose' (step 7) of the 8-step turn flow."""

    def __init__(self, ctx_builder, router, agents: dict, retriever, logger, *, semantic_judge=None):
        self.ctxb, self.router, self.agents = ctx_builder, router, agents
        self.retriever = retriever
        self.log = logger
        self.semantic_judge = semantic_judge

    async def handle_turn(self, student_id, session_id, utterance: str):
        del session_id  # reserved for session-scoped tools
        ctx = await self.ctxb.build(student_id, utterance)
        raw_plan = await self.router(utterance, ctx.router_brief())
        plan = RouterPlan.model_validate(raw_plan)

        clarify = router_needs_history_clarification(utterance, plan, ctx.relevant_history)
        if clarify:
            script = compose_script([], ctx.composer_style(), TurnGroundingMetrics(abstain=True), abstain=clarify)
            await self._log_turn(student_id, plan, script.metrics)
            return script

        hits = await self.retriever(student_id, plan.resolved_utterance, ctx)
        passage_map = {h.passage.source_id: h.passage for h in hits}

        outputs: list[AgentTurnOutput] = []
        for agent_name in plan.agents:
            gated = gate_retrieval(hits, agent_name)
            if isinstance(gated, Abstain):
                script = compose_script([], ctx.composer_style(), TurnGroundingMetrics(abstain=True), abstain=gated)
                await self._log_turn(student_id, plan, script.metrics, abstain=gated)
                return script
            agent = self.agents[agent_name]
            raw = await agent.run(plan.resolved_utterance, ctx.slice_for(agent_name), plan.token_budget)
            outputs.append(AgentTurnOutput.model_validate(raw))

        verified, metrics = await verify_turn_outputs(outputs, passage_map, judge=self.semantic_judge)
        script = compose_script(verified, ctx.composer_style(), metrics)
        await self._log_turn(student_id, plan, script.metrics, verified_count=len(verified))
        return script

    async def _log_turn(self, student_id, plan: RouterPlan, metrics: TurnGroundingMetrics, **extra):
        await self.log.log(
            student_id,
            Source.VOICE,
            "turn",
            topic_text=plan.topic,
            payload={
                "intent": plan.intent,
                "agents": plan.agents,
                "grounding": metrics.model_dump(),
                **extra,
            },
        )


ROUTER_SYSTEM = """You route one voice turn. You are given STUDENT_BRIEF built from everything the student
did across the app (study, cases, research, documents, anatomy, communities, settings).
Rules:
1. Resolve references ("that", "my notes", "the paper I saved", "continue", "that case") using STUDENT_BRIEF
   and relevant_history; output `resolved_utterance` with the reference made explicit.
2. "Quiz me" / "revise" with no topic -> use weak topics first, then recent topics.
3. "Explain X" -> include Tutor; if an active doc covers X, tell Tutor to ground in that doc first.
4. "What's new" with no topic -> Research with recent_searches + subjects in progress.
5. "Plan" -> Planner; always include days_to_exam and weak topics.
6. Never invent history. If the brief lacks it, ask one short clarifying question.
7. Personal Chats / Communities data is topic tags only; never quote it back to the student.
Return JSON: {intent, risk, agents, token_budget, resolved_utterance, topic}."""