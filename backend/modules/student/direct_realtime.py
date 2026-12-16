"""Student DM notifications. Message contents and access remain in the REST API."""

from __future__ import annotations

import asyncio
import json
import logging
import os
import re
import time
from datetime import datetime, timedelta, timezone
from secrets import token_urlsafe
from uuid import UUID, uuid4

from fastapi import (
    APIRouter,
    Depends,
    HTTPException,
    Request,
    Response,
    WebSocket,
    WebSocketDisconnect,
)
from redis.asyncio import Redis
from redis.asyncio.client import PubSub
from redis.exceptions import RedisError
from sqlalchemy import case, or_, select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session
from starlette.concurrency import run_in_threadpool

from src.auth.server_session import AuthSession, SESSION_COOKIE, hash_session_token, idle_minutes_for
from src.database.connection import SessionLocal, get_db
from src.database.models import StudentProfile, User
from modules.student.deps import require_student
from modules.student.models import StudentDirectPresence, StudentDirectThread
from src.services import platform_cache

router = APIRouter()
logger = logging.getLogger(__name__)

PRESENCE_GRACE_SECONDS = 28
_HEARTBEAT_SECONDS = 9
_PRESENCE_MIN_UPDATE_SECONDS = 6  # Coalesce writes from multiple tabs/workers.
_TICKET_SECONDS = 30
_TICKET_FORMAT = re.compile(r"[A-Za-z0-9_-]{43}")
_TYPING_SECONDS = 5
_INPUT_BURST = 12
_INPUT_PER_SECOND = 4
_MAX_FRAME_CHARS = 512
_FORWARDED_EVENTS = {"dm.changed", "dm.presence", "dm.typing"}

# One short lease per socket; change notification and lease update are ordered
# by Redis, so an older tab cannot clear another tab's newer typing signal.
_TYPING_SCRIPT = """
local clock = redis.call('TIME')
local now = tonumber(clock[1]) * 1000 + math.floor(tonumber(clock[2]) / 1000)
local lease = tonumber(ARGV[3])
local removed = 0
if ARGV[2] == '0' then
    removed = redis.call('ZREM', KEYS[1], ARGV[1])
end
redis.call('ZREMRANGEBYSCORE', KEYS[1], '-inf', now)
if ARGV[2] == '1' then
    redis.call('ZADD', KEYS[1], now + lease, ARGV[1])
    redis.call('PEXPIRE', KEYS[1], lease * 2)
    redis.call('PUBLISH', ARGV[4], ARGV[5])
elseif removed == 1 and redis.call('ZCARD', KEYS[1]) == 0 then
    redis.call('PUBLISH', ARGV[4], ARGV[5])
end
return 1
"""


class _SocketClose(Exception):
    def __init__(self, code: int, reason: str) -> None:
        self.code = code
        self.reason = reason


def _channel(user_id: object) -> str:
    return platform_cache.cache_key("student-dm", "user", user_id)


def _ticket_key(ticket: str) -> str:
    return platform_cache.cache_key("student-dm", "ticket", ticket)


def _encode(event: str, **fields: object) -> str:
    return json.dumps({"event": event, **fields}, separators=(",", ":"))


def _active_students():
    return (
        select(User.id)
        .join(StudentProfile, StudentProfile.user_id == User.id)
        .where(User.user_type == "student", User.is_active.is_(True))
    )


def _has_access(db: Session, user_id: UUID) -> bool:
    return db.scalar(_active_students().where(User.id == user_id)) is not None


def _session_live(db: Session, user_id: UUID, session_hash: str) -> bool:
    now = datetime.now(timezone.utc)
    session = select(AuthSession.token_hash).where(
        AuthSession.token_hash == session_hash, AuthSession.user_id == user_id, AuthSession.expires_at > now,
    )
    idle = idle_minutes_for("student")
    if idle is not None:
        session = session.where(AuthSession.last_seen_at > now - timedelta(minutes=idle))
    return db.scalar(session) is not None


