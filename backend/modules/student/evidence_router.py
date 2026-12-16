"""Student evidence-core routes. Personal diagnosis and image reading are refused."""

from __future__ import annotations

from fastapi import APIRouter, Depends, File, Form, UploadFile
from sqlalchemy.orm import Session

from src.database.connection import get_db
from modules.student.deps import require_student
from modules.student.evidence_voice import ask_with_voice
from modules.student.evidence_service import (
    add_pdf,
    ask_session,
    attach_works,
    create_session,
    profile_snapshot,
    search_session,
    serialize_session,
    _require_session,
)

router = APIRouter(prefix="/api/student/evidence", tags=["student-evidence"])


@router.get("/profile")
def evidence_profile(db: Session = Depends(get_db), user=Depends(require_student)):
    return profile_snapshot(db, user)


@router.post("/sessions")
def evidence_create(payload: dict, db: Session = Depends(get_db), user=Depends(require_student)):
    return create_session(db, user, "" if payload.get("question") is None else str(payload.get("question")))


@router.get("/sessions/{session_id}")
def evidence_get(session_id: str, db: Session = Depends(get_db), user=Depends(require_student)):
    return serialize_session(db, _require_session(db, user, session_id))


@router.post("/sessions/{session_id}/search")
def evidence_search(session_id: str, db: Session = Depends(get_db), user=Depends(require_student)):
    return search_session(db, user, session_id)


@router.post("/sessions/{session_id}/works")
def evidence_attach(session_id: str, payload: dict, db: Session = Depends(get_db), user=Depends(require_student)):
    raw = payload.get("openalex_ids")
    ids = raw if isinstance(raw, list) else []
    return attach_works(db, user, session_id, [str(item) for item in ids])


@router.post("/sessions/{session_id}/pdf")
async def evidence_pdf(
    session_id: str,
    openalex_id: str = Form(...),
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    user=Depends(require_student),
):
    data = await file.read()
    return add_pdf(db, user, session_id, openalex_id, data, file.content_type or "")


@router.post("/sessions/{session_id}/ask")
def evidence_ask(session_id: str, payload: dict, db: Session = Depends(get_db), user=Depends(require_student)):
    raw = payload.get("openalex_ids")
    ids = raw if isinstance(raw, list) else []
    return ask_session(
        db,
        user,
        session_id,
        "" if payload.get("question") is None else str(payload.get("question")),
        [str(item) for item in ids],
    )


@router.post("/sessions/{session_id}/voice")
async def evidence_voice(
    session_id: str,
    openalex_ids: str = Form(""),
    language: str = Form(""),
    audio: UploadFile = File(...),
    db: Session = Depends(get_db),
    user=Depends(require_student),
):
    data = await audio.read()
    ids = [part.strip() for part in openalex_ids.split(",") if part.strip()]
    return ask_with_voice(db, user, session_id, data, audio.filename or "clip.webm", language, ids)
