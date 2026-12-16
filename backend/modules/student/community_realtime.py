"""Room-scoped invalidation stream; message data stays in the authorized REST API."""

from __future__ import annotations

import logging
import os
from collections.abc import AsyncIterator
from datetime import datetime, timedelta, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.responses import StreamingResponse
from redis.asyncio import Redis
from redis.exceptions import RedisError
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from starlette.concurrency import run_in_threadpool

from src.auth.security import get_current_user
from src.auth.server_session import AuthSession, SESSION_COOKIE, hash_session_token, idle_minutes_for
from src.database.connection import SessionLocal
from src.database.models import User
from modules.student.community_rbac import can_use_community, require_channel_member
from modules.student.models import StudentCommunityChannel
from src.services import platform_cache

router = APIRouter(prefix="/api/student/community", tags=["student-community"])
log = logging.getLogger(__name__)
HEARTBEAT_SECONDS = 12


def _topic(channel_id: UUID | str) -> str:
    return platform_cache.cache_key("student-community", "room", channel_id)


def publish_room_change(channel_id: UUID | str) -> None:
    """Notify subscribers after commit, without making Redis a write dependency."""
    try:
        client = platform_cache.redis_client()
        if client is not None:
            client.publish(_topic(channel_id), "changed")
    except (RedisError, ValueError):
        log.warning("Could not publish a community room change", exc_info=True)


def _admit(slug: str, user: User) -> UUID:
    with SessionLocal() as db:
        channel = db.scalar(
            select(StudentCommunityChannel).where(
                StudentCommunityChannel.slug == slug.strip().lower(),
                StudentCommunityChannel.is_archived.is_(False),
            )
        )
        if channel is None:
            raise HTTPException(404, "Channel not found.")
        if not can_use_community(db, user):
            raise HTTPException(403, "Community access denied.")
        require_channel_member(db, channel, user)
        return channel.id


def _still_authorized(channel_id: UUID, user_id: UUID, token_hash: str) -> bool:
    now = datetime.now(timezone.utc)
    with SessionLocal() as db:
        user = db.get(User, user_id)
        if user is None or not can_use_community(db, user):
            return False
        live = select(AuthSession.token_hash).where(
            AuthSession.token_hash == token_hash,
            AuthSession.user_id == user_id,
            AuthSession.expires_at > now,
        )
        idle = idle_minutes_for(user.user_type)
        if idle is not None:
            live = live.where(AuthSession.last_seen_at > now - timedelta(minutes=idle))
        if db.scalar(live) is None:
            return False
        channel = db.get(StudentCommunityChannel, channel_id)
        if channel is None:
            return False
        try:
            require_channel_member(db, channel, user)
        except HTTPException:
            return False
        return True


async def _room_stream(channel_id: UUID, user_id: UUID, token_hash: str) -> AsyncIterator[str]:
    # Native EventSource will reconnect; room polling remains available when Redis is down.
    yield "retry: 5000\n\n"
    url = os.getenv("REDIS_URL", "").strip() or "redis://127.0.0.1:6379"
    try:
        async with (
            Redis.from_url(url, decode_responses=True, socket_connect_timeout=1) as redis,
            redis.pubsub() as subscription,
        ):
            await subscription.subscribe(_topic(channel_id))
            while True:
                message = await subscription.get_message(timeout=HEARTBEAT_SECONDS)
                if not await run_in_threadpool(_still_authorized, channel_id, user_id, token_hash):
                    yield "event: room.unavailable\ndata: {}\n\n"
                    return
                if message is None:
                    yield ": heartbeat\n\n"
                elif message["type"] == "subscribe":
                    # Reconcile a missed invalidation during initial connection or reconnect.
                    yield "event: room.ready\ndata: {}\n\n"
                elif message["type"] == "message" and message["data"] == "changed":
                    yield "event: room.changed\ndata: {}\n\n"
    except (RedisError, SQLAlchemyError, ValueError):
        log.debug("Community event stream interrupted; clients can reconnect", exc_info=True)


@router.get("/channels/{slug}/events", response_class=StreamingResponse)
async def community_room_events(
    slug: str, request: Request, user: User = Depends(get_current_user),
) -> StreamingResponse:
    token = request.cookies.get(SESSION_COOKIE)
    if not token:
        raise HTTPException(401, "Not authenticated")
    channel_id = await run_in_threadpool(_admit, slug, user)
    return StreamingResponse(
        _room_stream(channel_id, user.id, hash_session_token(token)),
        media_type="text/event-stream",
        headers={"Cache-Control": "private, no-store, no-transform", "X-Accel-Buffering": "no"},
    )
