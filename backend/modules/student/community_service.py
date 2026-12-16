"""Student community channels: platform rooms, cohort groups, RBAC."""

from __future__ import annotations

import logging
import re
import secrets
from pathlib import Path
from uuid import UUID, uuid4

from fastapi import HTTPException, status
from sqlalchemy import func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from src.database.models import StudentProfile, User
from modules.student.chat_service import (
    MAX_BODY_CHARS,
    _as_uuid,
    _message_or_404,
    _saved_ids,
)
from modules.student.community_authors import community_authors_for
from modules.student.community_media import (
    LEGACY_ATTACHMENT_KINDS,
    LEGACY_EXTENSIONS,
    CommunityUpload,
    attachments_by_message,
    read_room_media,
    replies_by_message,
    serialize_room_message,
    validate_room_uploads,
)
from modules.student.community_rbac import (
    ROLE_MEMBER,
    ROLE_MODERATOR,
    ROLE_OWNER,
    active_role,
    can_use_community,
    get_membership,
    is_verified_faculty,
    require_channel_member,
    require_min_role,
)
from modules.student.community_realtime import publish_room_change
from modules.student.media import S3_PREFIX, discard_uncommitted_student_media, store_validated_student_media
from modules.student.models import (
    StudentChannelCaseSubmission,
    StudentChannelMember,
    StudentChatAttachment,
    StudentChatMessage,
    StudentClinicalCase,
    StudentCommunityChannel,
)
from modules.student.schemas import STUDY_TOPICS, serialize_channel

log = logging.getLogger(__name__)

PLATFORM_CHANNELS: list[tuple[str, str, str, str | None]] = [
    ("general", "general", "Student Lounge", None),
    *[
        (
            "specialty",
            topic.lower().replace(" ", "-").replace("'", ""),
            topic,
            topic,
        )
        for topic in STUDY_TOPICS
    ],
]

MAX_GROUPS_PER_STUDENT = 10
_SLUG_RE = re.compile(r"[^a-z0-9]+")


def _membership_map(db: Session, user_id: UUID) -> dict[UUID, StudentChannelMember]:
    rows = (
        db.query(StudentChannelMember)
        .filter(
            StudentChannelMember.user_id == user_id,
            StudentChannelMember.status == "active",
        )
        .all()
    )
    return {row.channel_id: row for row in rows}


def _viewer_role(memberships: dict[UUID, StudentChannelMember], channel_id: UUID) -> str | None:
    row = memberships.get(channel_id)
    return active_role(row)


def _slugify(name: str) -> str:
    base = _SLUG_RE.sub("-", name.strip().lower()).strip("-")[:48] or "group"
    return f"{base}-{secrets.token_hex(3)}"


def _new_invite_code() -> str:
    return secrets.token_urlsafe(9)[:32]


def channel_id_for_community_feed(db: Session, topic: str | None = None) -> UUID:
    """Resolve platform general or specialty channel id for legacy /topic chat feeds."""
    ensure_platform_channels(db)
    if topic and topic in STUDY_TOPICS:
        specialty = (
            db.query(StudentCommunityChannel)
            .filter(
                StudentCommunityChannel.kind == "specialty",
                StudentCommunityChannel.specialty_tag == topic,
                StudentCommunityChannel.is_archived.is_(False),
            )
            .one_or_none()
        )
        if specialty is not None:
            return specialty.id
    general = (
        db.query(StudentCommunityChannel)
        .filter(
            StudentCommunityChannel.slug == "general",
            StudentCommunityChannel.is_archived.is_(False),
        )
        .one()
    )
    return general.id


def ensure_platform_channels(db: Session) -> None:
    existing = {row.slug for row in db.query(StudentCommunityChannel.slug).all()}
    for kind, slug, name, tag in PLATFORM_CHANNELS:
        if slug in existing:
            continue
        db.add(
            StudentCommunityChannel(
                kind=kind,
                slug=slug,
                name=name,
                specialty_tag=tag,
                join_policy="open",
            )
        )
    db.commit()


def _channel_by_slug(db: Session, slug: str) -> StudentCommunityChannel:
    row = (
        db.query(StudentCommunityChannel)
        .filter(
            StudentCommunityChannel.slug == slug.strip().lower(),
            StudentCommunityChannel.is_archived.is_(False),
        )
        .one_or_none()
    )
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Channel not found")
    return row


def _channel_by_id(db: Session, channel_id: UUID) -> StudentCommunityChannel:
    row = (
        db.query(StudentCommunityChannel)
        .filter(
            StudentCommunityChannel.id == channel_id,
            StudentCommunityChannel.is_archived.is_(False),
        )
        .one_or_none()
    )
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Channel not found")
    return row