def _check_access(user_id: UUID, session_hash: str) -> bool:
    with SessionLocal() as db:
        return _has_access(db, user_id) and _session_live(db, user_id, session_hash)


def _threads_with_peers(user_id: UUID):
    thread = StudentDirectThread
    peer_id = case(
        (thread.participant_low == user_id, thread.participant_high),
        else_=thread.participant_low,
    )
    return select(thread.id, peer_id).where(
        or_(thread.participant_low == user_id, thread.participant_high == user_id),
        peer_id.in_(_active_students()),
    )


def _typing_peer(user_id: UUID, thread_id: UUID, session_hash: str) -> UUID | None:
    with SessionLocal() as db:
        if not _session_live(db, user_id, session_hash):
            return None
        row = db.execute(
            _threads_with_peers(user_id).where(
                StudentDirectThread.id == thread_id,
                _active_students().where(User.id == user_id).exists(),
            )
        ).one_or_none()
        return row[1] if row is not None else None


def _write_presence(user_id: UUID, session_hash: str) -> list[tuple[UUID, str]] | None:
    """Revalidate the account and return committed heartbeats for its DM peers."""
    with SessionLocal() as db:
        if not _has_access(db, user_id) or not _session_live(db, user_id, session_hash):
            return None

        seen = datetime.now(timezone.utc).replace(tzinfo=None)
        presence = StudentDirectPresence.__table__
        stmt = insert(presence).values(user_id=user_id, last_seen_at=seen)
        updated = db.execute(
            stmt.on_conflict_do_update(
                index_elements=[presence.c.user_id],
                set_={"last_seen_at": stmt.excluded.last_seen_at},
                where=presence.c.last_seen_at
                <= seen - timedelta(seconds=_PRESENCE_MIN_UPDATE_SECONDS),
            ).returning(presence.c.last_seen_at)
        ).scalar_one_or_none()
        if updated is None:
            return []

        peers = list(db.execute(_threads_with_peers(user_id)))
        db.commit()
    seen_utc = updated.replace(tzinfo=timezone.utc)
    return [
        (
            peer_id,
            _encode(
                "dm.presence",
                thread_id=str(thread_id),
                user_id=str(user_id),
                active=True,
                last_seen_at=seen_utc.isoformat(),
                presence_expires_at=(
                    seen_utc + timedelta(seconds=PRESENCE_GRACE_SECONDS)
                ).isoformat(),
            ),
        )
        for thread_id, peer_id in peers
    ]


def publish_change(
    thread_id: object, participant_low: object, participant_high: object
) -> None:
    """Best-effort invalidation for the canonical participants of a committed DM write."""
    try:
        client = platform_cache.redis_client()
        if client is None:
            return
        payload = _encode("dm.changed", thread_id=str(thread_id))
        with client.pipeline(transaction=False) as pipeline:
            pipeline.publish(_channel(participant_low), payload)
            pipeline.publish(_channel(participant_high), payload)
            pipeline.execute()
    except (RedisError, ValueError):
        logger.warning("Could not publish student DM change", exc_info=True)


@router.post("/messages/realtime/ticket")
def create_realtime_ticket(
    request: Request,
    response: Response,
    current_user: User = Depends(require_student),
    db: Session = Depends(get_db),
) -> dict[str, str | int]:
    session_token = request.cookies.get(SESSION_COOKIE)
    if not session_token or not _has_access(db, current_user.id):
        raise HTTPException(status_code=403, detail="Student access only")
    admission = json.dumps([str(current_user.id), hash_session_token(session_token)])
    response.headers["Cache-Control"] = "no-store"
    try:
        client = platform_cache.redis_client()
        ticket = token_urlsafe(32)
        if client is not None and client.set(
            _ticket_key(ticket), admission, ex=_TICKET_SECONDS, nx=True
        ):
            return {"ticket": ticket, "expires_in": _TICKET_SECONDS}
    except (RedisError, ValueError):
        logger.warning("Could not issue student DM ticket", exc_info=True)
    raise HTTPException(status_code=503, detail="DM realtime service unavailable")


