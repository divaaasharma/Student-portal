"""Student research schedule, specialty reports, and clinic reminder timeline."""

from __future__ import annotations

from datetime import datetime

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from src.database.connection import get_db
from modules.student.deps import require_student
from modules.student.research_companion import add_appointment, save_plan, timeline

router = APIRouter(prefix="/api/student/research-companion", tags=["student-research-companion"])


@router.get("/timeline")
def companion_timeline(db: Session = Depends(get_db), user=Depends(require_student)):
    return timeline(db, user)


@router.put("/plan")
def companion_plan(payload: dict, db: Session = Depends(get_db), user=Depends(require_student)):
    try:
        cadence = int(payload.get("cadence_days") or 7)
    except (TypeError, ValueError):
        cadence = 0
    return save_plan(
        db,
        user,
        "" if payload.get("specialty") is None else str(payload.get("specialty")),
        cadence,
        bool(payload.get("voice_opt_in")),
        bool(payload.get("approved")),
    )


@router.post("/appointments")
def companion_appointment(payload: dict, db: Session = Depends(get_db), user=Depends(require_student)):
    raw = str(payload.get("starts_at") or "")
    try:
        starts = datetime.fromisoformat(raw.replace("Z", "+00:00")).replace(tzinfo=None)
    except ValueError as exc:
        raise HTTPException(400, "Enter a valid appointment time.") from exc
    location = payload.get("location")
    return add_appointment(
        db,
        user,
        "" if payload.get("title") is None else str(payload.get("title")),
        starts,
        None if location is None else str(location),
    )