def _add_member(
    db: Session,
    channel_id: UUID,
    user_id: UUID,
    role: str,
    *,
    commit: bool = True,
) -> StudentChannelMember:
    existing = get_membership(db, channel_id, user_id)
    if existing:
        if existing.status == "banned":
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="You are banned from this channel.")
        needs_update = existing.status != "active" or (
            ROLE_RANK_MAP.get(role, 0) > ROLE_RANK_MAP.get(existing.role or ROLE_MEMBER, 0)
        )
        if not needs_update:
            return existing
        existing.status = "active"
        if ROLE_RANK_MAP.get(role, 0) > ROLE_RANK_MAP.get(existing.role or ROLE_MEMBER, 0):
            existing.role = role
        if commit:
            db.commit()
            db.refresh(existing)
        return existing
    row = StudentChannelMember(
        channel_id=channel_id,
        user_id=user_id,
        role=role,
        status="active",
    )
    try:
        with db.begin_nested():
            db.add(row)
            db.flush()
    except IntegrityError:
        # Two uploads/room loads can enroll the same open-room member at once.
        if get_membership(db, channel_id, user_id) is None:
            raise
        return _add_member(db, channel_id, user_id, role, commit=commit)
    if commit:
        db.commit()
        db.refresh(row)
    return row


ROLE_RANK_MAP = {"member": 1, "moderator": 2, "owner": 3}


def ensure_member(db: Session, channel: StudentCommunityChannel, user: User) -> None:
    if channel.join_policy == "open":
        _add_member(db, channel.id, user.id, ROLE_MEMBER)
        return
    require_channel_member(db, channel, user)


def authorize_channel_message(db: Session, viewer: User, slug: str) -> StudentCommunityChannel:
    if not can_use_community(db, viewer):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Community access denied.")
    channel = _channel_by_slug(db, slug)
    ensure_member(db, channel, viewer)
    from modules.student.community_moderation import enforce_restrictions
    enforce_restrictions(db, viewer.id, channel.id, operation="read")
    return channel


def list_community(db: Session, viewer: User) -> dict:
    if not can_use_community(db, viewer):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Community access denied.")
    ensure_platform_channels(db)
    profile = db.query(StudentProfile).filter(StudentProfile.user_id == viewer.id).one_or_none()
    institution = profile.institution if profile else None

    channels = (
        db.query(StudentCommunityChannel)
        .filter(StudentCommunityChannel.is_archived.is_(False))
        .order_by(StudentCommunityChannel.kind, StudentCommunityChannel.name)
        .all()
    )
    memberships = _membership_map(db, viewer.id)

    visible: list[StudentCommunityChannel] = []
    for channel in channels:
        if channel.kind in ("general", "specialty"):
            visible.append(channel)
            continue
        if channel.id in memberships:
            visible.append(channel)

    for channel in visible:
        if channel.join_policy == "open" and channel.id not in memberships:
            memberships[channel.id] = _add_member(db, channel.id, viewer.id, ROLE_MEMBER)

    general = []
    study = []
    groups = []
    for channel in visible:
        joined = channel.id in memberships
        my_role = _viewer_role(memberships, channel.id) if joined else None
        payload = serialize_channel(
            channel,
            joined=joined,
            institution_hint=institution if channel.kind == "general" else None,
            my_role=my_role,
            include_invite_code=True,
        )
        if channel.kind == "general":
            general.append(payload)
        elif channel.kind == "specialty":
            study.append(payload)
        else:
            groups.append(payload)

    return {
        "general": general,
        "study_specialties": study,
        "private_groups": groups,
        "default_slug": "general",
    }


def list_channel_messages(
    db: Session,
    viewer: User,
    slug: str,
    limit: int = 100,
    before_id: str | None = None,
) -> dict:
    channel = authorize_channel_message(db, viewer, slug)
    capped = min(max(limit, 1), 100)
    query = db.query(StudentChatMessage).filter(StudentChatMessage.channel_id == channel.id)
    if before_id:
        try:
            cursor = UUID(str(before_id))
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid before_id") from exc
        anchor = db.query(StudentChatMessage).filter(StudentChatMessage.id == cursor).one_or_none()
        if anchor and anchor.channel_id == channel.id:
            query = query.filter(
                (StudentChatMessage.created_at < anchor.created_at)
                | (
                    (StudentChatMessage.created_at == anchor.created_at)
                    & (StudentChatMessage.id < anchor.id)
                )
            )
    rows = query.order_by(StudentChatMessage.created_at.desc(), StudentChatMessage.id.desc()).limit(capped).all()
    cards = community_authors_for(db, [row.author_user_id for row in rows])
    saved = _saved_ids(db, viewer.id, [row.id for row in rows])
    attachments = attachments_by_message(db, rows)
    replies = replies_by_message(db, rows)
    memberships = _membership_map(db, viewer.id)
    my_role = _viewer_role(memberships, channel.id)
    from modules.student.community_moderation import hidden_targets
    from modules.student.social_service import blocked_ids_for
    blocked_authors, hidden_messages = hidden_targets(db, viewer.id)
    blocked_authors = set(blocked_authors) | blocked_ids_for(db, viewer.id)
    messages = []
    for row in reversed(rows):
        author_id = _as_uuid(row.author_user_id)
        message_id = _as_uuid(row.id)
        if author_id in blocked_authors or message_id in hidden_messages:
            continue
        card = cards.get(author_id)
        if card is None:
            continue
        messages.append(
            serialize_room_message(
                row,
                card,
                attachments.get(row.id, []),
                saved=message_id in saved,
                channel_slug=channel.slug,
                reply_to=replies.get(row.id),
            )
        )
    return {
        "channel": serialize_channel(
            channel,
            joined=True,
            my_role=my_role,
            include_invite_code=True,
        ),
        "messages": messages,
        "next_before_id": str(rows[-1].id) if rows else None,
    }