def _consume_ticket(ticket: str) -> tuple[UUID, str] | None:
    if not _TICKET_FORMAT.fullmatch(ticket):
        return None
    client = platform_cache.redis_client()
    if client is None:
        raise _SocketClose(1013, "DM realtime service unavailable")
    raw = client.getdel(_ticket_key(ticket))
    try:
        if raw:
            user_id, session_hash = json.loads(raw)
            if isinstance(session_hash, str) and len(session_hash) == 64:
                return UUID(user_id), session_hash
        return None
    except (ValueError, TypeError):
        return None


async def _heartbeat(
    redis: Redis, user_id: UUID, session_hash: str, receive_stopped: asyncio.Event
) -> None:
    while not receive_stopped.is_set():
        events = await run_in_threadpool(_write_presence, user_id, session_hash)
        if receive_stopped.is_set():
            return
        if events is None:
            raise _SocketClose(4403, "Student access no longer allowed")
        if events:
            async with redis.pipeline(transaction=False) as pipeline:
                for peer_id, payload in events:
                    pipeline.publish(_channel(peer_id), payload)
                await pipeline.execute()
        await asyncio.sleep(_HEARTBEAT_SECONDS)


async def _forward_events(websocket: WebSocket, pubsub: PubSub) -> None:
    while True:
        message = await pubsub.get_message(ignore_subscribe_messages=True, timeout=1.0)
        if not message or message["type"] != "message":
            continue
        try:
            payload = json.loads(message["data"])
            if (
                not isinstance(payload, dict)
                or payload.get("event") not in _FORWARDED_EVENTS
            ):
                continue
        except (ValueError, TypeError):
            continue
        await asyncio.wait_for(websocket.send_json(payload), timeout=5)


def _parse_typing(text: str) -> tuple[UUID, bool] | None:
    try:
        payload = json.loads(text)
        if (
            not isinstance(payload, dict)
            or payload.get("event") != "dm.typing"
            or not isinstance(payload.get("active"), bool)
            or not isinstance(payload.get("thread_id"), str)
        ):
            return None
        return UUID(payload["thread_id"]), payload["active"]
    except ValueError:
        return None


async def _receive_typing(
    websocket: WebSocket, redis: Redis, user_id: UUID, session_hash: str, receive_stopped: asyncio.Event
) -> None:
    socket_id = uuid4().hex
    typing_thread: UUID | None = None
    deadline = 0.0
    tokens = float(_INPUT_BURST)
    last_frame = time.monotonic()

    async def publish_typing(thread_id: UUID, peer_id: UUID, active: bool) -> None:
        await redis.eval(
            _TYPING_SCRIPT,
            1,
            platform_cache.cache_key("student-dm", "typing", thread_id, user_id),
            socket_id,
            int(active),
            _TYPING_SECONDS * 1000,
            _channel(peer_id),
            _encode(
                "dm.typing",
                thread_id=str(thread_id),
                user_id=str(user_id),
                active=active,
            ),
        )

    async def stop_typing() -> None:
        nonlocal typing_thread
        thread_id, typing_thread = typing_thread, None
        if thread_id is not None:
            # Recheck the canonical pair even for expiry or disconnect.
            peer_id = await run_in_threadpool(_typing_peer, user_id, thread_id, session_hash)
            if peer_id is not None:
                await publish_typing(thread_id, peer_id, False)

    try:
        while True:
            try:
                if typing_thread is None:
                    message = await websocket.receive()
                else:
                    timeout = deadline - time.monotonic()
                    if timeout <= 0:
                        await stop_typing()
                        continue
                    message = await asyncio.wait_for(
                        websocket.receive(), timeout=timeout
                    )
            except TimeoutError:
                await stop_typing()
                continue
            if message["type"] == "websocket.disconnect":
                raise WebSocketDisconnect(message["code"])

            now = time.monotonic()
            tokens = (
                min(_INPUT_BURST, tokens + (now - last_frame) * _INPUT_PER_SECOND) - 1
            )
            last_frame = now
            if tokens < 0:
                raise _SocketClose(1008, "Too many DM realtime messages")
            text = message.get("text")
            if text is None:
                raise _SocketClose(1003, "DM realtime messages must use text")
            if len(text) > _MAX_FRAME_CHARS:
                raise _SocketClose(1009, "DM realtime message too large")
            typing = _parse_typing(text)
            if typing is None:
                continue
            thread_id, active = typing
            if not active:
                if thread_id == typing_thread:
                    await stop_typing()
                continue
            peer_id = await run_in_threadpool(_typing_peer, user_id, thread_id, session_hash)
            if peer_id is None:
                continue
            if typing_thread != thread_id:
                await stop_typing()
            typing_thread = thread_id
            await publish_typing(thread_id, peer_id, True)
            deadline = time.monotonic() + _TYPING_SECONDS
    finally:
        # A slow typing cleanup must not keep this tab's presence alive.
        receive_stopped.set()
        try:
            await stop_typing()
        except (RedisError, SQLAlchemyError):
            # Both the Redis lease and the peer's UI expire even without a stop frame.
            logger.debug("Could not release student DM typing lease", exc_info=True)


