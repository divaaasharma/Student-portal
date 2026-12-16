"""Admin Community moderation queue, decisions, settings and stats."""

from __future__ import annotations

from copy import deepcopy
from datetime import timedelta
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import func, or_
from sqlalchemy.orm import Session

from src.auth.security import get_current_user
from src.database.connection import get_db
from src.database.models import User
from modules.student.community_moderation import (
    DEFAULT_POLICY, TIERS, active_points, audit, can_review, configured_rank, decrypt_evidence,
    notify_moderation, policy, reviewer_rank, seal_evidence, severity_tier, utcnow, write_lock,
)
from modules.student.community_moderation_models import (
    ModerationAppeal, ModerationCase, ModerationPolicy, ModerationReport, ModerationRestriction,
    ModerationStrike,
)
from modules.student.community_realtime import publish_room_change
from modules.student.community_rbac import ROLE_MEMBER, get_membership
from modules.student.models import StudentChannelMember, StudentChatMessage, StudentCommunityChannel

router = APIRouter(prefix="/api/admin/community-moderation", tags=["admin-community-moderation"])


def get_admin_user(user: User = Depends(get_current_user)) -> User:
    if user.user_type != "admin" or not user.is_active:
        raise HTTPException(status_code=403, detail="Admin access required.")
    return user



class DecisionBody(BaseModel):
    action: str
    reason: str = Field(min_length=3, max_length=2000)
    duration_minutes: int | None = Field(default=None, ge=1, le=525600)
    appeal_id: UUID | None = None


class SettingsBody(BaseModel):
    thresholds: list[int]
    points: list[int]
    point_expiry_days: int = Field(ge=1, le=365)
    durations_minutes: list[int]
    critical_hold_minutes: int = Field(ge=0, le=10080)
    evidence_retention_days: int = Field(ge=1, le=3650)
    categories: list[str]
    escalation_ranks: list[int]
    notifications: bool


def _username(user: User | None) -> str:
    if user is None:
        return "Unknown"
    return (getattr(user, "full_name", None) or getattr(user, "email", None) or str(user.id))[:120]


def _role_label(db: Session, user: User, channel_id: UUID) -> str:
    if configured_rank(user.id) >= 2:
        return "super_admin"
    if user.user_type == "admin":
        return "community_admin"
    membership = get_membership(db, channel_id, user.id)
    if membership and membership.status == "active" and membership.role in {"owner", "moderator"}:
        return membership.role
    return user.user_type or "student"


def _serialize_case(db: Session, case: ModerationCase, config: dict) -> dict:
    subject = db.get(User, case.subject_id)
    channel = db.get(StudentCommunityChannel, case.channel_id)
    return {
        "id": str(case.id), "subject_id": str(case.subject_id), "username": _username(subject),
        "role": _role_label(db, subject, case.channel_id) if subject else "unknown",
        "channel_slug": channel.slug if channel else None, "category": case.category,
        "severity": case.severity, "confidence": case.confidence,
        "tier": severity_tier(case.severity, config), "source": case.source, "status": case.status,
        "created_at": case.created_at.isoformat(), "points": active_points(db, case.subject_id),
        "required_rank": case.required_rank,
    }


