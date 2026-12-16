"""Authenticated moderation invalidation sockets for students and admins."""

from __future__ import annotations

import asyncio
import logging
import os
from datetime import datetime, timedelta, timezone
from uuid import UUID

from fastapi import APIRouter, Depends, WebSocket, WebSocketDisconnect
from redis.asyncio import Redis
from redis.exceptions import RedisError
from sqlalchemy import select
from starlette.concurrency import run_in_threadpool

from src.auth.security import get_current_user
from src.auth.server_session import AuthSession, SESSION_COOKIE, hash_session_token, idle_minutes_for
from src.database.connection import SessionLocal
from src.database.models import User
from modules.student.community_moderation import moderation_topic, reviewer_rank
from modules.student.community_rbac import can_use_community

router = APIRouter(tags=["community-moderation-realtime"])
log = logging.getLogger(__name__)


def _session_user(websocket: WebSocket) -> tuple[User, str] | None:
    token = websocket.cookies.get(SESSION_COOKIE)
    if not token:
        return None
    token_hash = hash_session_token(token)
    now = datetime.now(timezone.utc)
    with SessionLocal() as db:
        live = select(AuthSession).where(AuthSession.token_hash == token_hash, AuthSession.expires_at > now)
        row = db.scalars(live).first()
        if row is None:
            return None
        user = db.get(User, row.user_id)
        if user is None or not user.is_active:
            return None
        idle = idle_minutes_for(user.user_type)
        if idle is not None and row.last_seen_at <= now - timedelta(minutes=idle):
            return None
        db.expunge(user)
        return user, token_hash


async def _stream(websocket: WebSocket, topic: str, still_ok) -> None:
    await websocket.accept()
    url = os.getenv("REDIS_URL", "").strip() or "redis://127.0.0.1:6379"
    try:
        async with Redis.from_url(url, decode_responses=True, socket_connect_timeout=1) as redis, redis.pubsub() as sub:
            await sub.subscribe(topic)
            await websocket.send_json({"type": "moderation.ready"})
            while True:
                if not await run_in_threadpool(still_ok):
                    await websocket.close(code=4403)
                    return
                try:
                    message = await asyncio.wait_for(sub.get_message(ignore_subscribe_messages=True, timeout=15.0), timeout=16.0)
                except asyncio.TimeoutError:
                    await websocket.send_json({"type": "moderation.heartbeat"})
                    continue
                if message and message.get("type") == "message" and message.get("data") == "changed":
                    await websocket.send_json({"type": "moderation.changed"})
    except (RedisError, WebSocketDisconnect, ValueError):
        log.debug("Moderation socket interrupted", exc_info=True)
    finally:
        try:
            await websocket.close()
        except Exception:
            pass


@router.websocket("/api/student/community/moderation/ws")
async def student_moderation_ws(websocket: WebSocket):
    auth = await run_in_threadpool(_session_user, websocket)
    if auth is None:
        await websocket.close(code=4401)
        return
    user, _ = auth

    def still_ok() -> bool:
        with SessionLocal() as db:
            live = db.get(User, user.id)
            return bool(live and live.is_active and can_use_community(db, live))

    if not await run_in_threadpool(still_ok):
        await websocket.close(code=4403)
        return
    await _stream(websocket, moderation_topic(user.id), still_ok)


@router.websocket("/api/admin/community-moderation/ws")
async def admin_moderation_ws(websocket: WebSocket):
    auth = await run_in_threadpool(_session_user, websocket)
    if auth is None:
        await websocket.close(code=4401)
        return
    user, _ = auth

    def still_ok() -> bool:
        with SessionLocal() as db:
            live = db.get(User, user.id)
            return bool(live and live.is_active and live.user_type == "admin" and reviewer_rank(db, live) >= 1)

    if not await run_in_threadpool(still_ok):
        await websocket.close(code=4403)
        return
    await _stream(websocket, moderation_topic("admin"), still_ok)
