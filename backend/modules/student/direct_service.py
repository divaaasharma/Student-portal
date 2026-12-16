"""1-on-1 student threads. A pair shares one row, and outsiders get 404."""

from __future__ import annotations

import logging
import os
import uuid
from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy import and_, case, func, or_, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, aliased

from src.database.models import StudentProfile, User
from modules.student.direct_media import MAX_FILES, MAX_UPLOAD_BYTES, MAX_VOICE_MS, validate_direct_upload
from modules.student.direct_realtime import PRESENCE_GRACE_SECONDS, publish_change
from modules.student.media import (
    DM_S3_PREFIX,
    StudentMediaError,
    discard_uncommitted_student_media,
    read_student_media,
    store_validated_student_media,
)
from modules.student.models import (
    StudentDirectAttachment,
    StudentDirectMessage,
    StudentDirectPin,
    StudentDirectPresence,
    StudentDirectThread,
)
from modules.student.schemas import (
    serialize_chat_message,
    serialize_direct_thread,
    serialize_directory,
)
from modules.student.service import _avatar_paths, _load_privacy, read_student_avatar

MAX_BODY_CHARS = 4000
NOT_FOUND = "Conversation not found"
log = logging.getLogger(__name__)


@dataclass(frozen=True)
class DirectUpload:
    data: bytes
    filename: str
    content_type: str | None


def _iso(value: datetime | None) -> str | None:
    return value.replace(tzinfo=timezone.utc).isoformat() if value else None


def _utcnow() -> datetime:
    return datetime.now(timezone.utc).replace(tzinfo=None)


def dm_upload_dir() -> str:
    return os.getenv("STUDENT_DM_UPLOAD_DIR", "./uploads/student_dm")


def _as_uuid(value) -> UUID:
    if isinstance(value, UUID):
        return value
    return UUID(str(value))


def canonical_pair(left, right) -> tuple[UUID, UUID]:
    """Order a student pair so A→B and B→A share one thread."""
    first = _as_uuid(left)
    second = _as_uuid(right)
    if first == second:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="You cannot message yourself.",
        )
    return (first, second) if first < second else (second, first)


def assert_participant(thread, user_id) -> None:
    if thread is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=NOT_FOUND)
    try:
        current = _as_uuid(user_id)
        low = _as_uuid(thread.participant_low)
        high = _as_uuid(thread.participant_high)
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=NOT_FOUND) from exc
    if current != low and current != high:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=NOT_FOUND)


def _parse_user_id(value: str) -> UUID:
    try:
        return _as_uuid(value)
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Student not found") from exc


def _require_other_student(db: Session, other_id: UUID) -> StudentProfile:
    profile = (
        db.query(StudentProfile)
        .join(User, User.id == StudentProfile.user_id)
        .filter(
            StudentProfile.user_id == other_id,
            User.user_type == "student",
            User.is_active.is_(True),
        )
        .one_or_none()
    )
    if profile is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Student not found")
    return profile


def _find_thread(db: Session, low: UUID, high: UUID) -> StudentDirectThread | None:
    return (
        db.query(StudentDirectThread)
        .filter(
            StudentDirectThread.participant_low == low,
            StudentDirectThread.participant_high == high,
        )
        .one_or_none()
    )


def _load_thread(db: Session, thread_id: str) -> StudentDirectThread | None:
    try:
        parsed = _as_uuid(thread_id)
    except (ValueError, TypeError):
        return None
    return db.query(StudentDirectThread).filter(StudentDirectThread.id == parsed).one_or_none()


def _latest_message(db: Session, thread_id) -> StudentDirectMessage | None:
    return (
        db.query(StudentDirectMessage)
        .filter(StudentDirectMessage.thread_id == thread_id)
        .order_by(StudentDirectMessage.created_at.desc(), StudentDirectMessage.id.desc())
        .first()
    )


def _peer_id(thread, user_id) -> UUID:
    return thread.participant_high if thread.participant_low == _as_uuid(user_id) else thread.participant_low