def channel_message_topic(channel: StudentCommunityChannel) -> str | None:
    if channel.kind == "specialty" and channel.specialty_tag in STUDY_TOPICS:
        return channel.specialty_tag
    return None


def post_channel_message(
    db: Session,
    author: User,
    slug: str,
    body: str | None,
    file_bytes: bytes | None,
    filename: str | None,
    content_type: str | None,
    *,
    upload_files: list[CommunityUpload] | None = None,
    client_message_id: UUID | None = None,
    reply_to_id: UUID | None = None,
) -> dict:
    channel = authorize_channel_message(db, author, slug)
    author_id, channel_id, channel_slug = author.id, channel.id, channel.slug
    card = community_authors_for(db, [author_id]).get(author_id)
    if card is None:
        raise HTTPException(403, "Community author profile not available.")

    def replay() -> dict | None:
        if client_message_id is None:
            return None
        existing = db.query(StudentChatMessage).filter_by(
            author_user_id=author_id, channel_id=channel_id, client_message_id=client_message_id,
        ).one_or_none()
        if existing is None:
            return None
        return serialize_room_message(
            existing, card, attachments_by_message(db, [existing]).get(existing.id, []),
            saved=existing.id in _saved_ids(db, author_id, [existing.id]), channel_slug=channel_slug,
            reply_to=replies_by_message(db, [existing]).get(existing.id),
        )

    if (existing := replay()) is not None:
        return existing

    files = list(upload_files or ())
    if file_bytes is not None:
        files.insert(0, CommunityUpload(file_bytes, filename or "", content_type))
    legacy_slot = (
        file_bytes is not None and len(files) == 1 and Path(filename or "").suffix.lower() in LEGACY_EXTENSIONS
    )
    text = (body or "").strip()
    if len(text) > MAX_BODY_CHARS:
        raise HTTPException(400, f"Message must be {MAX_BODY_CHARS} characters or fewer.")
    if not text and not files:
        raise HTTPException(400, "Write a message or attach a file.")
    validated = validate_room_uploads(files)
    from modules.student.community_moderation import enforce_restrictions, moderate_channel_content
    enforce_restrictions(db, author_id, channel_id, operation="send")
    moderate_channel_content(
        db, author_id, channel_id, text,
        [(item.filename, item.content_type or "application/octet-stream", item.data) for item in files],
        attempt_id=client_message_id,
    )
    if reply_to_id is not None:
        original = db.query(StudentChatMessage.id).filter_by(
            id=reply_to_id, channel_id=channel_id,
        ).with_for_update(read=True, key_share=True).one_or_none()
        if original is None:
            raise HTTPException(404, "Reply message not found.")
    message = StudentChatMessage(
        author_user_id=author_id,
        channel_id=channel_id,
        body=text or None,
        topic=channel_message_topic(channel),
        client_message_id=client_message_id,
        reply_to_id=reply_to_id,
    )
    try:
        db.add(message)
        # Reserve the (room, author, client ID) before writing any objects. A concurrent
        # sender waits on the unique index, then loads the committed winner on conflict.
        db.flush()
    except IntegrityError:
        db.rollback()
        if (existing := replay()) is not None:
            return existing
        raise

    stored = []
    attachments = []
    try:
        for position, (file, metadata) in enumerate(zip(files, validated)):
            media = store_validated_student_media(
                file.data, metadata, author_id=str(author_id), s3_prefix=S3_PREFIX, upload_dir=None,
            )
            stored.append(media)
            if legacy_slot and media.kind in LEGACY_ATTACHMENT_KINDS:
                message.attachment_kind = media.kind
                message.original_filename = media.filename
                message.content_type = media.content_type
                message.byte_size = media.byte_size
                message.storage_backend = media.storage_backend
                message.storage_key = media.storage_key
            else:
                attachment = StudentChatAttachment(
                    message_id=message.id, position=position, kind=media.kind, filename=media.filename,
                    content_type=media.content_type, byte_size=media.byte_size,
                    storage_backend=media.storage_backend, storage_key=media.storage_key,
                )
                db.add(attachment)
                attachments.append(attachment)
        db.flush()
        payload = serialize_room_message(
            message, card, attachments, saved=False, channel_slug=channel_slug,
            reply_to=replies_by_message(db, [message]).get(message.id),
        )
    except Exception as exc:
        db.rollback()
        for media in stored:
            try:
                discard_uncommitted_student_media(media, s3_prefix=S3_PREFIX, upload_dir=None)
            except Exception:
                log.exception("Failed to discard an uncommitted community attachment")
        if isinstance(exc, OSError):
            raise HTTPException(503, "Attachment storage is temporarily unavailable.") from exc
        raise

    # Do not discard objects after commit is attempted: a lost DB response can mean
    # the transaction committed. Retrying with the same client ID resolves that case.
    db.commit()
    publish_room_change(channel_id)
    return payload


