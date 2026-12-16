"""Shared Community policy, pre-publication gate, and private controls."""

from __future__ import annotations

import hashlib
import json
import logging
import os
from copy import deepcopy
from datetime import datetime, timedelta, timezone
from uuid import UUID

from cryptography.fernet import Fernet, InvalidToken, MultiFernet
from fastapi import HTTPException
from redis.exceptions import RedisError
from sqlalchemy import func, or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from src.database.models import User
from modules.student.community_moderation_models import (
    ModerationAudit, ModerationCase, ModerationPolicy, ModerationPreference,
    ModerationRestriction, ModerationStrike,
)
from modules.student.models import StudentChannelMember, StudentChatMessage, StudentCommunityChannel
from src.services import platform_cache
from modules.student.community_moderation_ai import ModerationUnavailable, classify_content

log = logging.getLogger(__name__)
TIERS = ("safe", "mild", "moderate", "severe", "critical")
DEFAULT_POLICY = {
    "thresholds": [20, 40, 60, 80],
    "points": [0, 1, 3, 5, 10],
    "point_expiry_days": 30,
    "durations_minutes": [60, 1440, 10080],
    "critical_hold_minutes": 0,
    "evidence_retention_days": 30,
    "categories": [
        "abusive_language", "bullying_harassment", "hate_discrimination", "sexual_harassment",
        "threatening_behavior", "blackmail", "spam_scams", "inappropriate_media",
        "patient_privacy", "personal_privacy", "other",
    ],
    "escalation_ranks": [1, 2, 3, 4],
    "notifications": True,
}
# The UI keys are stable regardless of how administrators configure classifier labels.
REPORT_REASONS = frozenset(DEFAULT_POLICY["categories"]) - {"blackmail", "personal_privacy"} | {"uncomfortable"}
REVIEW_ROLES = {
    "COMMUNITY_MODERATION_SUPER_ADMINS": 2,
    "COMMUNITY_MODERATION_INDEPENDENT_REVIEWERS": 3,
    "COMMUNITY_MODERATION_REVIEW_COMMITTEE": 4,
}


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def policy(db: Session) -> dict:
    row = db.get(ModerationPolicy, 1)
    return {**deepcopy(DEFAULT_POLICY), **(deepcopy(row.config) if row else {})}


def severity_tier(score: int, config: dict) -> str:
    return TIERS[sum(score >= bound for bound in config["thresholds"])]


def audit(db: Session, action: str, actor_id=None, case_id=None, metadata=None) -> None:
    db.add(ModerationAudit(action=action, actor_id=actor_id, case_id=case_id, metadata_json=metadata or {}))


def _cipher() -> MultiFernet:
    # First key encrypts new evidence. Old keys can be kept for rotation.
    try:
        raw = os.getenv("COMMUNITY_MODERATION_EVIDENCE_KEY", "")
        return MultiFernet([Fernet(value.strip().encode("ascii")) for value in raw.split(",") if value.strip()])
    except (ValueError, TypeError, UnicodeError):
        raise HTTPException(503, "Community moderation evidence storage is unavailable.") from None


def seal_evidence(payload: dict) -> bytes:
    return _cipher().encrypt(json.dumps(payload, ensure_ascii=False, separators=(",", ":")).encode())


def decrypt_evidence(ciphertext: bytes | None) -> dict | None:
    if not ciphertext:
        return None
    try:
        return json.loads(_cipher().decrypt(ciphertext))
    except (InvalidToken, ValueError):
        raise HTTPException(503, "Community moderation evidence is unavailable.") from None


def moderation_topic(user_id: UUID | str) -> str:
    return platform_cache.cache_key("student-community", "moderation", user_id)


def notify_moderation(*user_ids: UUID, admin: bool = True) -> None:
    """Best-effort invalidations only; persist authoritative decisions first."""
    try:
        client = platform_cache.redis_client()
        if client is not None:
            for user_id in set(user_ids):
                client.publish(moderation_topic(user_id), "changed")
            if admin:
                client.publish(moderation_topic("admin"), "changed")
    except (RedisError, ValueError):
        log.warning("Community moderation invalidation failed")


def active_points(db: Session, subject_id: UUID) -> int:
    return int(db.query(func.coalesce(func.sum(ModerationStrike.points), 0)).filter(
        ModerationStrike.subject_id == subject_id, ModerationStrike.revoked_at.is_(None),
        ModerationStrike.expires_at > utcnow(),
    ).scalar() or 0)


def active_restrictions(db: Session, subject_id: UUID):
    now = utcnow()
    return db.query(ModerationRestriction).filter(
        ModerationRestriction.subject_id == subject_id,
        ModerationRestriction.revoked_at.is_(None), ModerationRestriction.starts_at <= now,
        or_(ModerationRestriction.ends_at.is_(None), ModerationRestriction.ends_at > now),
    )