def _require_dm_recipient(db: Session, user_id: UUID) -> StudentProfile:
    profile = _require_other_student(db, user_id)
    if not _load_privacy(user_id)["allow_direct_messages"]:
        raise HTTPException(status_code=403, detail="This student is not accepting direct messages.")
    return profile


def _notify(thread: StudentDirectThread) -> None:
    publish_change(thread.id, thread.participant_low, thread.participant_high)


def _authorized_thread(db: Session, user, thread_id: str, *, lock: bool = False) -> StudentDirectThread:
    thread = _load_thread(db, thread_id)
    assert_participant(thread, user.id)
    if lock:
        thread = db.query(StudentDirectThread).filter_by(id=thread.id).with_for_update().populate_existing().one_or_none()
        assert_participant(thread, user.id)
    return thread


def authorize_direct_upload(db: Session, user, thread_id: str) -> None:
    _authorized_thread(db, user, thread_id)


def _message(db: Session, thread_id: UUID, message_id: str | UUID) -> StudentDirectMessage:
    try:
        message = db.query(StudentDirectMessage).filter_by(thread_id=thread_id, id=_as_uuid(message_id)).one_or_none()
    except (ValueError, TypeError):
        message = None
    if message is None:
        raise HTTPException(status_code=404, detail="Message not found")
    return message


def _clean_term(raw: str | None) -> str:
    return (raw or "").strip().replace("%", "").replace("_", "")


def _ci_contains(col, term: str):
    return func.lower(func.coalesce(col, "")).contains(term.lower())


def list_directory(
    db: Session,
    user,
    query: str | None = None,
    *,
    university: str | None = None,
    course: str | None = None,
    year: str | None = None,
    location: str | None = None,
    for_direct: bool = False,
) -> dict:
    q_term = _clean_term(query)
    uni_term = _clean_term(university)
    course_term = _clean_term(course)
    year_term = _clean_term(year)
    loc_term = _clean_term(location)

    from modules.student.social_service import blocked_ids_for
    blocked = blocked_ids_for(db, user.id, include_reverse=True)

    rows = (
        db.query(StudentProfile)
        .join(User, User.id == StudentProfile.user_id)
        .filter(
            User.user_type == "student",
            User.is_active.is_(True),
            StudentProfile.user_id != _as_uuid(user.id),
        )
    )
    if blocked:
        rows = rows.filter(StudentProfile.user_id.notin_(blocked))
    if q_term:
        rows = rows.filter(_ci_contains(StudentProfile.full_name, q_term))
    if uni_term:
        rows = rows.filter(_ci_contains(StudentProfile.institution, uni_term))
    if loc_term:
        rows = rows.filter(_ci_contains(StudentProfile.institution, loc_term))
    if course_term:
        rows = rows.filter(_ci_contains(StudentProfile.course_year, course_term))
    if year_term:
        rows = rows.filter(_ci_contains(StudentProfile.course_year, year_term))

    rows = rows.order_by(StudentProfile.full_name.asc(), StudentProfile.user_id.asc())
    if for_direct:
        profiles = []
        for profile in rows.yield_per(50):
            if _load_privacy(profile.user_id)["allow_direct_messages"]:
                profiles.append(profile)
                if len(profiles) == 20:
                    break
    else:
        profiles = rows.limit(20).all()
    return serialize_directory(profiles)