def open_channel_attachment(
    db: Session, viewer: User, slug: str, message_id: str, attachment_id: UUID,
) -> tuple[bytes, str, str]:
    channel = _channel_by_slug(db, slug)
    require_channel_member(db, channel, viewer)
    message = _message_or_404(db, message_id)
    if message.channel_id != channel.id:
        raise HTTPException(404, "Attachment not found.")
    if (
        attachment_id == message.id
        and message.attachment_kind in LEGACY_ATTACHMENT_KINDS
        and message.storage_key
    ):
        return (
            read_room_media(message),
            message.content_type or "application/octet-stream",
            message.original_filename or "attachment",
        )
    attachment = db.query(StudentChatAttachment).filter_by(id=attachment_id, message_id=message.id).one_or_none()
    if attachment is None:
        raise HTTPException(404, "Attachment not found.")
    return read_room_media(attachment), attachment.content_type, attachment.filename


def create_specialty_channel(db: Session, creator: User, *, name: str) -> dict:
    if not can_use_community(db, creator):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Community access denied.")
    title = (name or "").strip()
    if len(title) < 2 or len(title) > 120:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Specialty name must be between 2 and 120 characters.",
        )
    existing = (
        db.query(StudentCommunityChannel)
        .filter(
            StudentCommunityChannel.kind == "specialty",
            StudentCommunityChannel.is_archived.is_(False),
            func.lower(StudentCommunityChannel.name) == title.lower(),
        )
        .first()
    )
    if existing is not None:
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="A specialty room with that name already exists.",
        )
    channel = StudentCommunityChannel(
        kind="specialty",
        slug=_slugify(title),
        name=title,
        specialty_tag=None,
        join_policy="open",
        created_by_user_id=creator.id,
    )
    db.add(channel)
    db.commit()
    db.refresh(channel)
    _add_member(db, channel.id, creator.id, ROLE_OWNER)
    return serialize_channel(channel, joined=True, my_role=ROLE_OWNER)


def remove_specialty_channel(db: Session, actor: User, slug: str) -> dict:
    if not can_use_community(db, actor):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Community access denied.")
    channel = _channel_by_slug(db, slug)
    if channel.kind != "specialty":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Only study specialty rooms can be removed here.",
        )
    if channel.created_by_user_id == actor.id:
        channel.is_archived = True
        db.commit()
        return {"deleted": True, "archived": True, "slug": channel.slug}
    return {"deleted": True, "archived": False, "slug": channel.slug}


def create_private_group(
    db: Session,
    creator: User,
    *,
    name: str,
    specialty_tag: str | None,
    institution_label: str | None,
    join_policy: str = "invite",
) -> dict:
    if creator.user_type != "student":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Only students can create study groups.",
        )
    title = (name or "").strip()
    if len(title) < 3 or len(title) > 120:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Group name must be 3–120 characters.")
    policy = (join_policy or "invite").strip().lower()
    if policy not in ("invite", "request", "open"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid join policy.")
    if specialty_tag and specialty_tag not in STUDY_TOPICS:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unknown specialty tag.")

    count = (
        db.query(func.count(StudentCommunityChannel.id))
        .filter(
            StudentCommunityChannel.kind == "private_group",
            StudentCommunityChannel.created_by_user_id == creator.id,
            StudentCommunityChannel.is_archived.is_(False),
        )
        .scalar()
        or 0
    )
    if count >= MAX_GROUPS_PER_STUDENT:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"You can own at most {MAX_GROUPS_PER_STUDENT} groups.",
        )

    invite = _new_invite_code() if policy == "invite" else None
    channel = StudentCommunityChannel(
        id=uuid4(),
        kind="private_group",
        slug=_slugify(title),
        name=title,
        specialty_tag=specialty_tag,
        institution_label=(institution_label or "").strip() or None,
        join_policy=policy,
        invite_code=invite,
        created_by_user_id=creator.id,
    )
    db.add(channel)
    db.flush()
    _add_member(db, channel.id, creator.id, ROLE_OWNER)
    db.refresh(channel)
    return serialize_channel(
        channel,
        joined=True,
        my_role=ROLE_OWNER,
        include_invite_code=True,
    )


