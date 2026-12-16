"""Personal workspace counts. Streak is derived from existing rows, not a stored counter."""

from __future__ import annotations

from datetime import date, datetime, timedelta, timezone

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from src.database.models import StudentProfile
from modules.student.chat_service import visible_saved_messages
from modules.student.models import (
    StudentAnalyserDocument,
    StudentChatMessage,
    StudentDirectMessage,
)
from modules.student.schemas import serialize_workspace


def streak_from_days(days: set[date], today: date) -> int:
    """Consecutive UTC days ending today, or yesterday when today is still quiet.

    Activity last seen two or more days ago does not continue a streak.
    """
    if today in days:
        cursor = today
    elif today - timedelta(days=1) in days:
        cursor = today - timedelta(days=1)
    else:
        return 0
    count = 0
    while cursor in days:
        count += 1
        cursor -= timedelta(days=1)
    return count


def _utc_day(value) -> date | None:
    if not isinstance(value, datetime):
        return None
    if value.tzinfo is not None:
        value = value.astimezone(timezone.utc).replace(tzinfo=None)
    return value.date()


def _days_for(db: Session, column, criterion) -> set[date]:
    found: set[date] = set()
    for (value,) in db.query(column).filter(criterion).all():
        day = _utc_day(value)
        if day is not None:
            found.add(day)
    return found


def _activity_days(db: Session, user_id) -> set[date]:
    """Global posts, sent personal messages, and analyser uploads. Search is stateless."""
    days: set[date] = set()
    days.update(
        _days_for(db, StudentChatMessage.created_at, StudentChatMessage.author_user_id == user_id)
    )
    days.update(
        _days_for(db, StudentDirectMessage.created_at, StudentDirectMessage.author_user_id == user_id)
    )
    days.update(
        _days_for(
            db,
            StudentAnalyserDocument.created_at,
            StudentAnalyserDocument.owner_user_id == user_id,
        )
    )
    return days


def _profile_or_404(db: Session, user) -> StudentProfile:
    profile = (
        db.query(StudentProfile)
        .filter(StudentProfile.user_id == user.id)
        .one_or_none()
    )
    if profile is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Student profile not found",
        )
    return profile


def load_workspace(db: Session, user, *, today: date | None = None) -> dict:
    profile = _profile_or_404(db, user)
    anchor = today or datetime.now(timezone.utc).date()
    return serialize_workspace(
        profile,
        streak_days=streak_from_days(_activity_days(db, user.id), anchor),
        chat_messages=int(
            db.query(StudentChatMessage)
            .filter(StudentChatMessage.author_user_id == user.id)
            .count()
        ),
        documents=int(
            db.query(StudentAnalyserDocument)
            .filter(StudentAnalyserDocument.owner_user_id == user.id)
            .count()
        ),
        saved_notes=visible_saved_messages(db, user).count(),
    )
