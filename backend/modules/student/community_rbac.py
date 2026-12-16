"""Role checks for student community channels."""

from __future__ import annotations

from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from src.database.models import Doctor, User
from modules.student.models import StudentChannelMember, StudentCommunityChannel

ROLE_OWNER = "owner"
ROLE_MODERATOR = "moderator"
ROLE_MEMBER = "member"

ROLE_RANK = {
    ROLE_MEMBER: 1,
    ROLE_MODERATOR: 2,
    ROLE_OWNER: 3,
}


def is_verified_faculty(db: Session, user: User) -> bool:
    if getattr(user, "user_type", None) != "doctor":
        return False
    if not getattr(user, "is_active", False):
        return False
    if (getattr(user, "status", None) or "").upper() != "VERIFIED":
        return False
    doctor = db.query(Doctor).filter(Doctor.user_id == user.id).one_or_none()
    return doctor is not None and bool(getattr(doctor, "license_verified", False))


def can_use_community(db: Session, user: User) -> bool:
    if not getattr(user, "is_active", False):
        return False
    if getattr(user, "user_type", None) == "student":
        return True
    return is_verified_faculty(db, user)


def get_membership(
    db: Session, channel_id: UUID, user_id: UUID
) -> StudentChannelMember | None:
    return (
        db.query(StudentChannelMember)
        .filter(
            StudentChannelMember.channel_id == channel_id,
            StudentChannelMember.user_id == user_id,
        )
        .one_or_none()
    )


def active_role(membership: StudentChannelMember | None) -> str | None:
    if membership is None or membership.status != "active":
        return None
    role = (membership.role or ROLE_MEMBER).lower()
    if role not in ROLE_RANK:
        return ROLE_MEMBER
    return role


def require_channel_member(
    db: Session, channel: StudentCommunityChannel, user: User
) -> StudentChannelMember:
    if getattr(channel, "is_archived", False):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Channel is archived.")
    membership = get_membership(db, channel.id, user.id)
    role = active_role(membership)
    if role is None:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Join this channel first.")
    return membership


def require_min_role(
    db: Session,
    channel: StudentCommunityChannel,
    user: User,
    minimum: str,
) -> StudentChannelMember:
    membership = require_channel_member(db, channel, user)
    have = ROLE_RANK.get(active_role(membership) or ROLE_MEMBER, 0)
    need = ROLE_RANK.get(minimum, 99)
    if have < need:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Insufficient channel permissions.")
    return membership


def can_post(db: Session, channel: StudentCommunityChannel, user: User) -> bool:
    try:
        require_channel_member(db, channel, user)
        return True
    except HTTPException:
        return False