def join_channel(
    db: Session,
    user: User,
    slug: str,
    invite_code: str | None = None,
) -> dict:
    if not can_use_community(db, user):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Community access denied.")
    channel = _channel_by_slug(db, slug)
    policy = (channel.join_policy or "open").lower()
    if policy == "open":
        _add_member(db, channel.id, user.id, ROLE_MEMBER)
    elif policy == "invite":
        code = (invite_code or "").strip()
        if not code or code != (channel.invite_code or ""):
            raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Invalid invite code.")
        _add_member(db, channel.id, user.id, ROLE_MEMBER)
    elif policy == "request":
        existing = get_membership(db, channel.id, user.id)
        if existing and existing.status == "active":
            pass
        elif existing and existing.status == "pending":
            pass
        else:
            row = StudentChannelMember(
                channel_id=channel.id,
                user_id=user.id,
                role=ROLE_MEMBER,
                status="pending",
            )
            db.add(row)
            db.commit()
        memberships = _membership_map(db, user.id)
        role = _viewer_role(memberships, channel.id)
        payload = serialize_channel(
            channel,
            joined=role is not None,
            my_role=role,
            include_invite_code=True,
        )
        if not role:
            payload["join_status"] = "pending"
        return payload
    else:
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="This group requires an owner invitation.",
        )
    memberships = _membership_map(db, user.id)
    return serialize_channel(
        channel,
        joined=True,
        my_role=_viewer_role(memberships, channel.id),
        include_invite_code=True,
    )


def list_pending_join_requests(db: Session, actor: User, slug: str) -> dict:
    channel = _channel_by_slug(db, slug)
    require_min_role(db, channel, actor, ROLE_MODERATOR)
    rows = (
        db.query(StudentChannelMember)
        .filter(
            StudentChannelMember.channel_id == channel.id,
            StudentChannelMember.status == "pending",
        )
        .all()
    )
    return {
        "requests": [
            {"user_id": str(row.user_id), "requested_at": row.joined_at.isoformat() if row.joined_at else None}
            for row in rows
        ]
    }


def approve_join_request(db: Session, actor: User, slug: str, user_id: str) -> dict:
    channel = _channel_by_slug(db, slug)
    require_min_role(db, channel, actor, ROLE_MODERATOR)
    try:
        uid = UUID(str(user_id))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Request not found") from exc
    membership = get_membership(db, channel.id, uid)
    if membership is None or membership.status != "pending":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Request not found")
    membership.status = "active"
    db.commit()
    return {"user_id": str(uid), "status": "active"}


def reject_join_request(db: Session, actor: User, slug: str, user_id: str) -> dict:
    channel = _channel_by_slug(db, slug)
    require_min_role(db, channel, actor, ROLE_MODERATOR)
    try:
        uid = UUID(str(user_id))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Request not found") from exc
    membership = get_membership(db, channel.id, uid)
    if membership is None or membership.status != "pending":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Request not found")
    db.delete(membership)
    db.commit()
    return {"user_id": str(uid), "status": "rejected"}


def list_my_join_requests(db: Session, actor: User) -> dict:
    if not can_use_community(db, actor):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Community access denied.")

    mod_channel_ids = [
        row.channel_id
        for row in db.query(StudentChannelMember)
        .filter(
            StudentChannelMember.user_id == actor.id,
            StudentChannelMember.status == "active",
            StudentChannelMember.role.in_([ROLE_OWNER, ROLE_MODERATOR]),
        )
        .all()
    ]

    incoming_rows = (
        db.query(StudentChannelMember, StudentCommunityChannel)
        .join(StudentCommunityChannel, StudentCommunityChannel.id == StudentChannelMember.channel_id)
        .filter(
            StudentChannelMember.channel_id.in_(mod_channel_ids),
            StudentChannelMember.status == "pending",
            StudentCommunityChannel.is_archived.is_(False),
        )
        .order_by(StudentChannelMember.joined_at.desc())
        .all()
        if mod_channel_ids
        else []
    )
    requester_cards = community_authors_for(
        db, [member.user_id for member, _ch in incoming_rows]
    )
    incoming = []
    for member, ch in incoming_rows:
        card = requester_cards.get(_as_uuid(member.user_id))
        incoming.append(
            {
                "channel_id": str(ch.id),
                "channel_slug": ch.slug,
                "channel_name": ch.name,
                "user_id": str(member.user_id),
                "requester_name": card["full_name"] if card else "Student",
                "requester_institution": card["institution"] if card else None,
                "requested_at": member.joined_at.isoformat() if member.joined_at else None,
            }
        )

    outgoing_rows = (
        db.query(StudentChannelMember, StudentCommunityChannel)
        .join(StudentCommunityChannel, StudentCommunityChannel.id == StudentChannelMember.channel_id)
        .filter(
            StudentChannelMember.user_id == actor.id,
            StudentChannelMember.status == "pending",
            StudentCommunityChannel.is_archived.is_(False),
        )
        .order_by(StudentChannelMember.joined_at.desc())
        .all()
    )
    outgoing = [
        {
            "channel_id": str(ch.id),
            "channel_slug": ch.slug,
            "channel_name": ch.name,
            "requested_at": member.joined_at.isoformat() if member.joined_at else None,
        }
        for member, ch in outgoing_rows
    ]
    return {"incoming": incoming, "outgoing": outgoing}