def _stats(db: Session) -> dict:
    now = utcnow()
    total = db.query(func.count(ModerationCase.id)).scalar() or 0
    pending = db.query(func.count(ModerationCase.id)).filter(
        ModerationCase.status.in_(("submitted", "under_review", "appealed"))
    ).scalar() or 0
    critical = db.query(func.count(ModerationCase.id)).filter(ModerationCase.severity >= 80).scalar() or 0
    confirmed = db.query(func.count(ModerationStrike.id)).filter(ModerationStrike.revoked_at.is_(None)).scalar() or 0
    muted = db.query(func.count(ModerationRestriction.id)).filter(
        ModerationRestriction.kind == "mute", ModerationRestriction.revoked_at.is_(None),
        or_(ModerationRestriction.ends_at.is_(None), ModerationRestriction.ends_at > now),
    ).scalar() or 0
    suspended = db.query(func.count(ModerationRestriction.id)).filter(
        ModerationRestriction.kind == "suspend", ModerationRestriction.revoked_at.is_(None),
        or_(ModerationRestriction.ends_at.is_(None), ModerationRestriction.ends_at > now),
    ).scalar() or 0
    blocked = db.query(func.count(ModerationRestriction.id)).filter(
        ModerationRestriction.kind == "block", ModerationRestriction.revoked_at.is_(None),
        or_(ModerationRestriction.ends_at.is_(None), ModerationRestriction.ends_at > now),
    ).scalar() or 0
    # Count subjects with more than one active strike.
    repeats = db.query(ModerationStrike.subject_id).filter(
        ModerationStrike.revoked_at.is_(None), ModerationStrike.expires_at > now,
    ).group_by(ModerationStrike.subject_id).having(func.count(ModerationStrike.id) > 1).count()
    appeals = db.query(func.count(ModerationAppeal.id)).filter(ModerationAppeal.status == "submitted").scalar() or 0
    false_pos = db.query(func.count(ModerationCase.id)).filter(ModerationCase.status == "false_positive").scalar() or 0
    decided = db.query(func.count(ModerationCase.id)).filter(
        ModerationCase.status.in_(("action_taken", "resolved", "false_positive", "dismissed", "approved"))
    ).scalar() or 0
    rate = (false_pos / decided) if decided else 0.0
    return {
        "total_flagged": total, "pending_reports": pending, "critical_violations": critical,
        "confirmed_violations": confirmed, "muted": muted, "suspended": suspended, "blocked": blocked,
        "repeat_offenders": repeats, "pending_appeals": appeals, "false_positive_rate": round(rate, 4),
    }


def _validate_settings(body: SettingsBody) -> dict:
    if body.thresholds != [20, 40, 60, 80]:
        raise HTTPException(400, "Severity thresholds must remain [20, 40, 60, 80].")
    if body.points != [0, 1, 3, 5, 10]:
        raise HTTPException(400, "Point weights must remain [0, 1, 3, 5, 10].")
    if body.durations_minutes != [60, 1440, 10080]:
        raise HTTPException(400, "Mute/suspension durations must remain [60, 1440, 10080].")
    if body.escalation_ranks != [1, 2, 3, 4]:
        raise HTTPException(400, "Escalation ranks must remain [1, 2, 3, 4].")
    if not body.categories or len(body.categories) > 40:
        raise HTTPException(400, "Invalid categories.")
    if any(not item or len(item) > 80 for item in body.categories):
        raise HTTPException(400, "Invalid category label.")
    return body.model_dump()


def _apply_points(db: Session, case: ModerationCase, config: dict) -> int:
    tier = severity_tier(case.severity, config)
    points = config["points"][TIERS.index(tier)]
    if points <= 0:
        return active_points(db, case.subject_id)
    existing = db.query(ModerationStrike).filter_by(case_id=case.id).one_or_none()
    if existing is None:
        db.add(ModerationStrike(
            case_id=case.id, subject_id=case.subject_id, points=points,
            expires_at=utcnow() + timedelta(days=config["point_expiry_days"]),
        ))
        db.flush()
    total = active_points(db, case.subject_id)
    durations = config["durations_minutes"]
    if total >= 10:
        db.add(ModerationRestriction(
            case_id=case.id, subject_id=case.subject_id, kind="review_hold",
            reason="Immediate restriction pending mandatory admin review for permanent ban.",
        ))
    elif total >= 8:
        db.add(ModerationRestriction(
            case_id=case.id, subject_id=case.subject_id, kind="suspend",
            reason="Automatic 7-day suspension from Community chats.",
            ends_at=utcnow() + timedelta(minutes=durations[2]),
        ))
    elif total >= 5:
        db.add(ModerationRestriction(
            case_id=case.id, subject_id=case.subject_id, channel_id=case.channel_id, kind="mute",
            reason="Automatic 24-hour Community mute.",
            ends_at=utcnow() + timedelta(minutes=durations[1]),
        ))
    elif total >= 3:
        db.add(ModerationRestriction(
            case_id=case.id, subject_id=case.subject_id, channel_id=case.channel_id, kind="mute",
            reason="Automatic 1-hour Community mute.",
            ends_at=utcnow() + timedelta(minutes=durations[0]),
        ))
    return total


