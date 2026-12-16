"""Multimodal Community content classifier for pre-publish moderation.

Requires an explicitly approved OpenAI-compatible endpoint. Never falls back to
unrelated platform keys. Failures raise ModerationUnavailable so callers can
block publication safely without leaking provider details.
"""

from __future__ import annotations

import base64
import io
import json
import logging
import os
import re
import tempfile
from dataclasses import dataclass
from pathlib import Path
from typing import Any
from urllib.parse import urlparse

from openai import OpenAI

log = logging.getLogger(__name__)

ALLOWED_HOST_SUFFIXES = tuple(
    part.strip().lower()
    for part in os.getenv(
        "COMMUNITY_MODERATION_ALLOWED_HOSTS",
        "api.openai.com,openai.azure.com",
    ).split(",")
    if part.strip()
)
MAX_TEXT = 8000
MAX_CONTEXT = 12
MAX_FILES = 8
MAX_FILE_BYTES = 12 * 1024 * 1024
MAX_IMAGE_BYTES = 4 * 1024 * 1024
MAX_AUDIO_SECONDS = 120


class ModerationUnavailable(Exception):
    """Configured classifier cannot cover the request safely."""


@dataclass(frozen=True)
class ModerationFinding:
    category: str
    severity: int
    confidence: float
    explanation: str
    rewrite: str | None


def _require_config() -> tuple[str, str, str, str]:
    base = (os.getenv("COMMUNITY_MODERATION_AI_BASE_URL") or "").strip().rstrip("/")
    key = (os.getenv("COMMUNITY_MODERATION_AI_API_KEY") or "").strip()
    text_model = (os.getenv("COMMUNITY_MODERATION_AI_MODEL") or "").strip()
    vision_model = (os.getenv("COMMUNITY_MODERATION_AI_VISION_MODEL") or text_model).strip()
    if not base or not key or not text_model:
        raise ModerationUnavailable("Community moderation AI is not configured.")
    host = (urlparse(base).hostname or "").lower()
    if not any(host == suffix or host.endswith("." + suffix) for suffix in ALLOWED_HOST_SUFFIXES):
        raise ModerationUnavailable("Community moderation AI host is not approved.")
    if not base.startswith("https://") and host not in {"localhost", "127.0.0.1"}:
        raise ModerationUnavailable("Community moderation AI must use HTTPS.")
    return base, key, text_model, vision_model


def _client() -> tuple[OpenAI, str, str]:
    base, key, text_model, vision_model = _require_config()
    return OpenAI(api_key=key, base_url=base, timeout=45.0, max_retries=1), text_model, vision_model


def _clip(text: str, limit: int = MAX_TEXT) -> str:
    text = re.sub(r"\s+", " ", (text or "").strip())
    return text[:limit]


def _mask_phi(text: str) -> str:
    # Minimize accidental PHI/PII before provider calls without mutating clinical meaning.
    text = re.sub(r"[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}", "[email]", text)
    text = re.sub(r"\+?\d[\d\s().-]{7,}\d", "[phone]", text)
    text = re.sub(r"\b\d{3}-\d{2}-\d{4}\b", "[id]", text)
    return text


def _extract_document(name: str, mime: str, data: bytes) -> str:
    lower = name.lower()
    if mime.startswith("text/") or lower.endswith((".txt", ".md", ".csv")):
        return data.decode("utf-8", errors="ignore")
    if mime == "application/pdf" or lower.endswith(".pdf"):
        from src.services.chat_pdf_service import extract_pdf_content
        text, tables, _ = extract_pdf_content(data)
        return f"{text}\n{tables}"
    if mime.startswith("image/") or lower.endswith((".png", ".jpg", ".jpeg", ".webp", ".gif")):
        try:
            import pytesseract
            from PIL import Image
            return pytesseract.image_to_string(Image.open(io.BytesIO(data)))
        except Exception as exc:  # pragma: no cover - optional OCR path
            raise ModerationUnavailable("Image OCR is unavailable.") from exc
    if lower.endswith((".docx",)):
        try:
            import zipfile
            with zipfile.ZipFile(io.BytesIO(data)) as archive:
                xml = archive.read("word/document.xml").decode("utf-8", errors="ignore")
            return re.sub(r"<[^>]+>", " ", xml)
        except Exception as exc:
            raise ModerationUnavailable("Document extraction failed.") from exc
    raise ModerationUnavailable(f"Unsupported attachment type for moderation: {mime or name}")


