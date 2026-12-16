"""Opt-in voice for an evidence session. The audio file is deleted before the response returns."""

from __future__ import annotations

import os
import tempfile
from pathlib import Path

from fastapi import HTTPException, status

from src.api.openai_voice_router import WHISPER_HALLUCINATIONS, _score_transcript
from modules.student.evidence_service import ask_session
from modules.student.research_companion import voice_allowed

ALLOWED = {".webm", ".mp3", ".wav", ".m4a", ".ogg"}
MAX_BYTES = 8 * 1024 * 1024


def transcribe_clip(
    data: bytes, filename: str, language: str, max_bytes: int | None = None, with_timestamps: bool = False,
) -> str:
    limit = MAX_BYTES if max_bytes is None else max_bytes
    if not data or len(data) > limit:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Record a short clip under 8 MB.")
    api_key = (os.getenv("OPENAI_API_KEY") or "").strip()
    if not api_key:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Voice transcription is not configured.")
    suffix = Path(filename or "").suffix.lower()
    if suffix not in ALLOWED:
        suffix = ".webm"
    lang = language if language in {"en", "hi"} else None
    tmp = None
    try:
        with tempfile.NamedTemporaryFile(delete=False, suffix=suffix) as handle:
            handle.write(data)
            tmp = handle.name
        from openai import OpenAI

        client = OpenAI(api_key=api_key)
        with open(tmp, "rb") as handle:
            transcript = client.audio.transcriptions.create(
                model=os.getenv("COMMUNITY_MODERATION_AI_TRANSCRIBE_MODEL", "whisper-1"),
                file=handle,
                language=lang,
                response_format="verbose_json",
            )
        scores = _score_transcript(transcript)
        text = scores["text"].strip()
        if not text or text.lower().strip().rstrip(".!?,") in WHISPER_HALLUCINATIONS:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "No clear speech was heard.")
        # Whisper sometimes returns the transcript without segments. Keep the text.
        if scores["segment_count"] and (scores["no_speech_prob"] > 0.6 or scores["avg_logprob"] < -1.0) and len(text) < 8:
            raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "No clear speech was heard.")
        if with_timestamps:
            from modules.student.lecture_notes import format_timed_transcript
            segments = getattr(transcript, "segments", []) or []
            return format_timed_transcript(text, segments)
        return text
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, "Voice transcription failed.") from exc
    finally:
        if tmp and os.path.exists(tmp):
            os.unlink(tmp)


def spoken_summary(appraisal: dict) -> str:
    parts = []
    for item in appraisal.get("supported") or []:
        label = "Published finding" if item["label"] == "published_finding" else "Author interpretation"
        parts.append(f"{label}. {item['text']}")
    for item in appraisal.get("ideas") or []:
        parts.append(f"AI-generated idea, not a finding. {item['text']}")
    for item in appraisal.get("unsupported") or []:
        parts.append(item["reason"])
    return " ".join(parts) or "The selected papers do not answer that question."


def ask_with_voice(db, user, session_id: str, data: bytes, filename: str, language: str, openalex_ids: list[str]) -> dict:
    voice_allowed(db, user)
    transcript = transcribe_clip(data, filename, language)
    result = ask_session(db, user, session_id, transcript, openalex_ids)
    appraisal = result.get("appraisal") or {}
    return {"transcript": transcript, "spoken_text": spoken_summary(appraisal), "session": result}