@router.get("/cases")
def list_cases(
    q: str | None = None, status: str | None = None, tier: str | None = None, source: str | None = None,
    page: int = Query(1, ge=1), page_size: int = Query(25, ge=1, le=100),
    db: Session = Depends(get_db), admin: User = Depends(get_admin_user),
):
    rank = reviewer_rank(db, admin)
    if rank < 1:
        raise HTTPException(403, "Community moderation access required.")
    config = policy(db)
    query = db.query(ModerationCase).filter(ModerationCase.subject_id != admin.id, ModerationCase.required_rank <= rank)
    if status:
        query = query.filter(ModerationCase.status == status)
    if source:
        query = query.filter(ModerationCase.source == source)
    if tier:
        bounds = config["thresholds"]
        index = TIERS.index(tier) if tier in TIERS else -1
        if index < 0:
            raise HTTPException(400, "Invalid tier.")
        low = 0 if index == 0 else bounds[index - 1]
        high = 101 if index == 4 else bounds[index]
        query = query.filter(ModerationCase.severity >= low, ModerationCase.severity < high)
    if q:
        term = f"%{q.strip().lower()}%"
        query = query.outerjoin(User, User.id == ModerationCase.subject_id).filter(
            or_(func.lower(User.email).like(term), func.lower(ModerationCase.category).like(term),
                func.lower(ModerationCase.status).like(term))
        )
    total = query.count()
    rows = query.order_by(ModerationCase.created_at.desc()).offset((page - 1) * page_size).limit(page_size).all()
    return {
        "items": [_serialize_case(db, row, config) for row in rows],
        "total": total, "page": page, "page_size": page_size, "stats": _stats(db),
        "can_manage_settings": configured_rank(admin.id) >= 2,
    }


@router.get("/cases/{case_id}")
def case_detail(case_id: UUID, db: Session = Depends(get_db), admin: User = Depends(get_admin_user)):
    case = db.get(ModerationCase, case_id)
    if case is None or not can_review(db, admin, case):
        raise HTTPException(404, "Case not found.")
    config = policy(db)
    payload = _serialize_case(db, case, config)
    evidence = decrypt_evidence(case.evidence) or {}
    history = (
        db.query(ModerationCase)
        .filter(ModerationCase.subject_id == case.subject_id, ModerationCase.id != case.id)
        .order_by(ModerationCase.created_at.desc()).limit(20).all()
    )
    appeals = db.query(ModerationAppeal).filter_by(case_id=case.id).order_by(ModerationAppeal.created_at.desc()).all()
    actions = [
        "confirm_violation", "approve_message", "false_positive", "warning", "delete_message",
        "mute", "remove_from_group", "block_channel", "block_all", "suspend_privileges", "unblock",
    ]
    if any(item.status == "submitted" for item in appeals):
        actions.extend(["approve_appeal", "deny_appeal"])
    payload.update({
        "body": evidence.get("body"), "context": evidence.get("context") or [],
        "history": [_serialize_case(db, row, config) for row in history],
        "resolution": case.resolution,
        "appeals": [{"id": str(item.id), "status": item.status, "created_at": item.created_at.isoformat(),
                     "resolution": item.resolution} for item in appeals],
        "actions": actions,
        "report_count": db.query(func.count(ModerationReport.id)).filter_by(case_id=case.id).scalar() or 0,
    })
    return payload


