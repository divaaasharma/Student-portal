"""Student document analyser. Files stay private to the uploading student."""

from __future__ import annotations

import base64
import html
import ipaddress
import os
import re
import socket
import uuid
from datetime import datetime
from pathlib import Path
from urllib.parse import urlparse
from uuid import UUID

import boto3
import httpx
from botocore.exceptions import BotoCoreError, ClientError
from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from src.llm.claude_client_factory import (
    bedrock_message_text,
    get_bedrock_client,
    resolve_bedrock_model_id,
)
from modules.student.models import StudentAnalyserDocument, StudentAnalyserMessage
from modules.student.schemas import (
    serialize_analyser_detail,
    serialize_analyser_document,
    serialize_analyser_message,
)
from src.services.chat_pdf_service import ChatPdfError, extract_pdf_content

MAX_BYTES = 10 * 1024 * 1024
MAX_EXCERPT_CHARS = 20_000
MAX_QUESTION_CHARS = 2_000
S3_PREFIX = "student-analyser"
NOT_FOUND = "Document not found"
PDF_MAGIC = b"%PDF"
PNG_MAGIC = b"\x89PNG\r\n\x1a\n"
JPEG_MAGIC = b"\xff\xd8\xff"
STUDY_SYSTEM = (
    "You are a study tutor for a medical student. Explain only what is supported "
    "by the uploaded document text or image. If the material does not contain the "
    "answer, say that clearly. Do not invent citations, page numbers, measurements, "
    "or findings that are not visible in the provided content."
)


class AnalyserUploadError(Exception):
    def __init__(self, message: str, status_code: int = 400):
        super().__init__(message)
        self.status_code = status_code


def _as_uuid(value) -> UUID:
    if isinstance(value, UUID):
        return value
    return UUID(str(value))


def _content_type(value: str | None) -> str:
    return (value or "").split(";", 1)[0].strip().lower()


def _safe_filename(filename: str) -> str:
    name = Path(filename or "").name.replace("\x00", "").strip()
    cleaned = "".join(ch if ch.isalnum() or ch in "._-" else "_" for ch in name)
    return cleaned.strip("._")[:180] or "document"


def _upload_root() -> Path:
    root = Path(os.getenv("STUDENT_ANALYSER_UPLOAD_DIR", "./uploads/student_analyser"))
    root.mkdir(parents=True, exist_ok=True)
    return root


def _bucket() -> str:
    return (os.getenv("STUDENT_ANALYSER_S3_BUCKET") or os.getenv("S3_BUCKET_NAME") or "").strip()


def _local_path(storage_key: str) -> Path:
    relative = Path(storage_key)
    if relative.is_absolute() or ".." in relative.parts:
        raise AnalyserUploadError("Invalid document path.")
    return _upload_root() / relative


def _looks_like_text(data: bytes) -> bool:
    if not data or b"\x00" in data:
        return False
    try:
        data.decode("utf-8")
    except UnicodeDecodeError:
        return False
    return True


def _is_webp(data: bytes) -> bool:
    return len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP"


def validate_analyser_upload(data: bytes, filename: str, content_type: str | None) -> tuple[str, str, str]:
    if not data:
        raise AnalyserUploadError("The file is empty.")
    if len(data) > MAX_BYTES:
        raise AnalyserUploadError("File exceeds the 10 MB limit.")

    safe_name = _safe_filename(filename)
    extension = Path(safe_name).suffix.lower()
    media_type = _content_type(content_type)

    if extension == ".pdf":
        kind, expected, ok, normalized = "pdf", {"application/pdf"}, data.startswith(PDF_MAGIC), "application/pdf"
    elif extension == ".txt":
        kind, expected, ok, normalized = "note", {"text/plain"}, _looks_like_text(data), "text/plain"
    elif extension == ".png":
        kind, expected, ok, normalized = "image", {"image/png"}, data.startswith(PNG_MAGIC), "image/png"
    elif extension in {".jpg", ".jpeg"}:
        kind, expected, ok, normalized = "image", {"image/jpeg"}, data.startswith(JPEG_MAGIC), "image/jpeg"
    elif extension == ".webp":
        kind, expected, ok, normalized = "image", {"image/webp"}, _is_webp(data), "image/webp"
    else:
        raise AnalyserUploadError("Upload a PDF, a plain-text note, or a PNG, JPEG, or WebP image.")

    if media_type not in expected:
        raise AnalyserUploadError(f"Content type '{content_type or 'unknown'}' does not match this file.")
    if not ok:
        raise AnalyserUploadError("The file contents do not match its type.")
    return kind, safe_name, normalized


def store_analyser_file(
    data: bytes,
    *,
    filename: str,
    content_type: str,
    owner_id: str,
) -> tuple[str, str]:
    storage_key = f"{owner_id}/{uuid.uuid4().hex}_{filename}"
    path = _local_path(storage_key)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_bytes(data)
    backend = "local"
    bucket = _bucket()
    if bucket:
        try:
            client = boto3.client("s3", region_name=os.getenv("AWS_REGION", "us-east-1"))
            client.put_object(
                Bucket=bucket,
                Key=f"{S3_PREFIX}/{storage_key}",
                Body=data,
                ContentType=content_type,
                ServerSideEncryption="AES256",
            )
            backend = "s3"
        except (ClientError, BotoCoreError):
            backend = "local"
    return backend, storage_key


