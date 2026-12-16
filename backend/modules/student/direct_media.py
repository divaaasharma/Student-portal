"""Direct-chat upload rules, separate from community attachment policy."""

from __future__ import annotations

from io import BytesIO
from pathlib import Path
from zipfile import BadZipFile, ZipFile

from PIL import Image, UnidentifiedImageError

from modules.student.media import (
    EBML_MAGIC,
    StudentMediaError,
    _content_type,
    _has_ftyp,
    _safe_filename,
    validate_student_upload,
)

MIB = 1024 * 1024
MAX_FILES = 8
MAX_FILE_BYTES = 25 * MIB
MAX_UPLOAD_BYTES = 50 * MIB
MAX_VOICE_MS = 15 * 60 * 1000

IMAGE_TYPES = {
    ".jpg": ("image/jpeg", "JPEG"), ".jpeg": ("image/jpeg", "JPEG"),
    ".png": ("image/png", "PNG"), ".gif": ("image/gif", "GIF"), ".webp": ("image/webp", "WEBP"),
}
OFFICE_TYPES = {
    ".doc": ("application/msword", None),
    ".ppt": ("application/vnd.ms-powerpoint", None),
    ".xls": ("application/vnd.ms-excel", None),
    ".docx": ("application/vnd.openxmlformats-officedocument.wordprocessingml.document", "word/document.xml"),
    ".pptx": ("application/vnd.openxmlformats-officedocument.presentationml.presentation", "ppt/presentation.xml"),
    ".xlsx": ("application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "xl/workbook.xml"),
}
AUDIO_TYPES = {
    ".mp3": ("audio/mpeg", {"audio/mp3"}),
    ".m4a": ("audio/mp4", {"audio/x-m4a", "video/mp4"}),
    ".wav": ("audio/wav", {"audio/wave", "audio/x-wav", "audio/vnd.wave"}),
    ".ogg": ("audio/ogg", {"application/ogg"}),
    ".opus": ("audio/ogg", {"audio/opus", "application/ogg"}),
    ".aac": ("audio/aac", {"audio/aacp", "audio/x-aac"}),
    ".webm": ("audio/webm", set()),
    ".mp4": ("audio/mp4", {"video/mp4"}),
}
GENERIC_MIME = {"", "application/octet-stream"}


def _is_image(data: bytes, fmt: str) -> bool:
    try:
        with Image.open(BytesIO(data), formats=[fmt]) as image:
            if image.width * image.height > 32_000_000:
                return False
            image.verify()
            return True
    except (UnidentifiedImageError, OSError, SyntaxError, ValueError, Image.DecompressionBombError):
        return False


def _office_file(data: bytes, member: str | None) -> bool:
    if member is None:
        return data.startswith(b"\xd0\xcf\x11\xe0\xa1\xb1\x1a\xe1")
    if not data.startswith(b"PK\x03\x04"):
        return False
    try:
        with ZipFile(BytesIO(data)) as archive:
            archive.getinfo("[Content_Types].xml")
            return archive.getinfo(member).file_size > 0
    except (BadZipFile, KeyError, ValueError):
        return False


def _audio_file(data: bytes, extension: str) -> bool:
    if extension == ".mp3":
        return data.startswith(b"ID3") or len(data) >= 4 and data[0] == 0xFF and data[1] & 0xE0 == 0xE0
    if extension == ".aac":
        return len(data) >= 7 and data[0] == 0xFF and data[1] & 0xF6 == 0xF0
    if extension == ".wav":
        return data.startswith(b"RIFF") and data[8:12] == b"WAVE"
    if extension in {".ogg", ".opus"}:
        return data.startswith(b"OggS") and any(marker in data[:512] for marker in (b"OpusHead", b"\x01vorbis"))
    if extension == ".webm":
        return data.startswith(EBML_MAGIC) and any(marker in data[:8192] for marker in (b"A_OPUS", b"A_VORBIS"))
    return _has_ftyp(data)


def validate_direct_upload(
    data: bytes, filename: str, content_type: str | None, *, voice: bool = False,
) -> tuple[str, str, str]:
    name = _safe_filename(filename)
    extension = Path(name).suffix.lower()
    declared = _content_type(content_type)
    if not data:
        raise StudentMediaError("The attachment is empty.")
    if len(data) > MAX_FILE_BYTES:
        raise StudentMediaError("Each attachment must be 25 MB or smaller.", 413)

    if extension in AUDIO_TYPES and (voice or extension not in {".webm", ".mp4"} or declared.startswith("audio/")):
        mime, aliases = AUDIO_TYPES[extension]
        kind = "voice" if voice else "audio"
        valid = declared in GENERIC_MIME | aliases | {mime} and _audio_file(data, extension)
    elif voice:
        raise StudentMediaError("The recording is not a supported audio file.")
    elif extension in IMAGE_TYPES:
        mime, fmt = IMAGE_TYPES[extension]
        kind = "image"
        valid = declared in GENERIC_MIME | {mime} and len(data) <= 10 * MIB and _is_image(data, fmt)
    elif extension in OFFICE_TYPES:
        mime, member = OFFICE_TYPES[extension]
        kind = "document"
        valid = declared in GENERIC_MIME | {mime} and len(data) <= 10 * MIB and _office_file(data, member)
    elif extension == ".mov":
        mime = "video/quicktime"
        kind = "video"
        valid = declared in GENERIC_MIME | {mime, "video/mp4"} and _has_ftyp(data)
    else:
        default_mime = {".pdf": "application/pdf", ".txt": "text/plain", ".mp4": "video/mp4", ".webm": "video/webm"}
        if extension not in default_mime:
            raise StudentMediaError("Choose a supported photo, video, document, or audio file.")
        return validate_student_upload(data, name, default_mime[extension] if declared in GENERIC_MIME else content_type)

    if kind in {"image", "document"} and len(data) > 10 * MIB:
        raise StudentMediaError("Photos and documents must be 10 MB or smaller.", 413)
    if not valid:
        raise StudentMediaError("The file contents or media type do not match its extension.")
    return kind, name, mime