def list_direct_threads(db: Session, user) -> dict:
    current = _as_uuid(user.id)
    thread, message = StudentDirectThread, StudentDirectMessage
    latest = aliased(message)
    peer_id = case((thread.participant_low == current, thread.participant_high), else_=thread.participant_low)
    incoming = (message.thread_id == thread.id, message.author_user_id != current)
    latest_id = (
        select(message.id).where(message.thread_id == thread.id)
        .order_by(message.created_at.desc(), message.id.desc()).limit(1).correlate(thread).scalar_subquery()
    )
    pending_id = (
        select(message.id).where(*incoming, message.delivered_at.is_(None))
        .order_by(message.created_at.desc(), message.id.desc()).limit(1).correlate(thread).scalar_subquery()
    )
    unread_count = (
        select(func.count()).where(*incoming, message.read_at.is_(None)).correlate(thread).scalar_subquery()
    )
    rows = (
        db.query(thread, StudentProfile, latest, pending_id, unread_count, StudentDirectPresence.last_seen_at)
        .join(StudentProfile, StudentProfile.user_id == peer_id)
        .outerjoin(latest, latest.id == latest_id)
        .outerjoin(StudentDirectPresence, StudentDirectPresence.user_id == peer_id)
        .filter(
            or_(
                thread.participant_low == current,
                thread.participant_high == current,
            )
        )
        .order_by(thread.updated_at.desc(), thread.id.desc())
        .all()
    )
    from modules.student.social_service import blocked_ids_for
    blocked = blocked_ids_for(db, current, include_reverse=True)
    attachments = _attachment_rows(db, [last for _, _, last, _, _, _ in rows if last])
    return {"threads": [
        _thread_summary(
            item, profile, last, pending, unread, last_seen, attachments.get(last.id, []) if last else [],
        )
        for item, profile, last, pending, unread, last_seen in rows
        if _as_uuid(profile.user_id) not in blocked
    ]}


def _find_or_create_thread(db: Session, low: UUID, high: UUID) -> StudentDirectThread:
    thread = _find_thread(db, low, high)
    if thread is not None:
        return thread
    now = _utcnow()
    thread = StudentDirectThread(participant_low=low, participant_high=high, created_at=now, updated_at=now)
    try:
        with db.begin_nested():
            db.add(thread)
            db.flush()
    except IntegrityError:
        thread = _find_thread(db, low, high)
        if thread is None:
            raise
    return thread


def open_direct_thread(db: Session, user, other_id: str) -> dict:
    from modules.student.social_service import is_blocked_between

    other = _parse_user_id(other_id)
    if is_blocked_between(db, user.id, other):
        raise HTTPException(status_code=403, detail="You cannot message a blocked user.")
    low, high = canonical_pair(user.id, other)
    profile = _require_other_student(db, other)
    thread = _find_thread(db, low, high)
    if thread is None:
        _require_dm_recipient(db, other)
        thread = _find_or_create_thread(db, low, high)
        db.commit()
    return _thread_payload(db, thread, profile, _as_uuid(user.id))


def _attachment_rows(db: Session, messages: list[StudentDirectMessage]) -> dict[UUID, list[StudentDirectAttachment]]:
    grouped = {message.id: [] for message in messages}
    if grouped:
        rows = db.query(StudentDirectAttachment).filter(
            StudentDirectAttachment.message_id.in_(grouped),
        ).order_by(StudentDirectAttachment.position).all()
        for row in rows:
            grouped[row.message_id].append(row)
    return grouped


def _media_payload(message, rows) -> list[dict]:
    if rows:
        return [
            {
                "id": str(row.id), "kind": row.kind, "filename": row.filename,
                "content_type": row.content_type, "byte_size": row.byte_size, "duration_ms": row.duration_ms,
            }
            for row in rows
        ]
    if message.storage_key and message.attachment_kind != "none":
        return [{
            "id": str(message.id), "kind": message.attachment_kind,
            "filename": message.original_filename, "content_type": message.content_type,
            "byte_size": message.byte_size, "duration_ms": None,
        }]
    return []


def _preview(message, attachments) -> str:
    text = (message.body or "").strip()
    if text:
        return text[:140]
    media = _media_payload(message, attachments)
    if not media:
        return ""
    first = media[0]
    if len(media) > 1:
        return f"{len(media)} attachments"
    if first["kind"] == "voice":
        return "Voice note"
    return (first["filename"] or first["kind"].capitalize())[:140]