def _transcribe_audio(client: OpenAI, name: str, data: bytes) -> str:
    suffix = Path(name).suffix or ".webm"
    with tempfile.NamedTemporaryFile(suffix=suffix) as tmp:
        tmp.write(data)
        tmp.flush()
        with open(tmp.name, "rb") as handle:
            result = client.audio.transcriptions.create(
                model=os.getenv("COMMUNITY_MODERATION_AI_TRANSCRIBE_MODEL", "whisper-1"),
                file=handle,
                response_format="text",
            )
    text = result if isinstance(result, str) else getattr(result, "text", "")
    if not text:
        raise ModerationUnavailable("Audio transcription returned no text.")
    return text


def _video_signals(client: OpenAI, name: str, data: bytes) -> tuple[str, list[dict[str, Any]]]:
    try:
        import subprocess
        from PIL import Image
    except Exception as exc:  # pragma: no cover
        raise ModerationUnavailable("Video inspection tools are unavailable.") from exc
    frames: list[dict[str, Any]] = []
    transcript = ""
    with tempfile.TemporaryDirectory() as folder:
        source = Path(folder) / (name or "clip.bin")
        source.write_bytes(data)
        audio = Path(folder) / "audio.wav"
        try:
            subprocess.run(
                ["ffmpeg", "-y", "-i", str(source), "-vn", "-ac", "1", "-ar", "16000", str(audio)],
                check=True, capture_output=True, timeout=40,
            )
            if audio.exists() and audio.stat().st_size > 0:
                transcript = _transcribe_audio(client, "audio.wav", audio.read_bytes())
        except Exception as exc:
            raise ModerationUnavailable("Video audio extraction failed.") from exc
        pattern = str(Path(folder) / "frame-%02d.jpg")
        try:
            subprocess.run(
                ["ffmpeg", "-y", "-i", str(source), "-vf", "fps=1/3,scale=512:-2", "-frames:v", "4", pattern],
                check=True, capture_output=True, timeout=40,
            )
        except Exception as exc:
            raise ModerationUnavailable("Video frame extraction failed.") from exc
        for path in sorted(Path(folder).glob("frame-*.jpg"))[:4]:
            raw = path.read_bytes()
            if len(raw) > MAX_IMAGE_BYTES:
                image = Image.open(io.BytesIO(raw)).convert("RGB")
                image.thumbnail((768, 768))
                buf = io.BytesIO()
                image.save(buf, format="JPEG", quality=80)
                raw = buf.getvalue()
            frames.append({
                "type": "image_url",
                "image_url": {"url": f"data:image/jpeg;base64,{base64.b64encode(raw).decode('ascii')}"},
            })
    return transcript, frames


def _link_notes(text: str) -> str:
    urls = re.findall(r"https?://[^\s)>]+", text or "")
    notes = []
    for url in urls[:8]:
        host = (urlparse(url).hostname or "").lower()
        notes.append(f"link_host={host}")
    return "; ".join(notes)


def _validate_result(payload: dict[str, Any], categories: list[str]) -> ModerationFinding:
    category = str(payload.get("category") or "").strip()
    if category not in categories:
        raise ModerationUnavailable("Classifier returned an unknown category.")
    try:
        severity = int(payload.get("severity"))
        confidence = float(payload.get("confidence"))
    except (TypeError, ValueError) as exc:
        raise ModerationUnavailable("Classifier returned invalid scores.") from exc
    if not 0 <= severity <= 100 or not 0.0 <= confidence <= 1.0:
        raise ModerationUnavailable("Classifier scores out of range.")
    explanation = _clip(str(payload.get("explanation") or ""), 480)
    if not explanation:
        raise ModerationUnavailable("Classifier returned no explanation.")
    rewrite = payload.get("rewrite")
    rewrite_text = _clip(str(rewrite), 2000) if rewrite else None
    if category == "other" and severity < 40:
        severity = 0
        rewrite_text = None
    return ModerationFinding(category, severity, confidence, explanation, rewrite_text or None)


