"""Bounded form parsing for authorized community message uploads."""

from urllib.parse import quote
from uuid import UUID

from fastapi import HTTPException, Request
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from python_multipart.exceptions import MultipartParseError
from sqlalchemy.orm import Session
from starlette.datastructures import FormData, UploadFile
from starlette.formparsers import FormParser, MultiPartException, MultiPartParser

from src.database.models import User
from modules.student import community_service
from modules.student.community_media import CommunityUpload, community_file_limit, file_limit_error
from modules.student.direct_media import MAX_FILES, MAX_UPLOAD_BYTES
from modules.student.media import StudentMediaError

MAX_FORM_OVERHEAD = 64 * 1024
TOTAL_LIMIT_ERROR = "Attachments must total at most 50 MB."
COMMUNITY_MESSAGE_FORM = {"requestBody": {"content": {
    "multipart/form-data": {"schema": {"type": "object", "properties": {
        "body": {"type": "string"},
        "client_message_id": {"type": "string", "format": "uuid"},
        "reply_to_id": {"type": "string", "format": "uuid"},
        "files": {"type": "array", "items": {"type": "string", "format": "binary"}},
        "file": {"type": "string", "format": "binary"},
    }}},
    "application/x-www-form-urlencoded": {"schema": {"type": "object", "properties": {
        "body": {"type": "string"}, "client_message_id": {"type": "string", "format": "uuid"},
        "reply_to_id": {"type": "string", "format": "uuid"},
    }}},
}}}


class _UploadTooLarge(MultiPartException):
    pass


class _RoomMultipart(MultiPartParser):
    _total_file_bytes = 0
    _finished = False

    def on_part_begin(self) -> None:
        super().on_part_begin()
        self._file_bytes = 0
        self._file_limit = 0

    def on_headers_finished(self) -> None:
        super().on_headers_finished()
        file = self._current_part.file
        if file is not None:
            if self._current_part.field_name not in {"file", "files"} or not file.filename:
                raise MultiPartException("Invalid attachment.")
            self._file_limit = community_file_limit(file.filename)

    def on_part_data(self, data: bytes, start: int, end: int) -> None:
        if self._current_part.file is not None:
            self._file_bytes += end - start
            self._total_file_bytes += end - start
            if self._file_bytes > self._file_limit:
                raise _UploadTooLarge(file_limit_error(self._file_limit))
            if self._total_file_bytes > MAX_UPLOAD_BYTES:
                raise _UploadTooLarge(TOTAL_LIMIT_ERROR)
        super().on_part_data(data, start, end)

    def on_end(self) -> None:
        self._finished = True

    async def parse(self) -> FormData:
        try:
            form = await super().parse()
            if not self._finished:
                raise MultiPartException("Incomplete attachment form.")
            return form
        except BaseException:
            # Starlette closes files on MultiPartException, but not on parser errors or disconnects.
            for file in self._files_to_close_on_error:
                file.close()
            raise


async def _message_form(request: Request) -> FormData:
    content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if not content_type:
        return FormData()
    multipart = content_type == "multipart/form-data"
    if not multipart and content_type != "application/x-www-form-urlencoded":
        raise HTTPException(415, "Send the message as form data.")

    max_bytes = MAX_FORM_OVERHEAD + (MAX_UPLOAD_BYTES if multipart else 0)
    limit_error = TOTAL_LIMIT_ERROR if multipart else "The message form is too large."

    async def limited_stream():
        consumed = 0
        async for part in request.stream():
            consumed += len(part)
            if consumed > max_bytes:
                raise _UploadTooLarge(limit_error)
            yield part

    try:
        if int(request.headers.get("content-length", "0")) > max_bytes:
            raise _UploadTooLarge(limit_error)
        if multipart:
            return await _RoomMultipart(
                request.headers, limited_stream(), max_files=MAX_FILES, max_fields=4, max_part_size=32 * 1024,
            ).parse()
        return await FormParser(request.headers, limited_stream()).parse()
    except _UploadTooLarge as exc:
        raise HTTPException(413, exc.message) from exc
    except StudentMediaError as exc:
        raise HTTPException(exc.status_code, str(exc)) from exc
    except MultiPartException as exc:
        raise HTTPException(400, exc.message) from exc
    except (MultipartParseError, ValueError) as exc:
        raise HTTPException(400, "Invalid message form.") from exc


def _authorize_upload(db: Session, user: User, slug: str) -> None:
    community_service.authorize_channel_message(db, user, slug)
    # Release the DB transaction while the client streams. Posting rechecks membership.
    db.rollback()


async def receive_channel_message(request: Request, db: Session, user: User, slug: str) -> dict:
    await run_in_threadpool(_authorize_upload, db, user, slug)
    form = await _message_form(request)
    try:
        fields: dict[str, str] = {}
        uploads: list[tuple[str, CommunityUpload]] = []
        for key, value in form.multi_items():
            if key in {"file", "files"}:
                if not isinstance(value, UploadFile) or not value.filename:
                    raise HTTPException(400, "Invalid attachment.")
                uploads.append((key, CommunityUpload(await value.read(), value.filename, value.content_type)))
            elif key in {"body", "client_message_id", "reply_to_id"}:
                if not isinstance(value, str) or key in fields:
                    raise HTTPException(400, "Invalid message fields.")
                fields[key] = value
            else:
                raise HTTPException(400, "Invalid message fields.")
        try:
            raw_id = fields.get("client_message_id")
            client_message_id = UUID(raw_id) if raw_id else None
        except ValueError as exc:
            raise HTTPException(422, "Invalid client message ID.") from exc
        try:
            raw_reply = fields.get("reply_to_id")
            reply_to_id = UUID(raw_reply) if raw_reply else None
        except ValueError as exc:
            raise HTTPException(422, "Invalid reply message ID.") from exc
        legacy = uploads[0][1] if len(uploads) == 1 and uploads[0][0] == "file" else None
        return await run_in_threadpool(
            community_service.post_channel_message,
            db, user, slug, fields.get("body"),
            legacy.data if legacy else None,
            legacy.filename if legacy else None,
            legacy.content_type if legacy else None,
            upload_files=None if legacy else [upload for _, upload in uploads],
            client_message_id=client_message_id,
            reply_to_id=reply_to_id,
        )
    finally:
        await form.close()


def channel_attachment_response(data: bytes, content_type: str, filename: str) -> Response:
    ascii_name = "".join(ch if 32 <= ord(ch) < 127 and ch not in {'"', "\\"} else "_" for ch in filename)
    ascii_name = ascii_name.strip() or "attachment"
    # Documents are downloads, while supported image/video formats can render inline.
    previewable = content_type.startswith(("image/", "video/")) or content_type == "application/pdf"
    disposition = "inline" if previewable else "attachment"
    return Response(
        content=data,
        media_type=content_type,
        headers={
            "Cache-Control": "private, no-store",
            "Content-Disposition": f"{disposition}; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(filename, safe='')}",
            "X-Content-Type-Options": "nosniff",
        },
    )
