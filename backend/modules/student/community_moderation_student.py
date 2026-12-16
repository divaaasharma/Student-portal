"""Student self-service Community moderation routes."""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from src.database.connection import get_db
from src.database.models import User
from modules.student.community_moderation import (
    REPORT_REASONS, active_points, active_restrictions, audit, enforce_restrictions,
    incident_hash, notify_moderation, required_rank, seal_evidence, write_lock,
)
from modules.student.community_moderation_models import (
    ModerationAppeal, ModerationCase, ModerationPreference, ModerationReport, ModerationRestriction,
    ModerationStrike,
)
from modules.student.community_rbac import can_use_community, require_channel_member
from modules.student.community_service import _channel_by_slug, _message_or_404
from modules.student.deps import require_community_participant
from modules.student.models import StudentCommunityChannel

router = APIRouter(prefix="/api/student/community/moderation", tags=["student-community-moderation"])


class ReportBody(BaseModel):
    channel_slug: str
    message_id: UUID
    reason: str
    description: str | None = Field(default=None, max_length=2000)


class PreferenceBody(BaseModel):
    kind: str
    target_id: UUID
    enabled: bool = True


class AppealBody(BaseModel):
    case_id: UUID
    reason: str = Field(min_length=8, max_length=2000)


def _require_community(db: Session, user: User) -> None:
    if not can_use_community(db, user):
        raise HTTPException(403, "Community access denied.")


@router.post("/reports")
def create_report(body: ReportBody, db: Session = Depends(get_db), user: User = Depends(require_community_participant)):
    _require_community(db, user)
    if body.reason not in REPORT_REASONS:
        raise HTTPException(400, "Invalid report reason.")
    channel = _channel_by_slug(db, body.channel_slug)
    require_channel_member(db, channel, user)
    enforce_restrictions(db, user.id, channel.id, operation="read")
    message = _message_or_404(db, str(body.message_id))
    if message.channel_id != channel.id:
        raise HTTPException(404, "Message not found.")
    if message.author_user_id == user.id:
        raise HTTPException(400, "You cannot report your own message.")
    write_lock(db, user.id)
    key = incident_hash("report", channel.id, message.id)
    case = db.query(ModerationCase).filter_by(incident_key=key).with_for_update().one_or_none()
    if case is None:
        case = ModerationCase(
            channel_id=channel.id, subject_id=message.author_user_id, message_id=message.id,
            incident_key=key, content_digest=incident_hash(message.body or "", message.id),
            source="User", status="submitted", category=body.reason, severity=0, confidence=None,
            required_rank=required_rank(db, message.author_user_id, channel.id),
            evidence=seal_evidence({"body": message.body, "reason": body.reason}),
            explanation="User report pending review.",
        )
        db.add(case)
        db.flush()
        audit(db, "user_report_opened", user.id, case.id, {"reason": body.reason})
    elif case.subject_id == user.id:
        raise HTTPException(403, "You cannot access this report queue.")
    try:
        db.add(ModerationReport(
            case_id=case.id, reporter_id=user.id, reason=body.reason,
            description=seal_evidence({"text": body.description}) if body.description else None,
        ))
        db.flush()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "You already reported this message.") from None
    if case.status in {"resolved", "dismissed", "false_positive", "approved"}:
        case.status = "under_review"
    audit(db, "user_report_added", user.id, case.id, {"reason": body.reason})
    db.commit()
    notify_moderation(user.id, message.author_user_id)
    return {"report_id": str(case.id), "status": case.status}


@router.put("/preferences")
def set_preference(body: PreferenceBody, db: Session = Depends(get_db), user: User = Depends(require_community_participant)):
    if body.kind not in {"block_user", "mute_user", "hide_message"}:
        raise HTTPException(400, "Invalid preference.")
    existing = db.get(ModerationPreference, {"owner_id": user.id, "kind": body.kind, "target_id": body.target_id})
    if existing is None:
        existing = db.query(ModerationPreference).filter_by(
            owner_id=user.id, kind=body.kind, target_id=body.target_id,
        ).one_or_none()
    if body.enabled and existing is None:
        db.add(ModerationPreference(owner_id=user.id, kind=body.kind, target_id=body.target_id))
    elif not body.enabled and existing is not None:
        db.delete(existing)
    if body.kind == "block_user":
        from modules.student.social_service import block_user, unblock_user

        if body.enabled:
            try:
                block_user(db, user, str(body.target_id))
                return {"ok": True}
            except HTTPException:
                pass
        else:
            unblock_user(db, user, str(body.target_id))
            return {"ok": True}
    db.commit()
    return {"ok": True}