@router.post("/cases/{case_id}/decision")
def decide(case_id: UUID, body: DecisionBody, db: Session = Depends(get_db), admin: User = Depends(get_admin_user)):
    case = db.get(ModerationCase, case_id)
    if case is None or not can_review(db, admin, case):
        raise HTTPException(404, "Case not found.")
    write_lock(db, case.subject_id)
    case = db.query(ModerationCase).filter_by(id=case_id).with_for_update().populate_existing().one()
    if not can_review(db, admin, case):
        raise HTTPException(403, "Insufficient moderation privileges.")
    config = policy(db)
    action = body.action
    if action == "approve_message":
        case.status = "approved"
        case.resolution = body.reason
    elif action == "false_positive":
        case.status = "false_positive"
        case.resolution = body.reason
    elif action == "warning":
        case.status = "action_taken"
        case.resolution = body.reason
        # Human-confirmed warnings award the configured mild points once per case.
        case.severity = max(case.severity, config["thresholds"][0])
        _apply_points(db, case, config)
    elif action == "confirm_violation":
        case.status = "action_taken"
        case.resolution = body.reason
        _apply_points(db, case, config)
    elif action == "delete_message":
        if case.message_id:
            message = db.get(StudentChatMessage, case.message_id)
            if message is not None:
                channel_id = message.channel_id
                db.delete(message)
                db.flush()
                publish_room_change(channel_id)
        case.status = "action_taken"
        case.resolution = body.reason
        _apply_points(db, case, config)
    elif action == "mute":
        minutes = body.duration_minutes or config["durations_minutes"][0]
        db.add(ModerationRestriction(
            case_id=case.id, subject_id=case.subject_id, channel_id=case.channel_id, kind="mute",
            reason=body.reason, ends_at=utcnow() + timedelta(minutes=minutes),
        ))
        case.status = "action_taken"
        case.resolution = body.reason
        _apply_points(db, case, config)
    elif action == "remove_from_group":
        membership = get_membership(db, case.channel_id, case.subject_id)
        if membership is not None:
            membership.status = "removed"
            membership.role = ROLE_MEMBER
        case.status = "action_taken"
        case.resolution = body.reason
    elif action == "block_channel":
        db.add(ModerationRestriction(
            case_id=case.id, subject_id=case.subject_id, channel_id=case.channel_id, kind="block",
            reason=body.reason,
        ))
        case.status = "action_taken"
        case.resolution = body.reason
        _apply_points(db, case, config)
    elif action == "block_all":
        db.add(ModerationRestriction(
            case_id=case.id, subject_id=case.subject_id, kind="block", reason=body.reason,
        ))
        case.status = "action_taken"
        case.resolution = body.reason
        _apply_points(db, case, config)
    elif action == "suspend_privileges":
        db.add(ModerationRestriction(
            case_id=case.id, subject_id=case.subject_id, kind="privileges", reason=body.reason,
            ends_at=utcnow() + timedelta(minutes=body.duration_minutes or config["durations_minutes"][2]),
        ))
        case.status = "action_taken"
        case.resolution = body.reason
    elif action == "unblock":
        active = db.query(ModerationRestriction).filter(
            ModerationRestriction.subject_id == case.subject_id,
            ModerationRestriction.revoked_at.is_(None),
        ).all()
        for row in active:
            row.revoked_at = utcnow()
        case.status = "resolved"
        case.resolution = body.reason
    elif action in {"approve_appeal", "deny_appeal"}:
        if body.appeal_id is None:
            raise HTTPException(400, "appeal_id is required.")
        appeal = db.get(ModerationAppeal, body.appeal_id)
        if appeal is None or appeal.case_id != case.id or appeal.status != "submitted":
            raise HTTPException(404, "Appeal not found.")
        # Independent review: original actor metadata is audited; appellant cannot self-resolve.
        appeal.status = "approved" if action == "approve_appeal" else "denied"
        appeal.resolution = body.reason
        if action == "approve_appeal":
            strike = db.query(ModerationStrike).filter_by(case_id=case.id).one_or_none()
            if strike and strike.revoked_at is None:
                strike.revoked_at = utcnow()
            for row in db.query(ModerationRestriction).filter_by(case_id=case.id, revoked_at=None):
                row.revoked_at = utcnow()
            case.status = "resolved"
        else:
            case.status = "action_taken"
        case.resolution = body.reason
    else:
        raise HTTPException(400, "Unsupported moderation action.")
    audit(db, f"decision_{action}", admin.id, case.id, {"reason": body.reason})
    db.commit()
    notify_moderation(case.subject_id, admin.id)
    return _serialize_case(db, case, config)


@router.get("/settings")
def get_settings(db: Session = Depends(get_db), admin: User = Depends(get_admin_user)):
    if reviewer_rank(db, admin) < 1:
        raise HTTPException(403, "Community moderation access required.")
    return {"settings": policy(db), "can_manage_settings": configured_rank(admin.id) >= 2}


@router.put("/settings")
def put_settings(body: SettingsBody, db: Session = Depends(get_db), admin: User = Depends(get_admin_user)):
    if configured_rank(admin.id) < 2:
        raise HTTPException(403, "Only Super Admins can change moderation settings.")
    config = _validate_settings(body)
    row = db.get(ModerationPolicy, 1)
    before = deepcopy(policy(db))
    if row is None:
        db.add(ModerationPolicy(id=1, config=config))
    else:
        row.config = config
    audit(db, "settings_updated", admin.id, metadata={"before": before, "after": config})
    db.commit()
    notify_moderation(admin.id)
    return {"settings": config}
