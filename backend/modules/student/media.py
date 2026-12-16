"""Student chat uploads. Local first, optional private S3, no public URLs."""

from __future__ import annotations

import os
import uuid
from dataclasses import dataclass
from pathlib import Path

import boto3
from botocore.exceptions import BotoCoreError, ClientError

PDF_NOTE_MAX_BYTES = 10 * 1024 * 1024
VIDEO_MAX_BYTES = 25 * 1024 * 1024
S3_PREFIX = "student-chat"
DM_S3_PREFIX = "student-dm"
PDF_MAGIC = b"%PDF"
EBML_MAGIC = b"\x1a\x45\xdf\xa3"
NOTE_CONTENT_TYPES = frozenset({"text/plain"})
PDF_CONTENT_TYPES = frozenset({"application/pdf"})
MP4_CONTENT_TYPES = frozenset({"video/mp4"})
WEBM_CONTENT_TYPES = frozenset({"video/webm"})


class StudentMediaError(Exception):
    def __init__(self, message: str, status_code: int = 400):
        super().__init__(message)
        self.status_code = status_code


@dataclass(frozen=True)
class StoredStudentMedia:
    kind: str
    filename: str
    content_type: str
    byte_size: int
    storage_backend: str
    storage_key: str


def _content_type(value: str | None) -> str:
    return (value or "").split(";", 1)[0].strip().lower()


def _safe_filename(filename: str) -> str:
    name = Path(filename or "").name.replace("\x00", "").strip()
    cleaned = "".join(ch if ch.isalnum() or ch in "._-" else "_" for ch in name)
    cleaned = cleaned.strip("._")[:180]
    return cleaned or "attachment"


def _upload_root(upload_dir: str | None = None) -> Path:
    root = Path(upload_dir or os.getenv("STUDENT_CHAT_UPLOAD_DIR", "./uploads/student_chat"))
    root.mkdir(parents=True, exist_ok=True)
    return root


def _bucket() -> str:
    return (os.getenv("STUDENT_CHAT_S3_BUCKET") or os.getenv("S3_BUCKET_NAME") or "").strip()


def _local_path(storage_key: str, upload_dir: str | None = None) -> Path:
    relative = Path(storage_key)
    if relative.is_absolute() or ".." in relative.parts:
        raise StudentMediaError("Invalid attachment path.", status_code=400)
    return _upload_root(upload_dir) / relative


def _looks_like_text(data: bytes) -> bool:
    if not data or b"\x00" in data:
        return False
    try:
        data.decode("utf-8")
    except UnicodeDecodeError:
        return False
    return True


def _has_ftyp(data: bytes) -> bool:
    return b"ftyp" in data[:32]


def validate_student_upload(data: bytes, filename: str, content_type: str | None) -> tuple[str, str, str]:
    """Return kind, safe filename, and normalized content type."""
    if not data:
        raise StudentMediaError("The attachment is empty.")

    safe_name = _safe_filename(filename)
    extension = Path(safe_name).suffix.lower()
    media_type = _content_type(content_type)

    if extension == ".pdf":
        kind = "pdf"
        expected = PDF_CONTENT_TYPES
        limit = PDF_NOTE_MAX_BYTES
        magic_ok = data.startswith(PDF_MAGIC)
        normalized = "application/pdf"
    elif extension == ".txt":
        kind = "note"
        expected = NOTE_CONTENT_TYPES
        limit = PDF_NOTE_MAX_BYTES
        magic_ok = _looks_like_text(data)
        normalized = "text/plain"
    elif extension == ".mp4":
        kind = "video"
        expected = MP4_CONTENT_TYPES
        limit = VIDEO_MAX_BYTES
        magic_ok = _has_ftyp(data)
        normalized = "video/mp4"
    elif extension == ".webm":
        kind = "video"
        expected = WEBM_CONTENT_TYPES
        limit = VIDEO_MAX_BYTES
        magic_ok = data.startswith(EBML_MAGIC)
        normalized = "video/webm"
    else:
        raise StudentMediaError("Attach a PDF, a plain-text note (.txt), or an MP4 or WebM clip.")

    if len(data) > limit:
        raise StudentMediaError(
            f"File exceeds the {limit // (1024 * 1024)} MB limit for this attachment."
        )
    if media_type not in expected:
        raise StudentMediaError(f"Content type '{content_type or 'unknown'}' does not match this file.")
    if not magic_ok:
        raise StudentMediaError("The file contents do not match its type.")
    return kind, safe_name, normalized


def store_student_media(
    data: bytes,
    *,
    filename: str,
    content_type: str | None,
    author_id: str,
    s3_prefix: str = S3_PREFIX,
    upload_dir: str | None = None,
) -> StoredStudentMedia:
    return store_validated_student_media(
        data,
        validate_student_upload(data, filename, content_type),
        author_id=author_id,
        s3_prefix=s3_prefix,
        upload_dir=upload_dir,
    )


def store_validated_student_media(
    data: bytes,
    validated: tuple[str, str, str],
    *,
    author_id: str,
    s3_prefix: str,
    upload_dir: str | None,
) -> StoredStudentMedia:
    kind, safe_name, normalized = validated
    storage_key = f"{author_id}/{uuid.uuid4().hex}_{safe_name}"
    path = _local_path(storage_key, upload_dir)
    path.parent.mkdir(parents=True, exist_ok=True)
    with path.open("xb") as target:
        try:
            target.write(data)
            target.flush()
        except OSError:
            path.unlink(missing_ok=True)
            raise

    backend = "local"
    bucket = _bucket()
    if bucket:
        try:
            region = os.getenv("AWS_REGION", "us-east-1")
            client = boto3.client("s3", region_name=region)
            client.put_object(
                Bucket=bucket,
                Key=f"{s3_prefix}/{storage_key}",
                Body=data,
                ContentType=normalized,
                ServerSideEncryption="AES256",
            )
            backend = "s3"
        except (ClientError, BotoCoreError):
            backend = "local"

    return StoredStudentMedia(
        kind=kind,
        filename=safe_name,
        content_type=normalized,
        byte_size=len(data),
        storage_backend=backend,
        storage_key=storage_key,
    )


def discard_uncommitted_student_media(media: StoredStudentMedia, *, s3_prefix: str, upload_dir: str | None) -> None:
    """Only for uploads that were never submitted for commit, not shared forwards."""
    try:
        _local_path(media.storage_key, upload_dir).unlink(missing_ok=True)
    finally:
        if media.storage_backend == "s3" and (bucket := _bucket()):
            boto3.client("s3", region_name=os.getenv("AWS_REGION", "us-east-1")).delete_object(
                Bucket=bucket, Key=f"{s3_prefix}/{media.storage_key}",
            )


def read_student_media(
    storage_backend: str | None,
    storage_key: str | None,
    *,
    s3_prefix: str = S3_PREFIX,
    upload_dir: str | None = None,
) -> bytes:
    if not storage_key:
        raise StudentMediaError("Attachment not found.", status_code=404)
    bucket = _bucket()
    if storage_backend == "s3" and bucket:
        try:
            region = os.getenv("AWS_REGION", "us-east-1")
            client = boto3.client("s3", region_name=region)
            response = client.get_object(Bucket=bucket, Key=f"{s3_prefix}/{storage_key}")
            return response["Body"].read()
        except (ClientError, BotoCoreError, KeyError):
            pass
    path = _local_path(storage_key, upload_dir)
    if path.is_file():
        return path.read_bytes()
    raise StudentMediaError("Attachment not found.", status_code=404)
