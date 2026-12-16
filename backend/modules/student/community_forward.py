"""Forward authorized room messages into new room posts and native student DMs."""

from __future__ import annotations

import hashlib
import json
import logging
from uuid import UUID, uuid4

from fastapi import HTTPException
from sqlalchemy import and_, func, insert, or_, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from src.database.models import User
from modules.student import direct_service
from modules.student.community_authors import community_authors_for
from modules.student.community_media import LEGACY_ATTACHMENT_KINDS, attachments_by_message, read_room_media
from modules.student.community_rbac import ROLE_MEMBER, active_role, can_use_community
from modules.student.community_realtime import publish_room_change
from modules.student.community_service import _add_member, channel_message_topic
from modules.student.media import (
    DM_S3_PREFIX, StoredStudentMedia, discard_uncommitted_student_media, store_validated_student_media,
)
from modules.student.models import (
    StudentChannelMember,
    StudentChatAttachment,
    StudentChatMessage,
    StudentCommunityChannel,
    StudentCommunityForwardRequest,
    StudentDirectAttachment,
    StudentDirectThread,
)

log = logging.getLogger(__name__)
MAX_FORWARD_TARGETS = 20
PLATFORM_KINDS = ("general", "specialty")


def _require_community(db: Session, actor: User) -> None:
    if not can_use_community(db, actor):
        raise HTTPException(403, "Community access denied.")


def _available_rooms(db: Session, actor_id: UUID):
    channel, member = StudentCommunityChannel, StudentChannelMember
    return db.query(channel).outerjoin(
        member, and_(member.channel_id == channel.id, member.user_id == actor_id),
    ).filter(
        channel.is_archived.is_(False),
        or_(
            member.status == "active",
            and_(
                channel.kind.in_(PLATFORM_KINDS), channel.join_policy == "open",
                func.coalesce(member.status, "") != "banned",
            ),
        ),
    )


def list_forward_targets(db: Session, actor: User, slug: str, query: str | None) -> dict:
    _require_community(db, actor)
    available = _available_rooms(db, actor.id)
    if available.filter(StudentCommunityChannel.slug == slug.strip().lower()).first() is None:
        raise HTTPException(404, "Channel not available.")
    if term := (query or "").strip().lower():
        available = available.filter(or_(
            func.lower(StudentCommunityChannel.name).contains(term, autoescape=True),
            StudentCommunityChannel.slug.contains(term, autoescape=True),
        ))
    rooms = available.order_by(StudentCommunityChannel.name, StudentCommunityChannel.slug).limit(50).all()
    students = (
        direct_service.list_directory(db, actor, query, for_direct=True)["students"]
        if actor.user_type == "student" else []
    )
    return {
        "students": students,
        "rooms": [{"slug": room.slug, "name": room.name, "kind": room.kind} for room in rooms],
    }


def _lock_available_rooms(db: Session, actor_id: UUID, slugs: set[str]) -> dict[str, StudentCommunityChannel]:
    # Keep archival and membership changes from racing authorization. Private
    # groups are only discoverable and eligible for members, even with open joining.
    rooms = db.query(StudentCommunityChannel).filter(
        StudentCommunityChannel.slug.in_(slugs), StudentCommunityChannel.is_archived.is_(False),
    ).order_by(StudentCommunityChannel.id).with_for_update(read=True).populate_existing().all()
    if len(rooms) != len(slugs):
        raise HTTPException(404, "Channel not available.")
    members = db.query(StudentChannelMember).filter(
        StudentChannelMember.channel_id.in_([room.id for room in rooms]),
        StudentChannelMember.user_id == actor_id,
    ).order_by(StudentChannelMember.channel_id).with_for_update().populate_existing().all()
    by_room = {member.channel_id: member for member in members}
    for room in rooms:
        member = by_room.get(room.id)
        if active_role(member):
            continue
        if (
            room.kind in PLATFORM_KINDS and room.join_policy == "open"
            and (member is None or member.status != "banned")
        ):
            continue
        raise HTTPException(404, "Channel not available.")
    return {room.slug: room for room in rooms}