def list_community_notifications(db: Session, actor: User, limit: int = 20) -> dict:
    if not can_use_community(db, actor):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Community access denied.")

    requests_data = list_my_join_requests(db, actor)
    notifications = [
        {
            "id": f"req:{item['channel_id']}:{item['user_id']}",
            "kind": "join_request",
            "title": f"{item['requester_name']} requested to join {item['channel_name']}",
            "subtitle": item.get("requester_institution") or "Pending approval",
            "channel_slug": item["channel_slug"],
            "channel_name": item["channel_name"],
            "created_at": item["requested_at"],
        }
        for item in requests_data["incoming"]
    ]

    memberships = _membership_map(db, actor.id)
    joined_ids = list(memberships.keys())
    if joined_ids:
        recent_rows = (
            db.query(StudentChatMessage, StudentCommunityChannel)
            .join(StudentCommunityChannel, StudentCommunityChannel.id == StudentChatMessage.channel_id)
            .filter(
                StudentChatMessage.channel_id.in_(joined_ids),
                StudentChatMessage.author_user_id != actor.id,
                StudentCommunityChannel.is_archived.is_(False),
            )
            .order_by(StudentChatMessage.created_at.desc())
            .limit(min(max(limit, 1), 30))
            .all()
        )
        authors = community_authors_for(db, [msg.author_user_id for msg, _ch in recent_rows])
        attachments = attachments_by_message(
            db, [msg for msg, _ in recent_rows if not msg.body and msg.attachment_kind == "none"],
        )
        for msg, ch in recent_rows:
            card = authors.get(_as_uuid(msg.author_user_id))
            if card is None:
                continue
            preview = (msg.body or "").strip()
            if not preview and (msg.attachment_kind or "none") != "none":
                preview = f"Shared {msg.original_filename or msg.attachment_kind}"
            if not preview and (files := attachments.get(msg.id)):
                preview = f"Shared {files[0].filename}" if len(files) == 1 else f"Shared {len(files)} attachments"
            notifications.append(
                {
                    "id": f"msg:{msg.id}",
                    "kind": "channel_message",
                    "title": f"{card['full_name']} posted in {ch.name}",
                    "subtitle": preview[:120],
                    "channel_slug": ch.slug,
                    "channel_name": ch.name,
                    "created_at": msg.created_at.isoformat() if msg.created_at else None,
                }
            )

    return {"notifications": notifications}


def invite_member(
    db: Session,
    actor: User,
    slug: str,
    target_user_id: str,
    role: str = ROLE_MEMBER,
) -> dict:
    channel = _channel_by_slug(db, slug)
    require_min_role(db, channel, actor, ROLE_MODERATOR)
    if role not in (ROLE_MEMBER, ROLE_MODERATOR):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid role for invite.")
    if role == ROLE_MODERATOR:
        require_min_role(db, channel, actor, ROLE_OWNER)
    try:
        uid = UUID(str(target_user_id))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found") from exc
    target = db.query(User).filter(User.id == uid, User.is_active.is_(True)).one_or_none()
    if target is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")
    if target.user_type == "student" or is_verified_faculty(db, target):
        pass
    else:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="User cannot join community.")
    if role == ROLE_MODERATOR and target.user_type != "doctor":
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Moderators must be verified doctors.",
        )
    if role == ROLE_MODERATOR and not is_verified_faculty(db, target):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Doctor is not verified.")
    _add_member(db, channel.id, target.id, role)
    return {"user_id": str(target.id), "role": role, "status": "active"}


def promote_member(
    db: Session,
    actor: User,
    slug: str,
    target_user_id: str,
    role: str,
) -> dict:
    channel = _channel_by_slug(db, slug)
    require_min_role(db, channel, actor, ROLE_OWNER)
    if role not in (ROLE_MEMBER, ROLE_MODERATOR, ROLE_OWNER):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid role.")
    if role == ROLE_OWNER:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Transfer ownership is not supported yet.")
    try:
        uid = UUID(str(target_user_id))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Member not found") from exc
    membership = get_membership(db, channel.id, uid)
    if membership is None or membership.status != "active":
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Member not found")
    if role == ROLE_MODERATOR:
        target_user = db.query(User).filter(User.id == uid).one_or_none()
        if target_user is None or not is_verified_faculty(db, target_user):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Moderators must be verified doctors.")
    membership.role = role
    db.commit()
    return {"user_id": str(uid), "role": role}


