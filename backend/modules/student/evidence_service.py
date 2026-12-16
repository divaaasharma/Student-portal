"""One-model evidence session: profile, OpenAlex search, PDF passages, citation checks."""

from __future__ import annotations

import json
import os
import re
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from src.database.models import StudentProfile
from src.llm.claude_client_factory import bedrock_message_text, get_bedrock_client, resolve_bedrock_model_id
from modules.student.evidence_openalex import (
    OpenAlexBudgetExceeded,
    OpenAlexUnavailable,
    get_work,
    search_works,
)
from modules.student.evidence_support import (
    REFUSAL,
    chunk_text,
    normalize_space,
    openalex_key,
    refuses_clinical_act,
    verify_claims,
)
from modules.student.models import (
    StudentEvidenceClaim,
    StudentEvidencePassage,
    StudentEvidenceSession,
    StudentEvidenceWork,
)

MAX_PDF_BYTES = 8 * 1024 * 1024
UNUSABLE = "The evidence assistant returned an unusable response."

SYSTEM = (
    "You help a medical student appraise published evidence. Use only the numbered passages. "
    'Return strictly one JSON object (no markdown fences or extra prose) with the exact key "claims", an array. Each item has keys label, text, openalex_id, quote. '
    "label is published_finding, author_interpretation, or ai_idea. "
    "published_finding and author_interpretation require openalex_id copied from a passage header "
    "and quote copied exactly from that passage, at least 24 characters. "
    "If the passages do not state the answer, return one claim with label published_finding, "
    "an empty openalex_id, text describing what was asked, and an empty quote. "
    "ai_idea is an untested suggestion: leave openalex_id and quote empty, and do not present it as a result. "
    "Do not diagnose patients, interpret ECGs, or read images. Do not invent papers."
)


def _http_from_openalex(exc: Exception) -> HTTPException:
    if isinstance(exc, OpenAlexBudgetExceeded):
        return HTTPException(status.HTTP_429_TOO_MANY_REQUESTS, str(exc))
    return HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Paper search is unavailable.")


def _uuid(value) -> UUID | None:
    if isinstance(value, UUID):
        return value
    try:
        return UUID(str(value))
    except (TypeError, ValueError):
        return None


def profile_snapshot(db: Session, user) -> dict:
    row = db.query(StudentProfile).filter(StudentProfile.user_id == user.id).one_or_none()
    if row is None:
        return {"full_name": None, "institution": None, "course_year": None, "interests": []}
    interests = row.interests if isinstance(row.interests, list) else []
    return {
        "full_name": row.full_name,
        "institution": row.institution,
        "course_year": row.course_year,
        "interests": [str(item) for item in interests[:12]],
    }


def _require_session(db: Session, user, session_id: str) -> StudentEvidenceSession:
    parsed = _uuid(session_id)
    row = db.get(StudentEvidenceSession, parsed) if parsed else None
    if row is None or str(row.owner_user_id) != str(user.id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Evidence session not found.")
    return row


def _guard(text: str) -> str:
    cleaned = normalize_space(text)
    if not cleaned or len(cleaned) > 1000:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Enter between 1 and 1000 characters.")
    if refuses_clinical_act(cleaned):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, REFUSAL)
    return cleaned


def create_session(db: Session, user, question: str) -> dict:
    row = StudentEvidenceSession(
        owner_user_id=user.id,
        question=_guard(question),
        profile_snapshot=profile_snapshot(db, user),
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return serialize_session(db, row)


def search_session(db: Session, user, session_id: str) -> dict:
    session = _require_session(db, user, session_id)
    try:
        works = search_works(session.question)
    except (OpenAlexBudgetExceeded, OpenAlexUnavailable) as exc:
        raise _http_from_openalex(exc) from exc
    return {"works": works}


def attach_works(db: Session, user, session_id: str, openalex_ids: list[str]) -> dict:
    session = _require_session(db, user, session_id)
    keys = []
    for raw in openalex_ids or []:
        key = openalex_key(str(raw))
        if key and key not in keys:
            keys.append(key)
    if not keys or len(keys) > 5:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Select 1 to 5 verified papers.")
    for key in keys:
        existing = (
            db.query(StudentEvidenceWork)
            .filter(StudentEvidenceWork.session_id == session.id, StudentEvidenceWork.openalex_id == key)
            .one_or_none()
        )
        if existing is not None:
            continue
        try:
            work = get_work(key)
        except (OpenAlexBudgetExceeded, OpenAlexUnavailable) as exc:
            raise _http_from_openalex(exc) from exc
        if work is None:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, f"{key} did not resolve in OpenAlex.")
        row = StudentEvidenceWork(session_id=session.id, **work)
        db.add(row)
        db.flush()
        _store_passages(db, row, chunk_text(row.abstract), "abstract")
    db.commit()
    return serialize_session(db, session)


def _store_passages(db: Session, work: StudentEvidenceWork, chunks: list[str], kind: str) -> None:
    start = db.query(StudentEvidencePassage).filter(StudentEvidencePassage.work_id == work.id).count()
    for offset, chunk in enumerate(chunks):
        if not chunk.strip():
            continue
        db.add(StudentEvidencePassage(
            work_id=work.id, ordinal=start + offset, source_kind=kind, text=chunk,
        ))