def _lock_recipient_pairs(db: Session, actor: User, recipient_ids: list[UUID]) -> list[tuple[UUID, UUID]]:
    if not recipient_ids:
        return []
    if actor.user_type != "student":
        raise HTTPException(403, "Only students can forward to Personal Chats.")
    pairs = sorted(direct_service.canonical_pair(actor.id, recipient) for recipient in recipient_ids)
    # Keep account deactivation from racing writes; DM eligibility itself uses
    # the same profile and privacy checks as Personal Chats.
    db.query(User.id).filter(User.id.in_(recipient_ids)).order_by(User.id).with_for_update(read=True).all()
    for recipient in recipient_ids:
        direct_service._require_dm_recipient(db, recipient)
    return pairs


def _reserve_request(
    db: Session, actor_id: UUID, request_id: UUID, fingerprint: str,
) -> list[str] | None:
    try:
        # A concurrent retry waits for this key, then reads the entire committed
        # result. A failed operation rolls back the reservation with its writes.
        db.execute(insert(StudentCommunityForwardRequest).values(
            actor_user_id=actor_id, client_request_id=request_id, fingerprint=fingerprint, message_ids=[],
        ))
    except IntegrityError:
        db.rollback()
        receipt = db.get(StudentCommunityForwardRequest, (actor_id, request_id))
        if receipt is None:
            raise
        if receipt.fingerprint != fingerprint:
            raise HTTPException(409, "This client request ID was already used for a different forward.")
        return receipt.message_ids
    return None


def _room_copy(db: Session, actor_id: UUID, target: StudentCommunityChannel, source, attachments, legacy) -> UUID:
    message = StudentChatMessage(
        id=uuid4(), author_user_id=actor_id, channel_id=target.id, body=source.body,
        topic=channel_message_topic(target), forwarded=True,
    )
    if legacy:
        message.attachment_kind = source.attachment_kind
        message.original_filename = source.original_filename
        message.content_type = source.content_type
        message.byte_size = source.byte_size
        message.storage_backend = source.storage_backend
        message.storage_key = source.storage_key
    db.add(message)
    db.flush()
    # Room objects are immutable. New attachment IDs bind access to this copy,
    # never to a source message or its attachment IDs.
    for media in attachments:
        db.add(StudentChatAttachment(
            message_id=message.id, position=media.position, kind=media.kind, filename=media.filename,
            content_type=media.content_type, byte_size=media.byte_size,
            storage_backend=media.storage_backend, storage_key=media.storage_key,
        ))
    return message.id


def _copy_dm_media(record, metadata, actor_id: UUID, upload_dir: str) -> StoredStudentMedia:
    return store_validated_student_media(
        read_room_media(record), metadata, author_id=str(actor_id), s3_prefix=DM_S3_PREFIX, upload_dir=upload_dir,
    )


