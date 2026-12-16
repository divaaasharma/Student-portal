"""Global student chat. Responses stay on the public academic profile."""

from __future__ import annotations

from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from src.database.models import StudentProfile, User
from modules.student.community_authors import community_authors_for
from modules.student.community_media import (
    LEGACY_ATTACHMENT_KINDS, attachments_by_message, read_room_media, replies_by_message, serialize_room_message,
)
from modules.student.community_rbac import require_channel_member
from modules.student.community_realtime import publish_room_change
from modules.student.media import StudentMediaError, store_student_media
from modules.student.models import StudentChannelMember, StudentChatMessage, StudentChatPin, StudentCommunityChannel
from modules.student.schemas import STUDY_TOPICS, serialize_chat_message, serialize_public_profile

MAX_BODY_CHARS = 4000


def parse_study_topic(raw: str | None, *, required: bool) -> str | None:
    """Accept one of the six study topics. Blank is allowed only when not required."""
    text = "" if raw is None else str(raw).strip()
    if not text:
        if required:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Choose a study topic.",
            )
        return None
    if text not in STUDY_TOPICS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Unknown study topic.",
        )
    return text


def _as_uuid(value) -> UUID:
    if isinstance(value, UUID):
        return value
    return UUID(str(value))


def _author_profile(db: Session, user_id) -> StudentProfile:
    profile = (
        db.query(StudentProfile)
        .filter(StudentProfile.user_id == user_id)
        .one_or_none()
    )
    if profile is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Student profile not found")
    return profile


def _profiles_for(db: Session, user_ids: list) -> dict:
    unique = list({_as_uuid(item) for item in user_ids})
    if not unique:
        return {}
    rows = db.query(StudentProfile).filter(StudentProfile.user_id.in_(unique)).all()
    return {_as_uuid(row.user_id): row for row in rows}


def _saved_ids(db: Session, user_id, message_ids: list) -> set:
    parsed = [_as_uuid(item) for item in message_ids]
    if not parsed:
        return set()
    rows = (
        db.query(StudentChatPin.message_id)
        .filter(
            StudentChatPin.user_id == user_id,
            StudentChatPin.message_id.in_(parsed),
        )
        .all()
    )
    return {_as_uuid(row[0]) for row in rows}


def _message_or_404(db: Session, message_id: str) -> StudentChatMessage:
    try:
        parsed = UUID(str(message_id))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found") from exc
    message = db.query(StudentChatMessage).filter(StudentChatMessage.id == parsed).one_or_none()
    if message is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found")
    return message


def public_classmate(db: Session, user_id: str, viewer=None) -> dict:
    try:
        parsed = UUID(str(user_id))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Student not found") from exc
    row = (
        db.query(StudentProfile)
        .join(User, User.id == StudentProfile.user_id)
        .filter(
            StudentProfile.user_id == parsed,
            User.user_type == "student",
            User.is_active.is_(True),
        )
        .one_or_none()
    )
    if row is not None:
        from types import SimpleNamespace
        from modules.student.service import _load_privacy

        privacy = _load_privacy(parsed)
        masked = SimpleNamespace(
            user_id=row.user_id,
            full_name=row.full_name,
            institution=row.institution if privacy.get("show_institution", True) else "Private institution",
            course_year=row.course_year if privacy.get("show_course_year", True) else "Student",
            interests=list(row.interests or []) if privacy.get("show_interests", True) else [],
        )
        payload = serialize_public_profile(masked)
        if viewer is not None:
            from modules.student.social_service import friendship_state_between, is_blocked_between

            blocked = is_blocked_between(db, viewer.id, parsed)
            f_status, f_req_id = friendship_state_between(db, viewer.id, parsed)
            payload.update(
                {
                    "is_faculty": False,
                    "is_blocked": blocked,
                    "can_message": (not blocked) and bool(privacy.get("allow_direct_messages", True)),
                    "friendship_status": f_status,
                    "friendship_request_id": f_req_id,
                }
            )
        return payload

    # View-only Faculty card for verified/active doctors in Communities.
    from src.database.models import Doctor
    from modules.student.community_authors import format_doctor_institution

    doc = (
        db.query(Doctor)
        .join(User, User.id == Doctor.user_id)
        .filter(
            Doctor.user_id == parsed,
            User.user_type == "doctor",
            User.is_active.is_(True),
        )
        .one_or_none()
    )
    if doc is not None:
        from types import SimpleNamespace

        interests = []
        if doc.sub_specialty:
            interests = [str(doc.sub_specialty)]
        elif doc.specialty:
            interests = [str(doc.specialty)]
        payload = serialize_public_profile(
            SimpleNamespace(
                user_id=doc.user_id,
                full_name=f"Dr. {doc.first_name} {doc.last_name}".strip(),
                institution=format_doctor_institution(doc),
                course_year="Faculty",
                interests=interests[:10],
            )
        )
        if viewer is not None:
            payload.update(
                {
                    "is_faculty": True,
                    "is_blocked": False,
                    "can_message": False,
                    "friendship_status": "none",
                    "friendship_request_id": None,
                }
            )
        return payload

    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Student not found")