def add_pdf(db: Session, user, session_id: str, openalex_id: str, data: bytes, content_type: str) -> dict:
    session = _require_session(db, user, session_id)
    key = openalex_key(openalex_id)
    work = (
        db.query(StudentEvidenceWork)
        .filter(StudentEvidenceWork.session_id == session.id, StudentEvidenceWork.openalex_id == key)
        .one_or_none()
    )
    if work is None:
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Attach the PDF to a verified paper in this session.")
    if content_type not in {"application/pdf", "application/x-pdf"} or not data.startswith(b"%PDF"):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Upload a PDF.")
    if len(data) > MAX_PDF_BYTES:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "PDF exceeds 8 MB.")
    from src.services.chat_pdf_service import ChatPdfError, extract_pdf_content

    try:
        text, tables, _pages = extract_pdf_content(data)
    except ChatPdfError as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "The PDF could not be read.") from exc
    chunks = chunk_text(f"{text}\n{tables}", limit=40)
    if not chunks:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The PDF has no extractable text.")
    _store_passages(db, work, chunks, "pdf")
    db.commit()
    return serialize_session(db, session)


def complete_claims(prompt: str) -> dict:
    client = get_bedrock_client()
    if client is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "The evidence model is unavailable.")
    model = resolve_bedrock_model_id(os.getenv("DIA_BEDROCK_MODEL", ""))
    try:
        response = client.messages.create(
            model=model,
            max_tokens=1400,
            temperature=0,
            system=SYSTEM,
            messages=[{"role": "user", "content": prompt}],
        )
        raw = bedrock_message_text(response).strip()
        data = json.loads(raw[raw.find("{") : raw.rfind("}") + 1])
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, UNUSABLE) from exc
    claims = data.get("claims") if isinstance(data, dict) else None
    if not isinstance(claims, list) and isinstance(data, dict) and isinstance(data.get("key_claims"), list):
        claims = data["key_claims"]
    if not isinstance(claims, list):
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, UNUSABLE)
    return {"claims": claims}


def ask_session(db: Session, user, session_id: str, question: str, openalex_ids: list[str]) -> dict:
    session = _require_session(db, user, session_id)
    asked = _guard(question)
    keys = [key for key in (openalex_key(str(item)) for item in openalex_ids or []) if key]
    works = (
        db.query(StudentEvidenceWork)
        .filter(StudentEvidenceWork.session_id == session.id, StudentEvidenceWork.openalex_id.in_(keys or ["__none__"]))
        .all()
    )
    if not works:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Select a verified paper before asking.")
    passages = (
        db.query(StudentEvidencePassage)
        .filter(StudentEvidencePassage.work_id.in_([work.id for work in works]))
        .order_by(StudentEvidencePassage.ordinal)
        .all()
    )
    if not passages:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_ENTITY, "The selected papers have no passages to check.")
    ranked = _rank(asked, passages)[:12]
    lines = []
    for passage in ranked:
        work = next(item for item in works if item.id == passage.work_id)
        lines.append(
            f"[{work.openalex_id} | {'preprint' if work.is_preprint else 'published'} | {passage.source_kind}]\n{passage.text}"
        )
    profile = session.profile_snapshot or {}
    prompt = (
        f"Student year: {profile.get('course_year') or 'unspecified'}. "
        f"Interests: {', '.join(profile.get('interests') or []) or 'unspecified'}.\n"
        f"Research question: {session.question}\n"
        f"Appraisal question: {asked}\n\n"
        + "\n\n".join(lines)
    )
    drafted = complete_claims(prompt)
    works_by_key = {work.openalex_id: {"id": work.id, "is_preprint": bool(work.is_preprint)} for work in works}
    passages_by_work: dict[str, list[dict]] = {}
    for passage in passages:
        passages_by_work.setdefault(str(passage.work_id), []).append({"id": passage.id, "text": passage.text})
    checked = verify_claims(drafted["claims"], works_by_key, passages_by_work)
    for bucket in ("supported", "ideas", "unsupported"):
        for item in checked[bucket]:
            db.add(StudentEvidenceClaim(
                session_id=session.id,
                work_id=item["work_id"],
                label=item["label"],
                text=item["text"][:2000],
                quote=item.get("quote"),
                reason=item.get("reason"),
            ))
    db.commit()
    payload = serialize_session(db, session)
    payload["appraisal"] = checked
    return payload


def _rank(question: str, passages: list[StudentEvidencePassage]) -> list[StudentEvidencePassage]:
    tokens = set(re.findall(r"[a-z0-9]{4,}", question.casefold()))
    def score(passage: StudentEvidencePassage) -> int:
        words = set(re.findall(r"[a-z0-9]{4,}", passage.text.casefold()))
        return len(tokens & words)
    return sorted(passages, key=score, reverse=True)


def serialize_session(db: Session, session: StudentEvidenceSession) -> dict:
    works = db.query(StudentEvidenceWork).filter(StudentEvidenceWork.session_id == session.id).all()
    claims = (
        db.query(StudentEvidenceClaim)
        .filter(StudentEvidenceClaim.session_id == session.id)
        .order_by(StudentEvidenceClaim.created_at)
        .all()
    )
    work_key = {work.id: work.openalex_id for work in works}
    return {
        "id": str(session.id),
        "question": session.question,
        "profile": session.profile_snapshot,
        "works": [
            {
                "openalex_id": work.openalex_id,
                "title": work.title,
                "year": work.year,
                "doi": work.doi,
                "landing_url": work.landing_url,
                "is_preprint": bool(work.is_preprint),
            }
            for work in works
        ],
        "claims": [
            {
                "id": str(claim.id),
                "label": claim.label,
                "text": claim.text,
                "quote": claim.quote,
                "reason": claim.reason,
                "openalex_id": work_key.get(claim.work_id),
            }
            for claim in claims
        ],
    }