def forward_channel_message(
    db: Session,
    actor: User,
    slug: str,
    message_id: UUID,
    recipient_ids: list[UUID],
    room_slugs: list[str],
    request_id: UUID,
) -> dict:
    _require_community(db, actor)
    if not 1 <= len(recipient_ids) + len(room_slugs) <= MAX_FORWARD_TARGETS:
        raise HTTPException(400, f"Choose between 1 and {MAX_FORWARD_TARGETS} destinations.")
    source_slug = slug.strip().lower()
    destinations = sorted({target.strip().lower() for target in room_slugs})
    if any(not target or len(target) > 64 for target in destinations):
        raise HTTPException(400, "Invalid destination channel.")
    recipients = sorted(set(recipient_ids))
    fingerprint = hashlib.sha256(json.dumps([
        source_slug, str(message_id), [str(recipient) for recipient in recipients], destinations,
    ]).encode()).hexdigest()

    actor_id = actor.id
    dm_copies = []
    upload_dir = direct_service.dm_upload_dir()
    try:
        replay = _reserve_request(db, actor_id, request_id, fingerprint)
        rooms = _lock_available_rooms(db, actor_id, {source_slug, *destinations})
        pairs = _lock_recipient_pairs(db, actor, recipients)
        if replay is not None:
            db.rollback()
            return {"message_ids": replay}
        source = db.query(StudentChatMessage).filter_by(
            id=message_id, channel_id=rooms[source_slug].id,
        ).with_for_update(read=True).populate_existing().one_or_none()
        if source is None:
            raise HTTPException(404, "Message not found.")
        authors = community_authors_for(db, [actor_id, source.author_user_id])
        if source.author_user_id not in authors:
            raise HTTPException(404, "Message not found.")
        if actor_id not in authors:
            raise HTTPException(403, "Community author profile not available.")

        attachments = attachments_by_message(db, [source]).get(source.id, [])
        legacy = source.storage_key and source.attachment_kind in LEGACY_ATTACHMENT_KINDS
        if destinations:
            from modules.student.community_media import read_room_media
            from modules.student.community_moderation import moderate_channel_content
            media_files = []
            if legacy:
                media_files.append((
                    source.original_filename or "attachment",
                    source.content_type or "application/octet-stream",
                    read_room_media(source),
                ))
            for record in attachments:
                media_files.append((record.filename, record.content_type, read_room_media(record)))
            for target in destinations:
                moderate_channel_content(
                    db, actor_id, rooms[target].id, source.body or "", media_files,
                    attempt_id=request_id,
                )

        if pairs:
            if legacy:
                dm_copies.append(_copy_dm_media(source, (
                    source.attachment_kind, source.original_filename or "attachment",
                    source.content_type or "application/octet-stream",
                ), actor_id, upload_dir))
            for record in attachments:
                dm_copies.append(_copy_dm_media(
                    record, (record.kind, record.filename, record.content_type), actor_id, upload_dir,
                ))

        targets = [direct_service._find_or_create_thread(db, low, high) for low, high in pairs]
        if targets:
            db.query(StudentDirectThread).filter(
                StudentDirectThread.id.in_([target.id for target in targets]),
            ).order_by(StudentDirectThread.id).with_for_update().populate_existing().all()
        ids = []
        for target in targets:
            copy = direct_service._new_message(target, actor_id, source.body)
            # A community ID is not a valid DM FK and must not reach DM users.
            copy.forwarded = True
            db.add(copy)
            db.flush()
            for position, media in enumerate(dm_copies):
                db.add(StudentDirectAttachment(
                    message_id=copy.id, position=position, kind=media.kind, filename=media.filename,
                    content_type=media.content_type, byte_size=media.byte_size,
                    storage_backend=media.storage_backend, storage_key=media.storage_key,
                ))
            ids.append(str(copy.id))

        changed_rooms = []
        for target in destinations:
            room = rooms[target]
            if room.join_policy == "open":
                _add_member(db, room.id, actor_id, ROLE_MEMBER, commit=False)
            ids.append(str(_room_copy(db, actor_id, room, source, attachments, legacy)))
            changed_rooms.append(room.id)
        db.execute(update(StudentCommunityForwardRequest).where(
            StudentCommunityForwardRequest.actor_user_id == actor_id,
            StudentCommunityForwardRequest.client_request_id == request_id,
        ).values(message_ids=ids))
        db.flush()
    except Exception as exc:
        db.rollback()
        for media in dm_copies:
            try:
                discard_uncommitted_student_media(media, s3_prefix=DM_S3_PREFIX, upload_dir=upload_dir)
            except Exception:
                log.exception("Failed to discard an uncommitted forwarded attachment")
        if isinstance(exc, OSError):
            raise HTTPException(503, "Attachment storage is temporarily unavailable.") from exc
        raise

    # Keep staged objects if the database response to COMMIT is lost; a retry
    # either reads the receipt or starts a clean transaction.
    db.commit()
    for channel_id in changed_rooms:
        publish_room_change(channel_id)
    for target in targets:
        direct_service._notify(target)
    return {"message_ids": ids}