def _thread_payload(db, thread, profile, current) -> dict:
    latest = _latest_message(db, thread.id)
    incoming = db.query(StudentDirectMessage).filter(
        StudentDirectMessage.thread_id == thread.id, StudentDirectMessage.author_user_id != current,
    )
    pending = incoming.filter(StudentDirectMessage.delivered_at.is_(None)).order_by(
        StudentDirectMessage.created_at.desc(), StudentDirectMessage.id.desc(),
    ).first()
    presence = db.get(StudentDirectPresence, profile.user_id)
    return _thread_summary(
        thread, profile, latest, pending.id if pending else None,
        incoming.filter(StudentDirectMessage.read_at.is_(None)).count(),
        presence.last_seen_at if presence else None,
        _attachment_rows(db, [latest])[latest.id] if latest else [],
    )


def _thread_summary(thread, profile, latest, pending_id, unread, last_seen, attachments) -> dict:
    payload = serialize_direct_thread(thread, profile, latest)
    payload.update(
        preview=_preview(latest, attachments) if latest else "",
        updated_at=_iso(thread.updated_at),
        last_message_at=_iso(latest.created_at) if latest else None,
        unread_count=unread,
        delivery_cursor=str(pending_id) if pending_id else None,
        last_seen_at=_iso(last_seen),
        presence_expires_at=_iso(last_seen + timedelta(seconds=PRESENCE_GRACE_SECONDS)) if last_seen else None,
        has_avatar=_avatar_paths(profile.user_id)[0].is_file(),
    )
    return payload


def _serialize_message(message, profile, attachments, reply=None) -> dict:
    payload = serialize_chat_message(message, profile)
    media = _media_payload(message, attachments)
    if media and media[0]["kind"] in {"pdf", "note", "video"}:
        # Preserve the legacy single attachment view for clients that haven't migrated yet.
        payload["attachment"] = {
            key: media[0][key] for key in ("kind", "filename", "content_type", "byte_size")
        }
    payload.update(
        created_at=_iso(message.created_at),
        attachments=media,
        delivered_at=_iso(message.delivered_at),
        read_at=_iso(message.read_at),
        forwarded=bool(message.forwarded),
        reply_to=reply,
    )
    return payload


def get_thread_messages(db: Session, user, thread_id: str) -> dict:
    thread = _load_thread(db, thread_id)
    assert_participant(thread, user.id)
    rows = (
        db.query(StudentDirectMessage, StudentProfile)
        .join(StudentProfile, StudentProfile.user_id == StudentDirectMessage.author_user_id)
        .filter(StudentDirectMessage.thread_id == thread.id)
        .order_by(StudentDirectMessage.created_at.asc(), StudentDirectMessage.id.asc())
        .all()
    )
    attachments = _attachment_rows(db, [message for message, _ in rows])
    by_id = {message.id: (message, profile) for message, profile in rows}

    def reply_for(message):
        parent = by_id.get(message.reply_to_id)
        if parent is None:
            return None
        original, author = parent
        return {"id": str(original.id), "author_name": author.full_name, "preview": _preview(original, attachments[original.id])}

    pins = db.query(StudentDirectPin, StudentProfile).join(
        StudentDirectMessage, StudentDirectMessage.id == StudentDirectPin.message_id,
    ).join(StudentProfile, StudentProfile.user_id == StudentDirectPin.pinned_by).filter(
        StudentDirectMessage.thread_id == thread.id,
    ).order_by(StudentDirectPin.pinned_at.desc(), StudentDirectPin.message_id.desc()).all()
    return {
        "messages": [
            _serialize_message(message, profile, attachments[message.id], reply_for(message))
            for message, profile in rows
        ],
        "pins": [
            {
                "message_id": str(pin.message_id),
                "pinned_by": {"id": str(pin.pinned_by), "full_name": pinner.full_name},
                "pinned_at": _iso(pin.pinned_at),
            }
            for pin, pinner in pins
        ],
    }


