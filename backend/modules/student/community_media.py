"""Upload rules and public attachment metadata for community rooms."""

from __future__ import annotations

from collections import defaultdict
from dataclasses import dataclass
from pathlib import Path
from types import SimpleNamespace
from uuid import UUID

from fastapi import HTTPException
from sqlalchemy import tuple_
from sqlalchemy.orm import Session

from modules.student.community_authors import community_authors_for
from modules.student.direct_media import IMAGE_TYPES, MAX_FILES, MAX_UPLOAD_BYTES, OFFICE_TYPES, validate_direct_upload
from modules.student.media import PDF_NOTE_MAX_BYTES, VIDEO_MAX_BYTES, StudentMediaError, _safe_filename, read_student_media
from modules.student.models import StudentChatAttachment, StudentChatMessage
from modules.student.schemas import message_preview, serialize_chat_message

VIDEO_EXTENSIONS = {".mp4", ".webm", ".mov"}
COMMUNITY_FILE_TYPES = VIDEO_EXTENSIONS | {".pdf", ".txt"} | IMAGE_TYPES.keys() | OFFICE_TYPES.keys()
LEGACY_ATTACHMENT_KINDS = {"pdf", "note", "video"}
LEGACY_EXTENSIONS = {".pdf", ".txt", ".mp4", ".webm"}


@dataclass(frozen=True)
class CommunityUpload:
    data: bytes
    filename: str
    content_type: str | None


def community_file_limit(filename: str) -> int:
    extension = Path(_safe_filename(filename)).suffix.lower()
    if extension not in COMMUNITY_FILE_TYPES:
        raise StudentMediaError("Choose a supported photo, video, PDF, or document.")
    return VIDEO_MAX_BYTES if extension in VIDEO_EXTENSIONS else PDF_NOTE_MAX_BYTES


def file_limit_error(limit: int) -> str:
    return f"Each attachment of this type must be {limit // (1024 * 1024)} MB or smaller."


def validate_room_uploads(uploads: list[CommunityUpload]) -> list[tuple[str, str, str]]:
    if len(uploads) > MAX_FILES:
        raise HTTPException(400, f"Attach at most {MAX_FILES} files.")
    if sum(len(file.data) for file in uploads) > MAX_UPLOAD_BYTES:
        raise HTTPException(413, "Attachments must total at most 50 MB.")
    validated = []
    for file in uploads:
        try:
            limit = community_file_limit(file.filename)
            if len(file.data) > limit:
                raise StudentMediaError(file_limit_error(limit), 413)
            kind, name, mime = validate_direct_upload(file.data, file.filename, file.content_type)
            if kind not in LEGACY_ATTACHMENT_KINDS | {"image", "document"}:
                raise StudentMediaError("Audio files are not supported in community rooms.")
        except StudentMediaError as exc:
            raise HTTPException(exc.status_code, str(exc)) from exc
        validated.append((kind, name, mime))
    return validated


def attachments_by_message(
    db: Session, messages: list[StudentChatMessage],
) -> dict:
    if not messages:
        return {}
    rows = (
        db.query(StudentChatAttachment)
        .filter(StudentChatAttachment.message_id.in_([message.id for message in messages]))
        .order_by(StudentChatAttachment.message_id, StudentChatAttachment.position)
        .all()
    )
    grouped = defaultdict(list)
    for row in rows:
        grouped[row.message_id].append(row)
    return grouped


def replies_by_message(db: Session, messages: list[StudentChatMessage]) -> dict[UUID, dict]:
    # A reply may be outside the current page; it must never be outside the
    # room of its child (even if handed a stale or malformed reference).
    keys = {(msg.channel_id, msg.reply_to_id) for msg in messages if msg.channel_id and msg.reply_to_id}
    if not keys:
        return {}
    originals = db.query(StudentChatMessage).filter(
        tuple_(StudentChatMessage.channel_id, StudentChatMessage.id).in_(keys)
    ).all()
    authors = community_authors_for(db, [original.author_user_id for original in originals])
    attachments = attachments_by_message(db, [original for original in originals if not message_preview(original)])
    quotes = {}
    for original in originals:
        author = authors.get(original.author_user_id)
        if author is None:
            continue
        preview = message_preview(original)
        if not preview and (media := attachments.get(original.id)):
            preview = media[0].filename[:140] if len(media) == 1 else f"{len(media)} attachments"
        quotes[(original.channel_id, original.id)] = {
            "id": str(original.id),
            "author_name": author["full_name"],
            "preview": preview,
        }
    return {
        msg.id: quotes[(msg.channel_id, msg.reply_to_id)]
        for msg in messages
        if (msg.channel_id, msg.reply_to_id) in quotes
    }


def serialize_room_message(
    message: StudentChatMessage,
    card: dict,
    attachments: list[StudentChatAttachment],
    *,
    saved: bool,
    channel_slug: str,
    reply_to: dict | None = None,
) -> dict:
    profile = SimpleNamespace(
        user_id=card["id"], full_name=card["full_name"], institution=card["institution"],
        course_year=card["course_year"], interests=card["interests"],
    )
    payload = serialize_chat_message(message, profile, saved=saved, channel_slug=channel_slug)
    items = [
        {
            "id": str(file.id),
            "kind": file.kind,
            "filename": file.filename,
            "content_type": file.content_type,
            "byte_size": file.byte_size,
        }
        for file in attachments
    ]
    if payload["attachment"] and message.storage_key:
        items.insert(0, {"id": str(message.id), **payload["attachment"]})
    if items:
        payload["attachments"] = items
    payload.update(reply_to=reply_to, forwarded=bool(message.forwarded))
    return payload


def read_room_media(record: StudentChatAttachment | StudentChatMessage) -> bytes:
    try:
        return read_student_media(record.storage_backend, record.storage_key)
    except StudentMediaError as exc:
        raise HTTPException(exc.status_code, str(exc)) from exc
    except OSError as exc:
        raise HTTPException(503, "Attachment storage is temporarily unavailable.") from exc