def _platform_channel_id(db: Session, viewer: User, *, topic: str | None = None) -> UUID:
    """Map lounge vs specialty topic to the community channel row."""
    from modules.student.community_service import _channel_by_id, channel_id_for_community_feed, ensure_member

    channel_id = channel_id_for_community_feed(db, topic)
    ensure_member(db, _channel_by_id(db, channel_id), viewer)
    return channel_id


def list_chat_messages(db: Session, viewer: User, topic: str | None = None, limit: int = 100) -> dict:
    selected = parse_study_topic(topic, required=False)
    capped = min(max(limit, 1), 100)
    channel_id = _platform_channel_id(db, viewer, topic=selected)
    query = db.query(StudentChatMessage).filter(StudentChatMessage.channel_id == channel_id)
    rows = (
        query.order_by(StudentChatMessage.created_at.desc(), StudentChatMessage.id.desc())
        .limit(capped)
        .all()
    )
    profiles = _profiles_for(db, [row.author_user_id for row in rows])
    saved = _saved_ids(db, viewer.id, [row.id for row in rows])
    messages = []
    for row in reversed(rows):
        profile = profiles.get(_as_uuid(row.author_user_id))
        if profile is None:
            continue
        messages.append(
            serialize_chat_message(row, profile, saved=_as_uuid(row.id) in saved)
        )
    return {"messages": messages}


def visible_saved_messages(db: Session, viewer: User):
    return (
        db.query(StudentChatMessage, StudentCommunityChannel.slug)
        .join(StudentChatPin, StudentChatPin.message_id == StudentChatMessage.id)
        .join(StudentCommunityChannel, StudentCommunityChannel.id == StudentChatMessage.channel_id)
        .join(StudentChannelMember, StudentChannelMember.channel_id == StudentCommunityChannel.id)
        .filter(
            StudentChatPin.user_id == viewer.id,
            StudentChannelMember.user_id == viewer.id,
            StudentChannelMember.status == "active",
            StudentCommunityChannel.is_archived.is_(False),
        )
    )


def list_saved_messages(db: Session, viewer: User, limit: int = 100) -> dict:
    capped = min(max(limit, 1), 100)
    rows = visible_saved_messages(db, viewer).order_by(
        StudentChatPin.created_at.desc(), StudentChatPin.id.desc(),
    ).limit(capped).all()
    cards = community_authors_for(db, [row.author_user_id for row, _ in rows])
    attachments = attachments_by_message(db, [row for row, _ in rows])
    replies = replies_by_message(db, [row for row, _ in rows])
    return {"messages": [
        serialize_room_message(
            row, cards[row.author_user_id], attachments.get(row.id, []),
            saved=True, channel_slug=slug, reply_to=replies.get(row.id),
        )
        for row, slug in rows
        if row.author_user_id in cards
    ]}