async def _run_socket(
    websocket: WebSocket, redis: Redis, pubsub: PubSub, user_id: UUID, session_hash: str
) -> None:
    receive_stopped = asyncio.Event()
    tasks = (
        asyncio.create_task(
            _receive_typing(websocket, redis, user_id, session_hash, receive_stopped)
        ),
        asyncio.create_task(_forward_events(websocket, pubsub)),
        asyncio.create_task(_heartbeat(redis, user_id, session_hash, receive_stopped)),
    )
    try:
        done, _ = await asyncio.wait(tasks, return_when=asyncio.FIRST_COMPLETED)
        for task in done:
            task.result()
    finally:
        for task in tasks:
            task.cancel()
        await asyncio.gather(*tasks, return_exceptions=True)


@router.websocket("/messages/ws")
async def direct_realtime_socket(websocket: WebSocket) -> None:
    try:
        admission = await run_in_threadpool(
            _consume_ticket, websocket.query_params.get("ticket", "")
        )
        if admission is None:
            raise _SocketClose(4401, "Invalid or expired DM realtime ticket")
        user_id, session_hash = admission
        if not await run_in_threadpool(_check_access, user_id, session_hash):
            raise _SocketClose(4403, "Student access only")

        # Async Pub/Sub uses the same configured/local Redis as platform_cache.
        url = os.getenv("REDIS_URL", "").strip() or "redis://127.0.0.1:6379"
        async with (
            Redis.from_url(
                url,
                decode_responses=True,
                socket_connect_timeout=1,
                socket_timeout=2,
                health_check_interval=15,
            ) as redis,
            redis.pubsub() as pubsub,
        ):
            await pubsub.subscribe(_channel(user_id))
            ack = await pubsub.get_message(timeout=2)
            if not ack or ack["type"] != "subscribe":
                raise _SocketClose(1013, "DM realtime subscription unavailable")
            await websocket.accept()
            await websocket.send_json({"event": "dm.ready"})
            await _run_socket(websocket, redis, pubsub, user_id, session_hash)
    except WebSocketDisconnect:
        pass
    except _SocketClose as exc:
        await websocket.close(code=exc.code, reason=exc.reason)
    except (RedisError, SQLAlchemyError, TimeoutError, ValueError):
        logger.warning("Student DM realtime connection interrupted", exc_info=True)
        await websocket.close(code=1013, reason="DM realtime service interrupted")