def delete_channel_message(db: Session, actor: User, slug: str, message_id: str) -> dict:
    channel = _channel_by_slug(db, slug)
    require_channel_member(db, channel, actor)
    message = _message_or_404(db, message_id)
    if message.channel_id != channel.id:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Message not found")
    actor_role = active_role(get_membership(db, channel.id, actor.id))
    is_author = _as_uuid(message.author_user_id) == actor.id
    can_mod = ROLE_RANK_MAP.get(actor_role or ROLE_MEMBER, 0) >= ROLE_RANK_MAP[ROLE_MODERATOR]
    if not is_author and not can_mod:
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Cannot delete this message.")
    channel_id = channel.id
    db.delete(message)
    db.commit()
    publish_room_change(channel_id)
    return {"deleted": True, "id": message_id}


def admin_create_channel(
    db: Session,
    *,
    kind: str,
    name: str,
    slug: str | None,
    specialty_tag: str | None,
    institution_label: str | None,
    join_policy: str,
    owner_user_id: str | None,
    invite_code: str | None = None,
    organization_id: str | None = None,
) -> dict:
    kind_norm = (kind or "").strip().lower()
    if kind_norm not in ("specialty", "private_group"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="kind must be specialty or private_group")
    title = (name or "").strip()
    if len(title) < 2:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Name is required.")
    final_slug = (slug or _slugify(title)).strip().lower()
    if db.query(StudentCommunityChannel).filter(StudentCommunityChannel.slug == final_slug).first():
        raise HTTPException(status_code=status.HTTP_409_CONFLICT, detail="Slug already exists.")
    policy = (join_policy or "invite").lower()
    if policy not in ("open", "invite", "request"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid join policy.")
    if specialty_tag and specialty_tag not in STUDY_TOPICS:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Unknown specialty tag.")
    code = invite_code or (_new_invite_code() if policy == "invite" else None)
    org_id = None
    if organization_id:
        try:
            org_id = UUID(str(organization_id))
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid organization_id") from exc
    channel = StudentCommunityChannel(
        id=uuid4(),
        kind=kind_norm,
        slug=final_slug,
        name=title,
        specialty_tag=specialty_tag,
        institution_label=institution_label,
        join_policy=policy,
        invite_code=code,
        organization_id=org_id,
    )
    db.add(channel)
    db.flush()
    if owner_user_id:
        try:
            oid = UUID(str(owner_user_id))
        except ValueError as exc:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid owner user id") from exc
        owner = db.query(User).filter(User.id == oid, User.is_active.is_(True)).one_or_none()
        if owner is None:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Owner not found")
        role = ROLE_OWNER if owner.user_type == "student" or is_verified_faculty(db, owner) else ROLE_MEMBER
        if role != ROLE_OWNER:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Owner must be student or verified doctor")
        _add_member(db, channel.id, owner.id, ROLE_OWNER)
    db.commit()
    db.refresh(channel)
    return serialize_channel(channel, joined=bool(owner_user_id), my_role=ROLE_OWNER if owner_user_id else None, include_invite_code=True)


def admin_assign_owner(db: Session, slug: str, owner_user_id: str) -> dict:
    channel = _channel_by_slug(db, slug)
    try:
        oid = UUID(str(owner_user_id))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid owner user id") from exc
    owner = db.query(User).filter(User.id == oid, User.is_active.is_(True)).one_or_none()
    if owner is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Owner not found")
    if owner.user_type not in ("student", "doctor"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid owner type.")
    if owner.user_type == "doctor" and not is_verified_faculty(db, owner):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Doctor is not verified.")
    for row in db.query(StudentChannelMember).filter(
        StudentChannelMember.channel_id == channel.id,
        StudentChannelMember.role == ROLE_OWNER,
        StudentChannelMember.status == "active",
    ):
        row.role = ROLE_MODERATOR
    _add_member(db, channel.id, owner.id, ROLE_OWNER)
    return serialize_channel(channel, joined=True, my_role=ROLE_OWNER, include_invite_code=True)


def faculty_create_cohort(
    db: Session,
    doctor: User,
    *,
    name: str,
    specialty_tag: str | None,
    institution_label: str | None,
) -> dict:
    if not is_verified_faculty(db, doctor):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Verified doctor required.")
    title = (name or "").strip()
    if len(title) < 3:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Cohort name must be at least 3 characters.")
    tag = specialty_tag if specialty_tag in STUDY_TOPICS else None
    channel = StudentCommunityChannel(
        id=uuid4(),
        kind="private_group",
        slug=_slugify(title),
        name=title,
        specialty_tag=tag,
        institution_label=(institution_label or "").strip() or None,
        join_policy="invite",
        invite_code=_new_invite_code(),
        created_by_user_id=doctor.id,
    )
    db.add(channel)
    db.flush()
    _add_member(db, channel.id, doctor.id, ROLE_OWNER)
    db.commit()
    db.refresh(channel)
    return serialize_channel(channel, joined=True, my_role=ROLE_OWNER, include_invite_code=True)


def submit_case_for_review(db: Session, user: User, slug: str, case_id: str) -> dict:
    from datetime import datetime

    channel = _channel_by_slug(db, slug)
    require_channel_member(db, channel, user)
    if user.user_type != "student":
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Only students submit cases for review.")
    try:
        cid = UUID(str(case_id))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Case not found") from exc
    case = (
        db.query(StudentClinicalCase)
        .filter(StudentClinicalCase.id == cid, StudentClinicalCase.owner_user_id == user.id)
        .one_or_none()
    )
    if case is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Case not found")
    existing = (
        db.query(StudentChannelCaseSubmission)
        .filter(
            StudentChannelCaseSubmission.channel_id == channel.id,
            StudentChannelCaseSubmission.case_id == case.id,
        )
        .one_or_none()
    )
    if existing:
        return {
            "id": str(existing.id),
            "case_id": str(case.id),
            "status": existing.status,
        }
    row = StudentChannelCaseSubmission(
        channel_id=channel.id,
        case_id=case.id,
        submitted_by_user_id=user.id,
        status="pending",
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    return {"id": str(row.id), "case_id": str(case.id), "status": row.status}


def list_case_submissions(
    db: Session,
    actor: User,
    slug: str,
    status_filter: str | None = None,
) -> dict:
    channel = _channel_by_slug(db, slug)
    require_min_role(db, channel, actor, ROLE_MODERATOR)
    query = db.query(StudentChannelCaseSubmission).filter(
        StudentChannelCaseSubmission.channel_id == channel.id
    )
    if status_filter:
        query = query.filter(StudentChannelCaseSubmission.status == status_filter.strip().lower())
    rows = query.order_by(StudentChannelCaseSubmission.created_at.desc()).limit(100).all()
    return {
        "submissions": [
            {
                "id": str(row.id),
                "case_id": str(row.case_id),
                "submitted_by_user_id": str(row.submitted_by_user_id),
                "status": row.status,
                "faculty_note": row.faculty_note,
                "created_at": row.created_at.isoformat() if row.created_at else None,
            }
            for row in rows
        ]
    }


def review_case_submission(
    db: Session,
    actor: User,
    slug: str,
    submission_id: str,
    *,
    status: str,
    faculty_note: str | None,
) -> dict:
    from datetime import datetime

    channel = _channel_by_slug(db, slug)
    require_min_role(db, channel, actor, ROLE_MODERATOR)
    st = (status or "").strip().lower()
    if st not in ("under_review", "reviewed"):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid review status.")
    try:
        sid = UUID(str(submission_id))
    except ValueError as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Submission not found") from exc
    row = (
        db.query(StudentChannelCaseSubmission)
        .filter(
            StudentChannelCaseSubmission.id == sid,
            StudentChannelCaseSubmission.channel_id == channel.id,
        )
        .one_or_none()
    )
    if row is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Submission not found")
    row.status = st
    row.faculty_note = (faculty_note or "").strip() or None
    row.reviewed_by_user_id = actor.id
    row.reviewed_at = datetime.utcnow()
    db.commit()
    return {"id": str(row.id), "status": row.status, "faculty_note": row.faculty_note}


def admin_list_channels(db: Session, *, include_archived: bool = False) -> dict:
    query = db.query(StudentCommunityChannel)
    if not include_archived:
        query = query.filter(StudentCommunityChannel.is_archived.is_(False))
    rows = query.order_by(StudentCommunityChannel.created_at.desc()).limit(500).all()
    return {
        "channels": [
            {
                "id": str(ch.id),
                "slug": ch.slug,
                "name": ch.name,
                "kind": ch.kind,
                "join_policy": ch.join_policy,
                "institution_label": ch.institution_label,
                "organization_id": str(ch.organization_id) if ch.organization_id else None,
                "is_archived": bool(ch.is_archived),
            }
            for ch in rows
        ]
    }


def admin_set_channel_archived(db: Session, slug: str, archived: bool) -> dict:
    channel = (
        db.query(StudentCommunityChannel)
        .filter(StudentCommunityChannel.slug == slug.strip().lower())
        .one_or_none()
    )
    if channel is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Channel not found")
    channel.is_archived = bool(archived)
    db.commit()
    return {"slug": channel.slug, "is_archived": channel.is_archived}