def enforce_restrictions(db: Session, user_id: UUID, channel_id: UUID | None, *, operation: str) -> None:
    kinds = {
        "read": ("suspend", "block", "review_hold"),
        "send": ("mute", "suspend", "block", "review_hold"),
        "privileges": ("privileges", "suspend", "block", "review_hold"),
    }[operation]
    query = active_restrictions(db, user_id).filter(ModerationRestriction.kind.in_(kinds))
    if channel_id is not None:
        query = query.filter(or_(ModerationRestriction.channel_id.is_(None), ModerationRestriction.channel_id == channel_id))
    else:
        query = query.filter(ModerationRestriction.channel_id.is_(None))
    restriction = query.order_by(ModerationRestriction.ends_at.desc()).first()
    if restriction is not None:
        raise HTTPException(403, detail={
            "code": "community_restricted", "kind": restriction.kind,
            "ends_at": restriction.ends_at.isoformat() if restriction.ends_at else None,
            "message": "Your Community access is restricted. See My Violations for details.",
        })


def configured_rank(user_id: UUID) -> int:
    value = str(user_id)
    # Independent and executive roles are provisioned outside the application.
    if value in {item.strip() for item in os.getenv("COMMUNITY_MODERATION_PLATFORM_OWNERS", "").split(",")}:
        return 4
    return max((rank for name, rank in REVIEW_ROLES.items()
                if value in {item.strip() for item in os.getenv(name, "").split(",")}), default=0)


def reviewer_rank(db: Session, user: User) -> int:
    if not user.is_active or user.user_type != "admin":
        return 0
    try:
        enforce_restrictions(db, user.id, None, operation="privileges")
    except HTTPException:
        return 0
    return configured_rank(user.id) or 1


def required_rank(db: Session, subject_id: UUID, channel_id: UUID) -> int:
    subject = db.get(User, subject_id)
    membership = db.query(StudentChannelMember).filter_by(user_id=subject_id, channel_id=channel_id).one_or_none()
    rank = configured_rank(subject_id)
    if rank >= 4:
        floor = 4
    elif rank >= 2:
        floor = 3
    elif getattr(subject, "user_type", None) == "admin" or (
        membership is not None and membership.status == "active" and membership.role in {"moderator", "owner"}
    ):
        floor = 2
    else:
        floor = 1
    # Configuration may escalate a class further, never lower its independence floor.
    return max(floor, policy(db)["escalation_ranks"][floor - 1])


def can_review(db: Session, user: User, case: ModerationCase) -> bool:
    if user.id == case.subject_id:
        return False
    if configured_rank(user.id) == 4 and str(user.id) in {
        item.strip() for item in os.getenv("COMMUNITY_MODERATION_PLATFORM_OWNERS", "").split(",")
    }:
        return False  # A platform owner is not a member of independent review.
    if reviewer_rank(db, user) < max(case.required_rank, required_rank(db, case.subject_id, case.channel_id)):
        return False
    try:
        enforce_restrictions(db, user.id, case.channel_id, operation="privileges")
    except HTTPException:
        return False
    return True


def incident_hash(*parts) -> str:
    return hashlib.sha256(json.dumps(parts, default=str, ensure_ascii=False, separators=(",", ":")).encode()).hexdigest()


def room_context(db: Session, channel_id: UUID, author_id: UUID, before: datetime | None = None) -> list[dict]:
    query = db.query(StudentChatMessage).filter(
        StudentChatMessage.channel_id == channel_id, StudentChatMessage.body.isnot(None),
    )
    if before is not None:
        query = query.filter(StudentChatMessage.created_at <= before)
    latest = query.order_by(StudentChatMessage.created_at.desc(), StudentChatMessage.id.desc()).limit(12).all()
    aliases = {author_id: "author"}
    return [{
        "speaker": aliases.setdefault(row.author_user_id, f"participant-{len(aliases)}"),
        "text": (row.body or "")[:640],
    } for row in reversed(latest)]


def write_lock(db: Session, user_id: UUID) -> None:
    # The same per-account lock is also taken by decisions that grant restrictions.
    db.query(User.id).filter(User.id == user_id).with_for_update().one()


def _flag_response(db: Session, case: ModerationCase, config: dict) -> HTTPException:
    return HTTPException(422, detail={
        "code": "community_moderation", "case_id": str(case.id), "category": case.category,
        "severity": case.severity, "confidence": case.confidence, "tier": severity_tier(case.severity, config),
        "points": active_points(db, case.subject_id), "explanation": case.explanation,
        "rewrite": (decrypt_evidence(case.rewrite) or {}).get("text"),
    })