def create_chat_message(
    db: Session,
    author: User,
    body: str | None,
    file_bytes: bytes | None,
    filename: str | None,
    content_type: str | None,
    topic: str | None = None,
    *,
    topic_required: bool = True,
    channel_id=None,
    allow_faculty_author: bool = False,
) -> dict:
    chosen = parse_study_topic(topic, required=topic_required)
    text = (body or "").strip()
    if len(text) > MAX_BODY_CHARS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Message must be {MAX_BODY_CHARS} characters or fewer.",
        )
    has_file = bool(file_bytes)
    if not text and not has_file:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Write a message or attach a file.",
        )

    if allow_faculty_author:
        from types import SimpleNamespace

        from modules.student.community_authors import serialize_community_author

        author_card = serialize_community_author(db, author.id)
        if author_card is None:
            raise HTTPException(
                status_code=status.HTTP_403_FORBIDDEN,
                detail="Community author profile not available.",
            )
        profile = SimpleNamespace(
            user_id=author_card["id"],
            full_name=author_card["full_name"],
            institution=author_card["institution"],
            course_year=author_card["course_year"],
            interests=author_card["interests"],
        )
    else:
        profile = _author_profile(db, author.id)
    resolved_channel_id = channel_id if channel_id is not None else _platform_channel_id(db, author, topic=chosen)
    stored = None
    if has_file:
        try:
            stored = store_student_media(
                file_bytes or b"",
                filename=filename or "",
                content_type=content_type,
                author_id=str(author.id),
            )
        except StudentMediaError as exc:
            raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    message = StudentChatMessage(
        author_user_id=author.id,
        body=text or None,
        topic=chosen,
        channel_id=resolved_channel_id,
        attachment_kind=stored.kind if stored else "none",
        original_filename=stored.filename if stored else None,
        content_type=stored.content_type if stored else None,
        byte_size=stored.byte_size if stored else None,
        storage_backend=stored.storage_backend if stored else None,
        storage_key=stored.storage_key if stored else None,
    )
    db.add(message)
    db.commit()
    if resolved_channel_id is not None:
        publish_room_change(resolved_channel_id)
    db.refresh(message)
    channel_slug = None
    resolved_channel_id = getattr(message, "channel_id", None) or resolved_channel_id
    if resolved_channel_id:
        row = (
            db.query(StudentCommunityChannel.slug)
            .filter(StudentCommunityChannel.id == resolved_channel_id)
            .first()
        )
        channel_slug = row[0] if row else None
    return serialize_chat_message(
        message,
        profile,
        saved=False,
        channel_id=str(resolved_channel_id) if resolved_channel_id else None,
        channel_slug=channel_slug,
    )


def _require_message_room(db: Session, viewer: User, message: StudentChatMessage) -> StudentCommunityChannel:
    from modules.student.community_service import _channel_by_id

    if message.channel_id is None:
        raise HTTPException(404, "Message not found.")
    channel = _channel_by_id(db, message.channel_id)
    require_channel_member(db, channel, viewer)
    return channel


def _set_pin(db: Session, viewer: User, message_id: str, *, saved: bool) -> dict:
    message = _message_or_404(db, message_id)
    channel = _require_message_room(db, viewer, message)
    card = community_authors_for(db, [message.author_user_id]).get(message.author_user_id)
    if card is None:
        raise HTTPException(404, "Message author not found.")
    existing = (
        db.query(StudentChatPin)
        .filter(
            StudentChatPin.user_id == viewer.id,
            StudentChatPin.message_id == message.id,
        )
        .one_or_none()
    )
    if saved and existing is None:
        db.add(StudentChatPin(user_id=viewer.id, message_id=message.id))
        try:
            db.commit()
        except IntegrityError:
            db.rollback()
    elif not saved and existing is not None:
        db.delete(existing)
        db.commit()
    return serialize_room_message(
        message, card, attachments_by_message(db, [message]).get(message.id, []),
        saved=saved, channel_slug=channel.slug,
        reply_to=replies_by_message(db, [message]).get(message.id),
    )


def pin_chat_message(db: Session, viewer: User, message_id: str) -> dict:
    return _set_pin(db, viewer, message_id, saved=True)


def unpin_chat_message(db: Session, viewer: User, message_id: str) -> dict:
    return _set_pin(db, viewer, message_id, saved=False)


def open_attachment(db: Session, viewer: User, message_id: str) -> tuple[bytes, str, str]:
    message = _message_or_404(db, message_id)
    _require_message_room(db, viewer, message)
    if message.attachment_kind not in LEGACY_ATTACHMENT_KINDS or not message.storage_key:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Attachment not found")
    filename = message.original_filename or "attachment"
    return read_room_media(message), message.content_type or "application/octet-stream", filename
