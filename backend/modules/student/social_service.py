"""Student cross-surface blocks and two-way friend requests."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import or_
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from src.database.models import StudentProfile, User
from modules.student.models import StudentFriendship, StudentUserBlock
from modules.student.schemas import serialize_public_profile


def _as_uuid(value) -> UUID:
    if isinstance(value, UUID):
        return value
    return UUID(str(value))


def _parse_uid(raw: str, detail: str = "User not found") -> UUID:
    try:
        return UUID(str(raw))
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=detail) from exc


def _canonical_pair(a: UUID, b: UUID) -> tuple[UUID, UUID]:
    return (a, b) if a.int <= b.int else (b, a)


def _student_or_404(db: Session, user_id: UUID) -> tuple[User, StudentProfile]:
    row = (
        db.query(User, StudentProfile)
        .join(StudentProfile, StudentProfile.user_id == User.id)
        .filter(
            User.id == user_id,
            User.user_type == "student",
            User.is_active.is_(True),
        )
        .one_or_none()
    )
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Student not found")
    return row


def blocked_ids_for(db: Session, user_id: UUID, *, include_reverse: bool = False) -> set[UUID]:
    """Return user IDs blocked by `user_id` (and optionally users who blocked `user_id`)."""
    uid = _as_uuid(user_id)
    out: set[UUID] = set()
    try:
        rows = db.query(StudentUserBlock).filter(
            or_(
                StudentUserBlock.blocker_id == uid,
                StudentUserBlock.blocked_id == uid,
            )
            if include_reverse
            else StudentUserBlock.blocker_id == uid
        ).all()
        for r in rows:
            out.add(_as_uuid(r.blocked_id) if _as_uuid(r.blocker_id) == uid else _as_uuid(r.blocker_id))
    except Exception:
        pass
    # Also include legacy ModerationPreference(kind="block_user") if table exists.
    try:
        from modules.student.community_moderation_models import ModerationPreference

        pref_rows = db.query(ModerationPreference).filter(
            ModerationPreference.kind == "block_user",
            or_(
                ModerationPreference.owner_id == uid,
                ModerationPreference.target_id == uid,
            )
            if include_reverse
            else ModerationPreference.owner_id == uid,
        ).all()
        for p in pref_rows:
            out.add(_as_uuid(p.target_id) if _as_uuid(p.owner_id) == uid else _as_uuid(p.owner_id))
    except Exception:
        pass
    out.discard(uid)
    return out


def is_blocked_between(db: Session, a: UUID, b: UUID) -> bool:
    ua, ub = _as_uuid(a), _as_uuid(b)
    return ub in blocked_ids_for(db, ua, include_reverse=True)


def list_blocked_users(db: Session, viewer: User) -> dict:
    uid = _as_uuid(viewer.id)
    rows = (
        db.query(StudentUserBlock)
        .filter(StudentUserBlock.blocker_id == uid)
        .order_by(StudentUserBlock.created_at.desc())
        .all()
    )
    target_ids = [_as_uuid(r.blocked_id) for r in rows]
    profiles = (
        {
            _as_uuid(p.user_id): p
            for p in db.query(StudentProfile).filter(StudentProfile.user_id.in_(target_ids)).all()
        }
        if target_ids
        else {}
    )
    from modules.student.service import _avatar_paths

    items = []
    for r in rows:
        tid = _as_uuid(r.blocked_id)
        prof = profiles.get(tid)
        if prof is None:
            continue
        avatar_bin, _ = _avatar_paths(tid)
        items.append(
            {
                "user_id": str(tid),
                "full_name": prof.full_name,
                "institution": prof.institution,
                "course_year": prof.course_year,
                "has_avatar": avatar_bin.exists(),
                "scope": r.scope,
                "blocked_at": r.created_at.isoformat() if r.created_at else None,
            }
        )
    return {"blocked": items}


def block_user(db: Session, viewer: User, target_user_id: str) -> dict:
    uid = _as_uuid(viewer.id)
    tid = _parse_uid(target_user_id)
    if tid == uid:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="You cannot block yourself.")
    _target_user, profile = _student_or_404(db, tid)

    existing = (
        db.query(StudentUserBlock)
        .filter(StudentUserBlock.blocker_id == uid, StudentUserBlock.blocked_id == tid)
        .one_or_none()
    )
    if existing is None:
        existing = StudentUserBlock(blocker_id=uid, blocked_id=tid, scope="all")
        db.add(existing)

    # Cancel any pending or accepted friendship between the pair.
    low, high = _canonical_pair(uid, tid)
    friendship = (
        db.query(StudentFriendship)
        .filter(StudentFriendship.pair_low_id == low, StudentFriendship.pair_high_id == high)
        .one_or_none()
    )
    if friendship is not None and friendship.status in ("pending", "accepted"):
        friendship.status = "cancelled"
        friendship.updated_at = datetime.utcnow()

    # Sync with community moderation preference if available.
    try:
        from modules.student.community_moderation_models import ModerationPreference

        pref = (
            db.query(ModerationPreference)
            .filter_by(owner_id=uid, kind="block_user", target_id=tid)
            .one_or_none()
        )
        if pref is None:
            db.add(ModerationPreference(owner_id=uid, kind="block_user", target_id=tid))
    except Exception:
        pass

    db.commit()
    db.refresh(existing)
    return {
        "blocked": True,
        "user_id": str(tid),
        "full_name": profile.full_name,
        "scope": existing.scope,
    }


def unblock_user(db: Session, viewer: User, target_user_id: str) -> dict:
    uid = _as_uuid(viewer.id)
    tid = _parse_uid(target_user_id)
    row = (
        db.query(StudentUserBlock)
        .filter(StudentUserBlock.blocker_id == uid, StudentUserBlock.blocked_id == tid)
        .one_or_none()
    )
    if row is not None:
        db.delete(row)

    try:
        from modules.student.community_moderation_models import ModerationPreference

        pref = (
            db.query(ModerationPreference)
            .filter_by(owner_id=uid, kind="block_user", target_id=tid)
            .one_or_none()
        )
        if pref is not None:
            db.delete(pref)
    except Exception:
        pass

    db.commit()
    return {"blocked": False, "user_id": str(tid)}


def friendship_state_between(db: Session, viewer_id: UUID, other_id: UUID) -> tuple[str, str | None]:
    """Return ('none'|'pending_sent'|'pending_received'|'accepted', request_id)."""
    va, ob = _as_uuid(viewer_id), _as_uuid(other_id)
    if va == ob:
        return "none", None
    low, high = _canonical_pair(va, ob)
    row = (
        db.query(StudentFriendship)
        .filter(StudentFriendship.pair_low_id == low, StudentFriendship.pair_high_id == high)
        .one_or_none()
    )
    if row is None or row.status in ("declined", "cancelled"):
        return "none", None
    if row.status == "accepted":
        return "accepted", str(row.id)
    if _as_uuid(row.requester_id) == va:
        return "pending_sent", str(row.id)
    return "pending_received", str(row.id)


def send_friend_request(db: Session, viewer: User, target_user_id: str) -> dict:
    uid = _as_uuid(viewer.id)
    tid = _parse_uid(target_user_id)
    if tid == uid:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="You cannot add yourself.")
    _target_user, profile = _student_or_404(db, tid)
    if is_blocked_between(db, uid, tid):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Cannot send a friend request to a blocked user.",
        )

    low, high = _canonical_pair(uid, tid)
    row = (
        db.query(StudentFriendship)
        .filter(StudentFriendship.pair_low_id == low, StudentFriendship.pair_high_id == high)
        .one_or_none()
    )
    now = datetime.utcnow()
    if row is not None:
        if row.status == "accepted":
            return {"id": str(row.id), "status": "accepted", "user_id": str(tid)}
        if row.status == "pending":
            # If the other student already sent a pending request, accept it automatically.
            if _as_uuid(row.requester_id) == tid:
                row.status = "accepted"
                row.updated_at = now
                db.commit()
                return {"id": str(row.id), "status": "accepted", "user_id": str(tid)}
            return {"id": str(row.id), "status": "pending", "user_id": str(tid)}
        row.requester_id = uid
        row.addressee_id = tid
        row.status = "pending"
        row.updated_at = now
    else:
        row = StudentFriendship(
            pair_low_id=low,
            pair_high_id=high,
            requester_id=uid,
            addressee_id=tid,
            status="pending",
            created_at=now,
            updated_at=now,
        )
        db.add(row)
    try:
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Friend request already exists.") from exc
    db.refresh(row)
    return {
        "id": str(row.id),
        "status": row.status,
        "user_id": str(tid),
        "full_name": profile.full_name,
    }


def respond_friend_request(db: Session, viewer: User, request_id: str, action: str) -> dict:
    uid = _as_uuid(viewer.id)
    rid = _parse_uid(request_id, detail="Friend request not found")
    row = db.query(StudentFriendship).filter(StudentFriendship.id == rid).one_or_none()
    if row is None or row.status != "pending":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Friend request not found")

    if action in ("accept", "decline"):
        if _as_uuid(row.addressee_id) != uid:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized for this request.")
        if action == "accept" and is_blocked_between(db, uid, _as_uuid(row.requester_id)):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Cannot accept a blocked user.")
        row.status = "accepted" if action == "accept" else "declined"
    elif action == "cancel":
        if _as_uuid(row.requester_id) != uid:
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Not authorized for this request.")
        row.status = "cancelled"
    else:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid action.")

    row.updated_at = datetime.utcnow()
    db.commit()
    return {"id": str(row.id), "status": row.status}


def unfriend_user(db: Session, viewer: User, target_user_id: str) -> dict:
    uid = _as_uuid(viewer.id)
    tid = _parse_uid(target_user_id)
    low, high = _canonical_pair(uid, tid)
    row = (
        db.query(StudentFriendship)
        .filter(StudentFriendship.pair_low_id == low, StudentFriendship.pair_high_id == high)
        .one_or_none()
    )
    if row is not None and row.status == "accepted":
        row.status = "cancelled"
        row.updated_at = datetime.utcnow()
        db.commit()
    return {"removed": True, "user_id": str(tid)}


def list_friends(db: Session, viewer: User) -> dict:
    uid = _as_uuid(viewer.id)
    blocked = blocked_ids_for(db, uid, include_reverse=True)
    rows = (
        db.query(StudentFriendship)
        .filter(
            StudentFriendship.status == "accepted",
            or_(StudentFriendship.pair_low_id == uid, StudentFriendship.pair_high_id == uid),
        )
        .order_by(StudentFriendship.updated_at.desc())
        .all()
    )
    friend_ids = []
    for r in rows:
        other = _as_uuid(r.pair_high_id) if _as_uuid(r.pair_low_id) == uid else _as_uuid(r.pair_low_id)
        if other not in blocked:
            friend_ids.append(other)
    if not friend_ids:
        return {"friends": []}
    profiles = (
        db.query(StudentProfile)
        .join(User, User.id == StudentProfile.user_id)
        .filter(
            StudentProfile.user_id.in_(friend_ids),
            User.user_type == "student",
            User.is_active.is_(True),
        )
        .all()
    )
    by_id = {_as_uuid(p.user_id): serialize_public_profile(p) for p in profiles}
    return {"friends": [by_id[fid] for fid in friend_ids if fid in by_id]}


def list_friend_requests(db: Session, viewer: User) -> dict:
    uid = _as_uuid(viewer.id)
    blocked = blocked_ids_for(db, uid, include_reverse=True)
    rows = (
        db.query(StudentFriendship)
        .filter(
            StudentFriendship.status == "pending",
            or_(StudentFriendship.requester_id == uid, StudentFriendship.addressee_id == uid),
        )
        .order_by(StudentFriendship.created_at.desc())
        .all()
    )
    other_ids = []
    for r in rows:
        other = _as_uuid(r.addressee_id) if _as_uuid(r.requester_id) == uid else _as_uuid(r.requester_id)
        if other not in blocked:
            other_ids.append(other)
    profiles = (
        {
            _as_uuid(p.user_id): p
            for p in db.query(StudentProfile).filter(StudentProfile.user_id.in_(other_ids)).all()
        }
        if other_ids
        else {}
    )
    incoming = []
    outgoing = []
    for r in rows:
        is_req = _as_uuid(r.requester_id) == uid
        other = _as_uuid(r.addressee_id) if is_req else _as_uuid(r.requester_id)
        if other in blocked or other not in profiles:
            continue
        prof = profiles[other]
        item = {
            "id": str(r.id),
            "user_id": str(other),
            "full_name": prof.full_name,
            "institution": prof.institution,
            "course_year": prof.course_year,
            "created_at": r.created_at.isoformat() if r.created_at else None,
        }
        if is_req:
            outgoing.append(item)
        else:
            incoming.append(item)
    return {"incoming": incoming, "outgoing": outgoing}