def moderate_channel_content(
    db: Session, actor_id: UUID, channel_id: UUID, body: str,
    files: list[tuple[str, str, bytes]], *, attempt_id: UUID | None = None,
) -> None:
    """Classify before object storage and insertion. Returns only for safe or approved content."""
    enforce_restrictions(db, actor_id, channel_id, operation="send")
    config = policy(db)
    digest = incident_hash(body, [(name, mime, hashlib.sha256(data).hexdigest()) for name, mime, data in files])
    key = incident_hash("held", channel_id, actor_id, digest)
    existing = db.query(ModerationCase).filter_by(incident_key=key).one_or_none()
    if existing is not None and existing.status == "approved":
        write_lock(db, actor_id)
        enforce_restrictions(db, actor_id, channel_id, operation="send")
        existing = db.query(ModerationCase).filter_by(incident_key=key).with_for_update().populate_existing().one()
        if existing.status == "approved":
            # Consume an exact-content approval in the same transaction as the write.
            existing.status = "resolved"
            audit(db, "approved_message_published", actor_id, existing.id)
            return
    context = room_context(db, channel_id, actor_id)
    try:
        # Classify the new post only. Older room text is reviewer evidence, not a reason
        # to block ordinary Lounge chat after someone else posted a violation.
        result = classify_content(body=body, context=[], files=files, categories=config["categories"])
    except ModerationUnavailable:
        raise HTTPException(503, "Community safety checks are temporarily unavailable. Your message was not published.") from None
    if severity_tier(result.severity, config) == "safe":
        write_lock(db, actor_id)
        enforce_restrictions(db, actor_id, channel_id, operation="send")
        return

    # A rejected forward may already have reserved a write ID. Roll that back before
    # writing the review case; no pending Community or DM publication can commit.
    db.rollback()
    write_lock(db, actor_id)
    existing = db.query(ModerationCase).filter_by(incident_key=key).with_for_update().one_or_none()
    if existing is None:
        existing = ModerationCase(
            channel_id=channel_id, subject_id=actor_id, incident_key=key, content_digest=digest,
            source="AI", status="submitted", category=result.category, severity=result.severity,
            confidence=result.confidence, required_rank=required_rank(db, actor_id, channel_id),
            evidence=seal_evidence({
                "body": body, "context": context, "files": [
                    {"filename": name, "content_type": mime, "byte_size": len(data)} for name, mime, data in files
                ],
            }),
            explanation=result.explanation[:500],
            rewrite=seal_evidence({"text": result.rewrite}) if result.rewrite else None,
        )
        db.add(existing)
        db.flush()
        audit(db, "ai_flagged", case_id=existing.id, metadata={"tier": severity_tier(result.severity, config)})
        if severity_tier(result.severity, config) == "critical" and config["critical_hold_minutes"]:
            db.add(ModerationRestriction(
                subject_id=actor_id, case_id=existing.id, channel_id=channel_id, kind="review_hold",
                reason="Temporary critical-content review hold.",
                ends_at=utcnow() + timedelta(minutes=config["critical_hold_minutes"]),
            ))
        db.commit()
        if config["notifications"]:
            notify_moderation(actor_id)
    elif existing.status == "approved":
        enforce_restrictions(db, actor_id, channel_id, operation="send")
        # A reviewer may have approved while the AI was processing. The caller
        # may already have had work rolled back, so let it retry from the start.
        raise HTTPException(409, "Review was completed. Retry the original send.")
    raise _flag_response(db, existing, config)


def can_see_publication(db: Session, viewer_id: UUID, author_id: UUID, message_id: UUID) -> bool:
    return not db.query(ModerationPreference.owner_id).filter(
        ModerationPreference.owner_id == viewer_id,
        or_(
            (ModerationPreference.kind.in_(("block_user", "mute_user")) & (ModerationPreference.target_id == author_id)),
            ((ModerationPreference.kind == "hide_message") & (ModerationPreference.target_id == message_id)),
        ),
    ).first()


def hidden_targets(db: Session, viewer_id: UUID) -> tuple[set[UUID], set[UUID]]:
    author_ids, message_ids = set(), set()
    for kind, target_id in db.query(ModerationPreference.kind, ModerationPreference.target_id).filter_by(owner_id=viewer_id):
        (message_ids if kind == "hide_message" else author_ids).add(target_id)
    return author_ids, message_ids


def purge_evidence(db: Session) -> int:
    """Retention task: redact old encrypted evidence without deleting decisions or audit."""
    from modules.student.community_moderation_models import ModerationReport

    cutoff = utcnow() - timedelta(days=policy(db)["evidence_retention_days"])
    case_ids = db.query(ModerationCase.id).filter(ModerationCase.created_at < cutoff)
    count = db.query(ModerationCase).filter(
        ModerationCase.id.in_(case_ids.statement),
        or_(ModerationCase.evidence.isnot(None), ModerationCase.rewrite.isnot(None)),
    ).update({ModerationCase.evidence: None, ModerationCase.rewrite: None}, synchronize_session=False)
    db.query(ModerationReport).filter(ModerationReport.created_at < cutoff).update(
        {ModerationReport.description: None}, synchronize_session=False,
    )
    if count:
        audit(db, "evidence_retention_purge", metadata={"cases": count})
    db.commit()
    return count