def create_direct_message(
    db: Session,
    user,
    thread_id: str,
    body: str | None,
    file_bytes: bytes | None,
    filename: str | None,
    content_type: str | None,
    *,
    uploads: list[DirectUpload] | None = None,
    reply_to_id: UUID | None = None,
    voice_duration_ms: int | None = None,
    client_message_id: UUID | None = None,
) -> dict:
    thread = _authorized_thread(db, user, thread_id, lock=True)
    from modules.student.social_service import is_blocked_between

    other_id = (
        _as_uuid(thread.participant_high)
        if _as_uuid(user.id) == _as_uuid(thread.participant_low)
        else _as_uuid(thread.participant_low)
    )
    if is_blocked_between(db, user.id, other_id):
        raise HTTPException(status_code=403, detail="You cannot message a blocked user.")
    author = _classmate_profile_for_user(db, user.id)
    if client_message_id and (existing := _retry_message(db, thread.id, user.id, client_message_id)):
        return _serialize_single(db, existing, author)
    _require_dm_recipient(db, _peer_id(thread, user.id))
    parent = _message(db, thread.id, reply_to_id) if reply_to_id else None
    text = (body or "").strip()
    files = list(uploads or [])
    if file_bytes is not None:
        files.insert(0, DirectUpload(file_bytes, filename or "", content_type))
    if len(text) > MAX_BODY_CHARS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Message must be {MAX_BODY_CHARS} characters or fewer.",
        )
    if not text and not files:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Write a message or attach a file.",
        )
    if len(files) > MAX_FILES or sum(len(file.data) for file in files) > MAX_UPLOAD_BYTES:
        raise HTTPException(status_code=413, detail="Attach up to 8 files totaling at most 50 MB.")
    if voice_duration_ms is not None and (len(files) != 1 or not 1 <= voice_duration_ms <= MAX_VOICE_MS):
        raise HTTPException(status_code=400, detail="A voice note must contain one recording of up to 15 minutes.")

    try:
        validated = [
            validate_direct_upload(file.data, file.filename, file.content_type, voice=voice_duration_ms is not None)
            for file in files
        ]
    except StudentMediaError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc

    message = _new_message(thread, user.id, text, client_message_id=client_message_id, reply_to_id=parent.id if parent else None)
    stored = []
    try:
        for file, metadata in zip(files, validated):
            stored.append(store_validated_student_media(
                file.data,
                metadata,
                author_id=str(user.id),
                s3_prefix=DM_S3_PREFIX,
                upload_dir=dm_upload_dir(),
            ))
        db.add(message)
        db.flush()
        for position, media in enumerate(stored):
            db.add(StudentDirectAttachment(
                message_id=message.id, position=position, kind=media.kind,
                filename=media.filename, content_type=media.content_type, byte_size=media.byte_size,
                storage_backend=media.storage_backend, storage_key=media.storage_key, duration_ms=voice_duration_ms,
            ))
        db.flush()
    except Exception:
        db.rollback()
        for media in stored:
            try:
                discard_uncommitted_student_media(media, s3_prefix=DM_S3_PREFIX, upload_dir=dm_upload_dir())
            except Exception:
                log.exception("Failed to discard an uncommitted student attachment")
        raise
    # Do not delete assets after an ambiguous commit error: a committed retry may already reference them.
    db.commit()
    _notify(thread)
    return _serialize_single(db, message, author)


def _new_message(thread, user_id, text, *, client_message_id=None, reply_to_id=None, forwarded_from_id=None):
    now = _utcnow()
    thread.updated_at = now
    return StudentDirectMessage(
        id=uuid.uuid4(), thread_id=thread.id, author_user_id=_as_uuid(user_id), body=text or None,
        attachment_kind="none", created_at=now, reply_to_id=reply_to_id, client_message_id=client_message_id,
        forwarded_from_id=forwarded_from_id, forwarded=forwarded_from_id is not None,
    )


def _retry_message(db, thread_id, user_id, key):
    return db.query(StudentDirectMessage).filter_by(
        thread_id=thread_id, author_user_id=_as_uuid(user_id), client_message_id=key,
    ).one_or_none()


def _classmate_profile_for_user(db, user_id):
    author = db.query(StudentProfile).filter_by(user_id=_as_uuid(user_id)).one_or_none()
    if author is None:
        raise HTTPException(status_code=404, detail="Student profile not found")
    return author