@router.get("/me")
def my_moderation(db: Session = Depends(get_db), user: User = Depends(require_community_participant)):
    _require_community(db, user)
    report_rows = (
        db.query(ModerationReport, ModerationCase, StudentCommunityChannel.slug)
        .join(ModerationCase, ModerationCase.id == ModerationReport.case_id)
        .join(StudentCommunityChannel, StudentCommunityChannel.id == ModerationCase.channel_id)
        .filter(ModerationReport.reporter_id == user.id)
        .order_by(ModerationReport.created_at.desc())
        .limit(100)
        .all()
    )
    reports = [{
        "id": str(report.id), "case_id": str(case.id), "channel_slug": slug, "reason": report.reason,
        "created_at": report.created_at.isoformat(), "status": case.status, "resolution": case.resolution,
    } for report, case, slug in report_rows]
    strike_rows = (
        db.query(ModerationStrike, ModerationCase, StudentCommunityChannel.slug)
        .join(ModerationCase, ModerationCase.id == ModerationStrike.case_id)
        .join(StudentCommunityChannel, StudentCommunityChannel.id == ModerationCase.channel_id)
        .filter(ModerationStrike.subject_id == user.id)
        .order_by(ModerationStrike.created_at.desc())
        .limit(100)
        .all()
    )
    violations = [{
        "id": str(case.id), "channel_slug": slug, "category": case.category, "severity": case.severity,
        "points": strike.points, "created_at": strike.created_at.isoformat(),
        "expires_at": strike.expires_at.isoformat(), "status": case.status, "resolution": case.resolution,
        "revoked": strike.revoked_at is not None,
    } for strike, case, slug in strike_rows]
    restrictions = []
    for row in active_restrictions(db, user.id).order_by(ModerationRestriction.starts_at.desc()).all():
        channel = db.get(StudentCommunityChannel, row.channel_id) if row.channel_id else None
        restrictions.append({
            "id": str(row.id), "kind": row.kind, "channel_slug": channel.slug if channel else None,
            "starts_at": row.starts_at.isoformat(),
            "ends_at": row.ends_at.isoformat() if row.ends_at else None, "reason": row.reason,
        })
    return {
        "reports": reports, "violations": violations, "restrictions": restrictions,
        "active_points": active_points(db, user.id),
    }


@router.post("/appeals")
def create_appeal(body: AppealBody, db: Session = Depends(get_db), user: User = Depends(require_community_participant)):
    case = db.get(ModerationCase, body.case_id)
    if case is None or case.subject_id != user.id:
        raise HTTPException(404, "Case not found.")
    if case.status not in {"action_taken", "resolved", "dismissed"}:
        raise HTTPException(400, "This case cannot be appealed yet.")
    try:
        appeal = ModerationAppeal(case_id=case.id, appellant_id=user.id, reason=seal_evidence({"text": body.reason}))
        db.add(appeal)
        case.status = "appealed"
        case.required_rank = max(case.required_rank + 1, required_rank(db, case.subject_id, case.channel_id))
        audit(db, "appeal_submitted", user.id, case.id)
        db.flush()
        db.commit()
    except IntegrityError:
        db.rollback()
        raise HTTPException(409, "An appeal already exists for this case.") from None
    notify_moderation(user.id)
    return {"appeal_id": str(appeal.id), "status": "appealed"}


@router.post("/cases/{case_id}/review")
def request_review(case_id: UUID, db: Session = Depends(get_db), user: User = Depends(require_community_participant)):
    case = db.get(ModerationCase, case_id)
    if case is None or case.subject_id != user.id:
        raise HTTPException(404, "Case not found.")
    if case.status in {"approved", "resolved", "false_positive"}:
        return {"status": case.status}
    case.status = "under_review"
    audit(db, "author_requested_review", user.id, case.id)
    db.commit()
    notify_moderation(user.id)
    return {"status": case.status}
