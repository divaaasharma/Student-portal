"""Student AI Voice Assistant chat. Confirmation tokens are required before schedule changes."""

from __future__ import annotations

import io
import json
import logging
import os

from fastapi import APIRouter, Depends, File, Form, HTTPException, UploadFile
from fastapi.responses import StreamingResponse
from sqlalchemy.orm import Session
import edge_tts

from src.database.connection import get_db
from modules.student.deps import require_student

log = logging.getLogger(__name__)

from modules.student.evidence_voice import transcribe_clip
from modules.student.lecture_notes import create_notes, delete_note, get_note, list_notes
from modules.student.evidence_service import profile_snapshot
from modules.student.student_assistant import handle_message, read_photo_text
from modules.student.student_context import StudentContext
from modules.student.voice_grounded import grounding_enabled, handle_grounded_voice_turn

router = APIRouter(prefix="/api/student/assistant", tags=["student-assistant"])


# Warmer female voices: Aria (English), Swara (Hindi), Neerja (Hinglish / Indian English).
FEMALE_VOICES = {
    "en": "en-US-AriaNeural",
    "hi": "hi-IN-SwaraNeural",
    "hinglish": "en-IN-NeerjaNeural",
}
SWEET_RATE = "-12%"
SWEET_PITCH = "+16Hz"


async def _photo_text(photo: UploadFile | None) -> str | None:
    if photo is None:
        return None
    data = await photo.read()
    if not data:
        return None
    return read_photo_text(data, photo.content_type or "")


@router.get("/notes")
def student_lecture_notes(db: Session = Depends(get_db), user=Depends(require_student)):
    return {"notes": list_notes(db, user)}


@router.get("/notes/{note_id}")
def student_lecture_note(note_id: str, db: Session = Depends(get_db), user=Depends(require_student)):
    return get_note(db, user, note_id)


@router.delete("/notes/{note_id}")
def student_lecture_note_delete(note_id: str, db: Session = Depends(get_db), user=Depends(require_student)):
    return delete_note(db, user, note_id)


@router.post("/notes")
async def student_lecture_note_create(
    file: UploadFile = File(...),
    db: Session = Depends(get_db),
    user=Depends(require_student),
):
    data = await file.read()
    return create_notes(db, user, data, file.filename or "lecture", file.content_type or "")


def _active_files(value) -> list[str]:
    if isinstance(value, str):
        try:
            value = json.loads(value)
        except json.JSONDecodeError:
            value = []
    if not isinstance(value, list):
        return []
    return [str(item)[:255] for item in value if str(item).strip()][:8]


@router.post("/chat")
def student_assistant_chat(payload: dict, db: Session = Depends(get_db), user=Depends(require_student)):
    token = payload.get("confirmation_token")
    return handle_message(
        db,
        user,
        "" if payload.get("message") is None else str(payload.get("message")),
        None if token is None else str(token),
        active_files=_active_files(payload.get("active_files")),
    )


@router.post("/voice")
async def student_assistant_voice(
    language: str = Form("en"),
    audio: UploadFile = File(...),
    photo: UploadFile | None = File(default=None),
    active_files: str = Form("[]"),
    db: Session = Depends(get_db),
    user=Depends(require_student),
):
    data = await audio.read()
    whisper_lang = "hi" if language in {"hi", "hinglish"} else "en"
    transcript = transcribe_clip(data, audio.filename or "clip.webm", whisper_lang)
    if grounding_enabled():
        profile = profile_snapshot(db, user)
        ctx = StudentContext(name=str(profile.get("full_name") or ""))
        result = await handle_grounded_voice_turn(db, user, transcript, ctx)
    else:
        result = handle_message(
            db, user, transcript, None, await _photo_text(photo), active_files=_active_files(active_files),
        )
    result["transcript"] = transcript
    return result


@router.post("/photo")
async def student_assistant_photo(
    message: str = Form(""),
    photo: UploadFile = File(...),
    db: Session = Depends(get_db),
    user=Depends(require_student),
):
    return handle_message(db, user, message, None, await _photo_text(photo))


def _openai_tts_audio(text: str) -> bytes | None:
    api_key = (os.getenv("OPENAI_API_KEY") or "").strip()
    if not api_key:
        return None
    try:
        from openai import OpenAI

        client = OpenAI(api_key=api_key, timeout=20.0)
        resp = client.audio.speech.create(
            model=os.getenv("STUDENT_ASSISTANT_TTS_MODEL", "tts-1"),
            voice=os.getenv("STUDENT_ASSISTANT_TTS_VOICE", "nova"),
            input=text[:4000],
        )
        return resp.content or None
    except Exception as exc:
        log.warning("OpenAI TTS fallback failed: %s", exc)
        return None


@router.post("/speak")
async def student_assistant_speak(
    payload: dict,
    user=Depends(require_student),
):
    text = " ".join(str(payload.get("text") or "").split())
    if not text or len(text) > 4000:
        raise HTTPException(400, "Nothing to speak.")
    requested = str(payload.get("language") or "en").strip().lower()
    language = requested if requested in FEMALE_VOICES else "en"
    voice = FEMALE_VOICES[language]
    audio = b""
    try:
        communicate = edge_tts.Communicate(text=text, voice=voice, rate=SWEET_RATE, pitch=SWEET_PITCH)
        buffer = io.BytesIO()
        async for chunk in communicate.stream():
            if chunk["type"] == "audio":
                buffer.write(chunk["data"])
        audio = buffer.getvalue()
    except Exception as exc:
        log.warning("edge-tts failed (%s); falling back to OpenAI TTS", type(exc).__name__)
    if not audio:
        audio = _openai_tts_audio(text) or b""
    if not audio:
        raise HTTPException(502, "Voice playback is unavailable.")
    return StreamingResponse(io.BytesIO(audio), media_type="audio/mpeg")
