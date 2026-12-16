"""Scheduled specialty reports and clinic reminders for one student.

Reports repeat claims that already passed evidence checks. They do not add citations.
Voice audio is never written here.
"""

from __future__ import annotations

from datetime import datetime, timedelta, timezone

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from modules.student.models import (
    StudentClinicReminder,
    StudentEvidenceClaim,
    StudentEvidenceSession,
    StudentEvidenceWork,
    StudentResearchPlan,
    StudentResearchReport,
    StudentResearchTimeline,
)

def _now() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def _plan(db: Session, user) -> StudentResearchPlan | None:
    return db.query(StudentResearchPlan).filter(StudentResearchPlan.owner_user_id == user.id).one_or_none()


def _require_plan(db: Session, user) -> StudentResearchPlan:
    row = _plan(db, user)
    if row is None or row.approved_at is None:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Approve a research plan before it can run.")
    return row


def save_plan(db: Session, user, specialty: str, cadence_days: int, voice_opt_in: bool, approved: bool) -> dict:
    specialty = " ".join(specialty.split())
    if not specialty or len(specialty) > 120:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Enter a specialty of up to 120 characters.")
    if cadence_days < 1 or cadence_days > 30:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Choose a schedule between 1 and 30 days.")
    row = _plan(db, user)
    if row is None:
        row = StudentResearchPlan(owner_user_id=user.id, specialty=specialty, cadence_days=cadence_days)
        db.add(row)
    row.specialty = specialty
    row.cadence_days = cadence_days
    row.voice_opt_in = bool(voice_opt_in)
    if approved:
        row.approved_at = _now()
        row.next_run_at = row.next_run_at or _now()
    else:
        row.approved_at = None
        row.next_run_at = None
    db.commit()
    db.refresh(row)
    return serialize_plan(row)


def serialize_plan(row: StudentResearchPlan | None) -> dict:
    if row is None:
        return {"specialty": "", "cadence_days": 7, "approved": False, "voice_opt_in": False, "next_run_at": None}
    return {
        "specialty": row.specialty,
        "cadence_days": row.cadence_days,
        "approved": row.approved_at is not None,
        "voice_opt_in": bool(row.voice_opt_in),
        "next_run_at": row.next_run_at.isoformat() if row.next_run_at else None,
    }


def _matches(specialty: str, question: str, titles: list[str]) -> bool:
    needle = specialty.casefold()
    haystack = " ".join([question, *titles]).casefold()
    return needle in haystack


def build_report(db: Session, user) -> dict:
    plan = _require_plan(db, user)
    sessions = db.query(StudentEvidenceSession).filter(StudentEvidenceSession.owner_user_id == user.id).all()
    kept = []
    for session in sessions:
        works = db.query(StudentEvidenceWork).filter(StudentEvidenceWork.session_id == session.id).all()
        if not _matches(plan.specialty, session.question, [work.title for work in works]):
            continue
        claims = (
            db.query(StudentEvidenceClaim)
            .filter(
                StudentEvidenceClaim.session_id == session.id,
                StudentEvidenceClaim.label.in_(("published_finding", "author_interpretation", "ai_idea")),
            )
            .all()
        )
        work_ids = {work.id: work for work in works}
        for claim in claims:
            work = work_ids.get(claim.work_id)
            if claim.label != "ai_idea" and (work is None or not claim.quote):
                continue
            kept.append({
                "label": claim.label,
                "text": claim.text,
                "quote": claim.quote,
                "openalex_id": work.openalex_id if work else None,
                "is_preprint": bool(work.is_preprint) if work else False,
                "question": session.question,
            })
    body = {
        "specialty": plan.specialty,
        "findings": [item for item in kept if item["label"] == "published_finding"],
        "interpretations": [item for item in kept if item["label"] == "author_interpretation"],
        "ideas": [item for item in kept if item["label"] == "ai_idea"],
        "note": "Each finding below was already checked against a paper passage. Ideas are not results.",
    }
    if not kept:
        body["note"] = f"No checked claims in {plan.specialty} yet. Search and verify papers before the next report."
    report = StudentResearchReport(owner_user_id=user.id, plan_id=plan.id, specialty=plan.specialty, body=body)
    db.add(report)
    db.flush()
    db.add(StudentResearchTimeline(
        owner_user_id=user.id,
        kind="report",
        title=f"{plan.specialty} research report",
        detail=body["note"],
        occurs_at=_now(),
    ))
    plan.next_run_at = _now() + timedelta(days=plan.cadence_days)
    db.commit()
    return serialize_report(report)


def run_if_due(db: Session, user) -> dict | None:
    plan = _plan(db, user)
    if plan is None or plan.approved_at is None or plan.next_run_at is None:
        return None
    if plan.next_run_at > _now():
        return None
    return build_report(db, user)


def add_appointment(db: Session, user, title: str, starts_at: datetime, location: str | None) -> dict:
    title = " ".join(title.split())
    if not title or len(title) > 200:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Enter an appointment title.")
    if starts_at < _now() - timedelta(days=1):
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Choose a current or upcoming appointment.")
    row = StudentClinicReminder(owner_user_id=user.id, title=title, starts_at=starts_at, location=(location or "")[:200] or None)
    db.add(row)
    db.flush()
    db.add(StudentResearchTimeline(
        owner_user_id=user.id,
        kind="appointment",
        title=title,
        detail=row.location,
        occurs_at=starts_at,
    ))
    db.commit()
    db.refresh(row)
    return {"id": str(row.id), "title": row.title, "starts_at": row.starts_at.isoformat(), "location": row.location}


def timeline(db: Session, user) -> dict:
    due = run_if_due(db, user)
    events = (
        db.query(StudentResearchTimeline)
        .filter(StudentResearchTimeline.owner_user_id == user.id)
        .order_by(StudentResearchTimeline.occurs_at.desc())
        .limit(40)
        .all()
    )
    upcoming = (
        db.query(StudentClinicReminder)
        .filter(StudentClinicReminder.owner_user_id == user.id, StudentClinicReminder.starts_at >= _now())
        .order_by(StudentClinicReminder.starts_at)
        .limit(10)
        .all()
    )
    reports = (
        db.query(StudentResearchReport)
        .filter(StudentResearchReport.owner_user_id == user.id)
        .order_by(StudentResearchReport.created_at.desc())
        .limit(5)
        .all()
    )
    return {
        "plan": serialize_plan(_plan(db, user)),
        "latest_report": serialize_report(reports[0]) if reports else due,
        "upcoming_appointments": [
            {"id": str(row.id), "title": row.title, "starts_at": row.starts_at.isoformat(), "location": row.location}
            for row in upcoming
        ],
        "events": [
            {"id": str(row.id), "kind": row.kind, "title": row.title, "detail": row.detail, "occurs_at": row.occurs_at.isoformat()}
            for row in events
        ],
    }


def serialize_report(row: StudentResearchReport | None) -> dict | None:
    if row is None:
        return None
    return {
        "id": str(row.id),
        "specialty": row.specialty,
        "created_at": row.created_at.isoformat() if row.created_at else None,
        "body": row.body,
    }


def voice_allowed(db: Session, user) -> StudentResearchPlan:
    plan = _require_plan(db, user)
    if not plan.voice_opt_in:
        raise HTTPException(status.HTTP_403_FORBIDDEN, "Turn on voice in your research plan. Audio is not stored.")
    return plan