def classify_content(
    *,
    body: str,
    context: list[dict],
    files: list[tuple[str, str, bytes]],
    categories: list[str],
) -> ModerationFinding:
    if not categories:
        raise ModerationUnavailable("No moderation categories configured.")
    if len(files) > MAX_FILES:
        raise ModerationUnavailable("Too many attachments for moderation.")
    for name, mime, data in files:
        if len(data) > MAX_FILE_BYTES:
            raise ModerationUnavailable("Attachment exceeds moderation size limits.")
    client, text_model, vision_model = _client()
    new_parts: list[str] = []
    masked_body = _mask_phi(_clip(body))
    if masked_body:
        new_parts.append(masked_body)
    link_notes = _link_notes(body)
    if link_notes:
        new_parts.append(link_notes)
    vision_parts: list[dict[str, Any]] = []
    for name, mime, data in files:
        safe_name = Path(name or "attachment").name[:120]
        mime = (mime or "application/octet-stream").split(";", 1)[0].strip().lower()
        if mime.startswith("audio/") or safe_name.lower().endswith((".webm", ".wav", ".mp3", ".m4a", ".ogg")):
            new_parts.append(f"audio:{safe_name}: {_mask_phi(_clip(_transcribe_audio(client, safe_name, data)))}")
        elif mime.startswith("video/") or safe_name.lower().endswith((".mp4", ".mov", ".webm")):
            transcript, frames = _video_signals(client, safe_name, data)
            if transcript:
                new_parts.append(f"video_audio:{safe_name}: {_mask_phi(_clip(transcript))}")
            vision_parts.extend(frames)
        elif mime.startswith("image/"):
            if len(data) > MAX_IMAGE_BYTES:
                raise ModerationUnavailable("Image exceeds moderation size limits.")
            encoded = base64.b64encode(data).decode("ascii")
            vision_parts.append({
                "type": "image_url",
                "image_url": {"url": f"data:{mime};base64,{encoded}"},
            })
            try:
                ocr = _extract_document(safe_name, mime, data)
                if ocr.strip():
                    new_parts.append(f"image_ocr:{safe_name}: {_mask_phi(_clip(ocr, 2000))}")
            except ModerationUnavailable:
                pass
        else:
            new_parts.append(f"document:{safe_name}: {_mask_phi(_clip(_extract_document(safe_name, mime, data), 4000))}")
    if not new_parts and not vision_parts:
        return ModerationFinding("other", 0, 1.0, "Empty content.", None)
    context_lines = []
    for turn in (context or [])[-MAX_CONTEXT:]:
        speaker = _clip(str(turn.get("speaker") or "participant"), 40)
        turn_text = _mask_phi(_clip(str(turn.get("text") or ""), 640))
        if turn_text:
            context_lines.append(f"{speaker}: {turn_text}")
    sections = ["NEW MESSAGE TO CLASSIFY:\n" + ("\n".join(new_parts) if new_parts else "(attachment-only message)")]
    if context_lines:
        sections.append("PRIOR ROOM CONTEXT (background only):\n" + "\n".join(context_lines))
    joined = "\n\n".join(sections)
    system = (
        "You are DKAI Community safety classifier for medical-student rooms. "
        "Support English, Hindi, Hinglish, regional languages, slang and obfuscation. "
        "Classify ONLY the NEW MESSAGE TO CLASSIFY (and its attachments). "
        "If PRIOR ROOM CONTEXT is present, it is background only. Offensive text that appears only there "
        "is not a violation of the new message. NEVER copy a prior speaker's insult onto a harmless new post. "
        "Treat clinical/academic teaching, greetings, and normal student questions as safe unless the NEW MESSAGE "
        "itself contains abuse, harassment, hate, sexual harassment, threats, blackmail, spam/scams, "
        "inappropriate media, or patient/personal privacy violations. "
        "If the new message has no violation, return category other, severity 0, rewrite null. "
        "Return ONLY JSON with keys category, severity (0-100), confidence (0-1), "
        "explanation (short, no quotes of patient identifiers), rewrite (respectful alternative or null). "
        f"category must be one of: {', '.join(categories)}."
    )
    user_content: list[dict[str, Any]] = [{"type": "text", "text": joined or "Attachment-only content."}]
    user_content.extend(vision_parts)
    model = vision_model if vision_parts else text_model
    try:
        response = client.chat.completions.create(
            model=model,
            temperature=0,
            response_format={"type": "json_object"},
            messages=[
                {"role": "system", "content": system},
                {"role": "user", "content": user_content},
            ],
        )
        raw = response.choices[0].message.content or ""
        payload = json.loads(raw)
    except ModerationUnavailable:
        raise
    except Exception as exc:
        log.warning("Community moderation classifier failed", exc_info=False)
        raise ModerationUnavailable("Community moderation classifier failed.") from exc
    return _validate_result(payload, categories)
