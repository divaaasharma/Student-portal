"""SQLAlchemy retriever for grounded voice turns (notes, research, cases)."""
from __future__ import annotations

from sqlalchemy.orm import Session

from modules.student.grounding import RetrievalHit, SourcePassage, SourceType
from modules.student.models import (
    StudentAnalyserDocument,
    StudentClinicalCase,
    StudentResearchBrief,
)


def _score_query(query: str, haystack: str) -> float:
    if not query.strip() or not haystack.strip():
        return 0.0
    q = {w for w in query.lower().split() if len(w) > 2}
    if not q:
        return 0.0
    text = haystack.lower()
    hits = sum(1 for w in q if w in text)
    return min(1.0, hits / max(len(q), 1))


def retrieve_for_student(db: Session, user, query: str, *, limit: int = 8) -> list[RetrievalHit]:
    hits: list[RetrievalHit] = []

    docs = (
        db.query(StudentAnalyserDocument)
        .filter(StudentAnalyserDocument.owner_user_id == user.id)
        .order_by(StudentAnalyserDocument.updated_at.desc())
        .limit(5)
        .all()
    )
    for doc in docs:
        text = " ".join(part for part in (doc.filename or "", doc.extracted_text or "") if part)
        score = _score_query(query, text)
        if score <= 0.05 and not hits:
            score = 0.35
        if score <= 0:
            continue
        hits.append(
            RetrievalHit(
                score=score,
                passage=SourcePassage(
                    source_id=str(doc.id),
                    title=doc.filename or "Document",
                    text=text[:4000] or doc.filename or "Uploaded document",
                    source_type=SourceType.DOCUMENT,
                ),
            )
        )

    briefs = (
        db.query(StudentResearchBrief)
        .filter(StudentResearchBrief.owner_user_id == user.id)
        .order_by(StudentResearchBrief.created_at.desc())
        .limit(3)
        .all()
    )
    for brief in briefs:
        body = brief.body if isinstance(brief.body, dict) else {}
        chunks = []
        synthesis = body.get("synthesis")
        if isinstance(synthesis, dict):
            for bucket in ("consensus", "controversies", "gaps"):
                for row in synthesis.get(bucket) or []:
                    if isinstance(row, dict) and row.get("text"):
                        chunks.append(str(row["text"]))
        text = f"{brief.query}\n" + "\n".join(chunks)
        score = _score_query(query, text)
        if score <= 0:
            continue
        hits.append(
            RetrievalHit(
                score=min(1.0, score + 0.1),
                passage=SourcePassage(
                    source_id=str(brief.id),
                    title=brief.title,
                    text=text[:4000],
                    source_type=SourceType.RESEARCH_BRIEF,
                ),
            )
        )

    cases = (
        db.query(StudentClinicalCase)
        .filter(StudentClinicalCase.owner_user_id == user.id)
        .order_by(StudentClinicalCase.updated_at.desc())
        .limit(3)
        .all()
    )
    for case in cases:
        text = " ".join(
            part
            for part in (case.title or "", case.chief_complaint or "", case.opening or "")
            if part
        )
        score = _score_query(query, text)
        if score <= 0:
            continue
        hits.append(
            RetrievalHit(
                score=score,
                passage=SourcePassage(
                    source_id=str(case.id),
                    title=case.title or "Clinical case",
                    text=text[:4000],
                    source_type=SourceType.CASE,
                ),
            )
        )

    hits.sort(key=lambda row: -row.score)
    return hits[:limit]


def passages_by_id(hits: list[RetrievalHit]) -> dict[str, SourcePassage]:
    return {hit.passage.source_id: hit.passage for hit in hits}