def _serialize_single(db, message, author):
    attachments = _attachment_rows(db, [message])[message.id]
    reply = None
    if message.reply_to_id:
        original = db.query(StudentDirectMessage).filter_by(thread_id=message.thread_id, id=message.reply_to_id).one_or_none()
        if original is not None:
            original_author = _classmate_profile_for_user(db, original.author_user_id)
            reply = {
                "id": str(original.id),
                "author_name": original_author.full_name,
                "preview": _preview(original, _attachment_rows(db, [original])[original.id]),
            }
    return _serialize_message(message, author, attachments, reply)


def update_direct_receipts(db: Session, user, thread_id: str, delivered_through, read_ids: list[UUID]) -> dict:
    thread = _authorized_thread(db, user, thread_id, lock=True)
    current = _as_uuid(user.id)
    pending = db.query(StudentDirectMessage).filter(
        StudentDirectMessage.thread_id == thread.id, StudentDirectMessage.author_user_id != current,
    )
    now = _utcnow()
    changed = 0
    if delivered_through:
        cursor = _message(db, thread.id, delivered_through)
        if cursor.author_user_id == current:
            raise HTTPException(status_code=400, detail="Only incoming messages can be acknowledged.")
        changed += pending.filter(
            StudentDirectMessage.delivered_at.is_(None),
            or_(
                StudentDirectMessage.created_at < cursor.created_at,
                and_(StudentDirectMessage.created_at == cursor.created_at, StudentDirectMessage.id <= cursor.id),
            ),
        ).update({StudentDirectMessage.delivered_at: now}, synchronize_session=False)
    if read_ids:
        # Ignore stale/deleted IDs and never touch messages in a different thread or sent by the reader.
        changed += pending.filter(
            StudentDirectMessage.id.in_(read_ids), StudentDirectMessage.read_at.is_(None),
        ).update(
            {
                StudentDirectMessage.delivered_at: func.coalesce(StudentDirectMessage.delivered_at, now),
                StudentDirectMessage.read_at: now,
            },
            synchronize_session=False,
        )
    db.commit()
    if changed:
        _notify(thread)
    return {"updated": bool(changed)}


def set_direct_pin(db: Session, user, thread_id: str, message_id: str, *, pinned: bool) -> dict:
    thread = _authorized_thread(db, user, thread_id, lock=True)
    message = _message(db, thread.id, message_id)
    pin = db.get(StudentDirectPin, message.id)
    changed = False
    if pinned and pin is None:
        db.add(StudentDirectPin(message_id=message.id, pinned_by=_as_uuid(user.id), pinned_at=_utcnow()))
        changed = True
    elif not pinned and pin is not None:
        db.delete(pin)
        changed = True
    db.commit()
    if changed:
        _notify(thread)
    return {"pinned": pinned}


def forward_direct_message(db: Session, user, thread_id: str, message_id: UUID, recipient_ids: list[UUID], request_id: UUID) -> dict:
    source_thread = _authorized_thread(db, user, thread_id)
    _message(db, source_thread.id, message_id)
    # Validate all recipients before creating any threads. Each recipient gets its own DM.
    pairs = []
    for recipient in sorted(set(recipient_ids)):
        pairs.append(canonical_pair(user.id, recipient))
        _require_dm_recipient(db, recipient)
    targets = [_find_or_create_thread(db, low, high) for low, high in pairs]
    involved = {source_thread.id, *(target.id for target in targets)}
    db.query(StudentDirectThread).filter(StudentDirectThread.id.in_(involved)).order_by(
        StudentDirectThread.id,
    ).with_for_update().populate_existing().all()
    source = _message(db, source_thread.id, message_id)
    source_media = _attachment_rows(db, [source])[source.id]
    created = []
    ids = []
    for target in targets:
        if existing := _retry_message(db, target.id, user.id, request_id):
            ids.append(str(existing.id))
            continue
        copy = _new_message(
            target, user.id, source.body, client_message_id=request_id, forwarded_from_id=source.id,
        )
        db.add(copy)
        db.flush()
        # Media storage is immutable; copying metadata grants access only through this new message.
        # Deleting a source message never deletes files referenced by another thread.
        for media in source_media:
            db.add(StudentDirectAttachment(
                message_id=copy.id, position=media.position, kind=media.kind, filename=media.filename,
                content_type=media.content_type, byte_size=media.byte_size, storage_backend=media.storage_backend,
                storage_key=media.storage_key, duration_ms=media.duration_ms,
            ))
        if not source_media and source.storage_key:
            db.add(StudentDirectAttachment(
                message_id=copy.id, position=0, kind=source.attachment_kind, filename=source.original_filename,
                content_type=source.content_type, byte_size=source.byte_size, storage_backend=source.storage_backend,
                storage_key=source.storage_key,
            ))
        created.append(target)
        ids.append(str(copy.id))
    db.commit()
    for target in created:
        _notify(target)
    return {"message_ids": ids}