def read_analyser_file(storage_backend: str | None, storage_key: str | None) -> bytes:
    if not storage_key:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=NOT_FOUND)
    bucket = _bucket()
    if storage_backend == "s3" and bucket:
        try:
            client = boto3.client("s3", region_name=os.getenv("AWS_REGION", "us-east-1"))
            response = client.get_object(Bucket=bucket, Key=f"{S3_PREFIX}/{storage_key}")
            return response["Body"].read()
        except (ClientError, BotoCoreError, KeyError):
            pass
    path = _local_path(storage_key)
    if path.is_file():
        return path.read_bytes()
    raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=NOT_FOUND)


def _delete_stored_file(storage_backend: str | None, storage_key: str | None) -> None:
    if not storage_key:
        return
    path = _local_path(storage_key)
    if path.is_file():
        path.unlink()
    bucket = _bucket()
    if storage_backend == "s3" and bucket:
        try:
            client = boto3.client("s3", region_name=os.getenv("AWS_REGION", "us-east-1"))
            client.delete_object(Bucket=bucket, Key=f"{S3_PREFIX}/{storage_key}")
        except (ClientError, BotoCoreError):
            return


def _excerpt(kind: str, data: bytes) -> tuple[str | None, int | None]:
    if kind == "note":
        return data.decode("utf-8")[:MAX_EXCERPT_CHARS], None
    if kind != "pdf":
        return None, None
    try:
        text, tables, page_count = extract_pdf_content(data)
    except ChatPdfError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="This PDF could not be read. It may be empty, corrupt, or password-protected.",
        ) from exc
    combined = "\n\n".join(part for part in (text, tables) if part and part.strip())
    return combined[:MAX_EXCERPT_CHARS], page_count


def _load_document(db: Session, document_id: str) -> StudentAnalyserDocument | None:
    try:
        parsed = _as_uuid(document_id)
    except (ValueError, TypeError):
        return None
    return db.query(StudentAnalyserDocument).filter(StudentAnalyserDocument.id == parsed).one_or_none()


def require_owner(db: Session, user, document_id: str) -> StudentAnalyserDocument:
    document = _load_document(db, document_id)
    try:
        owner_matches = document is not None and _as_uuid(document.owner_user_id) == _as_uuid(user.id)
    except (ValueError, TypeError):
        owner_matches = False
    if not owner_matches:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=NOT_FOUND)
    return document


def list_documents(db: Session, user) -> dict:
    rows = (
        db.query(StudentAnalyserDocument)
        .filter(StudentAnalyserDocument.owner_user_id == _as_uuid(user.id))
        .order_by(StudentAnalyserDocument.created_at.desc(), StudentAnalyserDocument.id.desc())
        .all()
    )
    return {"documents": [serialize_analyser_document(row) for row in rows]}


def create_document(db: Session, user, data: bytes, filename: str, content_type: str | None) -> dict:
    try:
        kind, safe_name, normalized = validate_analyser_upload(data, filename, content_type)
    except AnalyserUploadError as exc:
        raise HTTPException(status_code=exc.status_code, detail=str(exc)) from exc
    backend, storage_key = store_analyser_file(
        data,
        filename=safe_name,
        content_type=normalized,
        owner_id=str(user.id),
    )
    extracted, page_count = _excerpt(kind, data)
    document = StudentAnalyserDocument(
        id=uuid.uuid4(),
        owner_user_id=_as_uuid(user.id),
        filename=safe_name,
        kind=kind,
        content_type=normalized,
        byte_size=len(data),
        storage_backend=backend,
        storage_key=storage_key,
        extracted_text=extracted,
        page_count=page_count,
        created_at=datetime.utcnow(),
    )
    db.add(document)
    db.commit()
    db.refresh(document)
    return serialize_analyser_document(document)


def get_document(db: Session, user, document_id: str) -> dict:
    document = require_owner(db, user, document_id)
    messages = (
        db.query(StudentAnalyserMessage)
        .filter(StudentAnalyserMessage.document_id == document.id)
        .order_by(StudentAnalyserMessage.created_at.asc(), StudentAnalyserMessage.id.asc())
        .all()
    )
    return serialize_analyser_detail(document, messages)


def delete_document(db: Session, user, document_id: str) -> dict:
    document = require_owner(db, user, document_id)
    _delete_stored_file(document.storage_backend, document.storage_key)
    db.delete(document)
    db.commit()
    return {"deleted": True}


def open_document_file(db: Session, user, document_id: str) -> tuple[bytes, str, str]:
    document = require_owner(db, user, document_id)
    data = read_analyser_file(document.storage_backend, document.storage_key)
    return data, document.content_type, document.filename


def grounded_answer(
    *,
    kind: str,
    question: str,
    extracted_text: str | None,
    image_bytes: bytes | None,
    media_type: str | None,
) -> str:
    """Ask the configured Bedrock model to explain only the supplied material."""
    client = get_bedrock_client()
    if client is None:
        raise HTTPException(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            detail="The document assistant is unavailable.",
        )
    model = resolve_bedrock_model_id(os.getenv("DIA_BEDROCK_MODEL", ""))
    if kind == "image":
        if not image_bytes or not media_type:
            raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=NOT_FOUND)
        content = [
            {
                "type": "image",
                "source": {
                    "type": "base64",
                    "media_type": media_type,
                    "data": base64.b64encode(image_bytes).decode("ascii"),
                },
            },
            {
                "type": "text",
                "text": (
                    "Explain this uploaded study image only from what is visible in it.\n\n"
                    f"Question: {question}"
                ),
            },
        ]
    else:
        source = (extracted_text or "").strip() or "[No text could be extracted from this file.]"
        content = (
            "Document text:\n"
            f"{source}\n\n"
            "Answer the question using only this document text.\n\n"
            f"Question: {question}"
        )
    response = client.messages.create(
        model=model,
        max_tokens=1200,
        temperature=0.2,
        system=STUDY_SYSTEM,
        messages=[{"role": "user", "content": content}],
    )
    answer = bedrock_message_text(response).strip()
    if not answer:
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="The document assistant returned an empty answer.",
        )
    return answer


def ask_document(db: Session, user, document_id: str, question: str | None) -> dict:
    document = require_owner(db, user, document_id)
    text = (question or "").strip()
    if not text:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Enter a question.")
    if len(text) > MAX_QUESTION_CHARS:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="That question is too long.")
    image = None
    if document.kind == "image":
        image = read_analyser_file(document.storage_backend, document.storage_key)
    answer = grounded_answer(
        kind=document.kind,
        question=text,
        extracted_text=document.extracted_text,
        image_bytes=image,
        media_type=document.content_type,
    )
    now = datetime.utcnow()
    user_message = StudentAnalyserMessage(
        id=uuid.uuid4(),
        document_id=document.id,
        role="user",
        body=text,
        created_at=now,
    )
    assistant_message = StudentAnalyserMessage(
        id=uuid.uuid4(),
        document_id=document.id,
        role="assistant",
        body=answer,
        created_at=now,
    )
    db.add(user_message)
    db.add(assistant_message)
    db.commit()
    db.refresh(user_message)
    db.refresh(assistant_message)
    return {
        "messages": [
            serialize_analyser_message(user_message),
            serialize_analyser_message(assistant_message),
        ]
    }


_TAG_RE = re.compile(r"<[^>]+>")
_SCRIPT_STYLE_RE = re.compile(r"<(script|style)[^>]*>.*?</\1>", re.IGNORECASE | re.DOTALL)


def _assert_public_url(raw_url: str) -> str:
    url = (raw_url or "").strip()
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.netloc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Enter a valid http:// or https:// URL.",
        )
    host = (parsed.hostname or "").strip().lower()
    if not host or host in ("localhost", "0.0.0.0") or host.endswith(".local"):
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Private or local URLs cannot be fetched.",
        )
    try:
        ip = ipaddress.ip_address(host)
        if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Private or local URLs cannot be fetched.",
            )
    except ValueError:
        try:
            for info in socket.getaddrinfo(host, None):
                addr = info[4][0]
                ip = ipaddress.ip_address(addr)
                if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
                    raise HTTPException(
                        status_code=status.HTTP_400_BAD_REQUEST,
                        detail="Private or local URLs cannot be fetched.",
                    )
        except HTTPException:
            raise
        except OSError:
            pass
    return url


def create_document_from_url(db: Session, user, raw_url: str) -> dict:
    url = _assert_public_url(raw_url)
    try:
        resp = httpx.get(url, follow_redirects=True, timeout=15.0)
        resp.raise_for_status()
    except httpx.HTTPError as exc:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Could not fetch that website link. Try pasting the text under Copied text.",
        ) from exc

    content_type = _content_type(resp.headers.get("content-type"))
    if content_type == "application/pdf" or resp.content.startswith(PDF_MAGIC):
        host = (urlparse(url).hostname or "webpage").replace(".", "_")
        return create_document(db, user, resp.content, f"{host}.pdf", "application/pdf")

    raw_text = resp.text
    if "html" in content_type or "<html" in raw_text[:400].lower():
        cleaned = _SCRIPT_STYLE_RE.sub(" ", raw_text)
        cleaned = _TAG_RE.sub("\n", cleaned)
        cleaned = html.unescape(cleaned)
        lines = [line.strip() for line in cleaned.splitlines() if line.strip()]
        body_text = "\n".join(lines)
    else:
        body_text = raw_text.strip()

    if not body_text:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="That website did not contain readable text.",
        )

    full_text = f"Source URL: {url}\n\n{body_text}"
    host = (urlparse(url).hostname or "webpage").replace(".", "_")
    return create_document(
        db,
        user,
        full_text.encode("utf-8")[:MAX_BYTES],
        f"{host}.txt",
        "text/plain",
    )