def open_direct_attachment(
    db: Session, user, thread_id: str, message_id: str, attachment_id: str | None = None,
) -> tuple[bytes, str, str]:
    thread = _authorized_thread(db, user, thread_id)
    message = _message(db, thread.id, message_id)
    rows = _attachment_rows(db, [message])[message.id]
    if rows:
        match = next((row for row in rows if str(row.id) == attachment_id), None) if attachment_id else rows[0]
        if match is None:
            raise HTTPException(status_code=404, detail="Attachment not found")
        backend, key, mime, filename = match.storage_backend, match.storage_key, match.content_type, match.filename
    elif message.storage_key and message.attachment_kind != "none" and attachment_id in (None, str(message.id)):
        backend, key, mime, filename = (
            message.storage_backend, message.storage_key, message.content_type, message.original_filename,
        )
    else:
        raise HTTPException(status_code=404, detail="Attachment not found")
    try:
        data = read_student_media(backend, key, s3_prefix=DM_S3_PREFIX, upload_dir=dm_upload_dir())
    except StudentMediaError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    return data, mime or "application/octet-stream", filename or "attachment"


def open_direct_avatar(db: Session, user, thread_id: str) -> tuple[bytes, str]:
    thread = _authorized_thread(db, user, thread_id)
    peer_id = _peer_id(thread, user.id)
    _require_other_student(db, peer_id)
    return read_student_avatar(db.get(User, peer_id))


def delete_direct_message(db: Session, user, thread_id: str, message_id: str) -> dict:
    thread = _authorized_thread(db, user, thread_id, lock=True)
    message = _message(db, thread.id, message_id)
    if _as_uuid(message.author_user_id) != _as_uuid(user.id):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Cannot delete this message.")
    db.delete(message)
    db.commit()
    _notify(thread)
    return {"deleted": True, "id": message_id}


VIDEO_CALL_NOTICE = "Started a video call. Tap Video to join."


def join_direct_video(db: Session, user, thread_id: str) -> dict:
    """Issue a LiveKit token for this 1-on-1 thread. Both students share one room."""
    from src.services.livekit_service import browser_livekit_url, create_join_token

    thread = _load_thread(db, thread_id)
    assert_participant(thread, user.id)
    profile = (
        db.query(StudentProfile)
        .filter(StudentProfile.user_id == _as_uuid(user.id))
        .one_or_none()
    )
    display_name = (profile.full_name if profile else None) or "Student"
    room_name = f"student-dm-{str(thread.id).replace('-', '')}"
    try:
        token = create_join_token(
            room_name,
            display_name,
            is_doctor=False,
            participant_identity=str(user.id),
        )
    except RuntimeError as exc:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=str(exc)) from exc
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=str(exc)) from exc

    latest = _latest_message(db, thread.id)
    if latest is None or (latest.body or "").strip() != VIDEO_CALL_NOTICE:
        create_direct_message(db, user, thread_id, VIDEO_CALL_NOTICE, None, None, None)

    return {
        "token": token,
        "livekit_url": browser_livekit_url(),
        "room_name": room_name,
    }
