"""Personalized student assistant.

Same shape as the clinical assistant: a chat reply, the tools it used, and a confirmation step
before any schedule or appointment change. Answers about the student come from
their profile, checked research claims, and clinic reminders. It does not
diagnose or invent papers.
"""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import re
from datetime import datetime

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from modules.student.evidence_service import profile_snapshot
from modules.student.evidence_support import REFUSAL, normalize_space, refuses_clinical_act
from modules.student.lecture_notes import (
    answer_from_document, grade_answer, latest_note, next_question, notes_overview, select_workspace_note,
)
from modules.student.research_companion import add_appointment, save_plan, timeline


def _key() -> bytes:
    return (os.getenv("STUDENT_ASSISTANT_TOKEN_KEY") or "dkai-student-assistant").encode()


def seal(payload: dict) -> str:
    body = json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
    sig = hmac.new(_key(), body, hashlib.sha256).hexdigest()
    raw = json.dumps({"b": payload, "s": sig}).encode()
    return base64.urlsafe_b64encode(raw).decode()


def open_seal(token: str) -> dict:
    try:
        data = json.loads(base64.urlsafe_b64decode(token.encode()))
        body = json.dumps(data["b"], sort_keys=True, separators=(",", ":")).encode()
        sig = hmac.new(_key(), body, hashlib.sha256).hexdigest()
        if not hmac.compare_digest(sig, data["s"]):
            raise ValueError("bad signature")
        return data["b"]
    except Exception as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "That confirmation is no longer valid.") from exc


def _reply(text: str, tools: list[str], pending: dict | None = None) -> dict:
    return {"text": text, "tools_used": tools, "pending_confirmation": pending}


def _pending(user_id: str, summary: str, action: dict) -> dict:
    return {"summary": summary, "token": seal({"user_id": user_id, **action})}


def _profile_text(profile: dict) -> str:
    name = profile.get("full_name") or "there"
    year = profile.get("course_year") or "your current year"
    school = profile.get("institution") or "your college"
    interests = ", ".join(profile.get("interests") or []) or "no interests saved yet"
    return f"You're {name}, {year} at {school}. Interests on your profile: {interests}."


def _timeline_text(view: dict) -> str:
    lines = []
    report = view.get("latest_report")
    if report:
        findings = report["body"].get("findings") or []
        lines.append(f"Latest {report['specialty']} report: {report['body'].get('note')}")
        for item in findings[:3]:
            lines.append(f"Published finding: {item['text']}")
    else:
        lines.append("You don't have a specialty report yet.")
    upcoming = view.get("upcoming_appointments") or []
    if upcoming:
        for item in upcoming[:5]:
            where = f" at {item['location']}" if item.get("location") else ""
            lines.append(f"Upcoming: {item['title']} on {item['starts_at']}{where}.")
    else:
        lines.append("No upcoming clinic reminders.")
    plan = view.get("plan") or {}
    if plan.get("approved"):
        lines.append(f"Your {plan['specialty']} report is scheduled every {plan['cadence_days']} days.")
    return " ".join(lines)


def _apply(db: Session, user, action: dict) -> dict:
    if str(action.get("user_id")) != str(user.id):
        raise HTTPException(status.HTTP_403_FORBIDDEN, "That confirmation belongs to another account.")
    kind = action.get("action")
    if kind == "save_plan":
        save_plan(db, user, action["specialty"], int(action["cadence_days"]), bool(action["voice_opt_in"]), True)
        return _reply(
            f"Approved. I'll prepare a {action['specialty']} report every {action['cadence_days']} days from claims you've already checked.",
            ["save_plan"],
        )
    if kind == "add_appointment":
        starts = datetime.fromisoformat(action["starts_at"])
        add_appointment(db, user, action["title"], starts, action.get("location"))
        return _reply(f"Added {action['title']} to your timeline.", ["add_appointment"])
    raise HTTPException(status.HTTP_400_BAD_REQUEST, "That confirmation is no longer valid.")


def read_photo_text(data: bytes, content_type: str) -> str:
    if not data or len(data) > 8 * 1024 * 1024:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Use a photo under 8 MB.")
    kind = (content_type or "").split(";", 1)[0].strip().lower()
    jpeg = data.startswith(b"\xff\xd8")
    png = data.startswith(b"\x89PNG\r\n\x1a\n")
    if kind not in {"image/jpeg", "image/png", "image/webp"} and not jpeg and not png:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Use a JPEG or PNG photo.")
    try:
        import io
        import pytesseract
        from PIL import Image
        image = Image.open(io.BytesIO(data))
        if image.mode not in {"L", "RGB"}:
            image = image.convert("RGB")
        text = pytesseract.image_to_string(image)
    except Exception as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "That photo could not be read.") from exc
    return normalize_space(text)[:4000]


def _photo_findings(db: Session, user, question: str, photo_text: str) -> dict:
    if refuses_clinical_act(question) or refuses_clinical_act(photo_text):
        return _reply(REFUSAL, ["safety"])
    if len(photo_text) < 24:
        return _reply(
            "I can read printed notes and papers from the camera. I do not interpret scans, ECGs, or photos of patients. Take a clearer photo of the text you want checked.",
            ["camera"],
        )
    view = timeline(db, user)
    report = view.get("latest_report") or {}
    body = report.get("body") if isinstance(report, dict) else {}
    haystack = photo_text.casefold()
    matched = []
    for item in (body.get("findings") or []) + (body.get("interpretations") or []):
        snippet = str(item.get("text") or "")
        words = [word for word in re.findall(r"[a-z0-9]{5,}", snippet.casefold())]
        if words and sum(1 for word in words if word in haystack) >= max(2, min(4, len(words) // 3)):
            matched.append(snippet)
    lines = ["I read the photo as study material, not a clinical image."]
    if matched:
        lines.append("These already-checked findings match the photo:")
        lines.extend(f"- {item}" for item in matched[:5])
    else:
        excerpt = photo_text[:400]
        lines.append(f"Extracted text: {excerpt}")
        lines.append("No checked research finding matched this photo yet. Verify against the original paper.")
    return _reply(" ".join(lines), ["camera"])


DOCUMENT_CUE = re.compile(
    r"\b("
    r"ppr|paper|papers|pdf|docx|document|overview|findings|summary|summarise|summarize|"
    r"takeaways|methodology|uploaded"
    r")\b|what does (this|it|the (paper|file|document|video|lecture)) (say|mean|show)",
    re.IGNORECASE,
)
FILE_MENTION = re.compile(
    r"[\w.\-]+\.(?:pdf|docx|txt|md|mp4|mov|webm|mp3|wav|m4a|ogg)",
    re.IGNORECASE,
)
STANDALONE_GREETING = re.compile(r"(?:hello|hi|help)[.!]?$", re.IGNORECASE)
HELP_TEXT = (
    "I can show your profile, lecture notes, research findings, and clinic timeline. "
    "Upload a lecture video, PDF, or Word file, then say “quiz me” or “my notes”. "
    "Say “report on cardiology every 7 days” or “appointment: Ward round | 2026-12-20T09:00 | Block B”. "
    "I’ll ask you to confirm before I change a schedule. I don’t diagnose, read ECGs, or interpret scans."
)


def _document_reply(db: Session, user, text: str, active_files: list[str] | None) -> dict:
    note, missing = select_workspace_note(db, user, text, active_files)
    if note is None:
        label = missing or "that file"
        return _reply(
            f"I don't have {label} in this chat or your uploaded workspace. "
            "Upload the PDF, Word file, or lecture video with the attachment button next to the microphone.",
            ["document_research"],
        )
    return _reply(answer_from_document(text, note), ["document_research"])


def handle_message(
    db: Session,
    user,
    message: str,
    confirmation_token: str | None = None,
    photo_text: str | None = None,
    active_files: list[str] | None = None,
) -> dict:
    if confirmation_token:
        return _apply(db, user, open_seal(confirmation_token))
    text = " ".join((message or "").split())
    if photo_text:
        asked = text or "What findings are in this photo?"
        if len(asked) > 1000:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "Enter a message of up to 1000 characters.")
        return _photo_findings(db, user, asked, photo_text)
    if not text or len(text) > 1000:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "Enter a message of up to 1000 characters.")
    if refuses_clinical_act(text):
        return _reply(REFUSAL, ["safety"])
    folded = text.casefold()
    if re.search(r"\b(profile|who am i|my year|my interests)\b", folded):
        return _reply(_profile_text(profile_snapshot(db, user)), ["profile"])
    if re.search(r"\b(quiz me|test me|ask me a question|next question)\b", folded):
        return next_question(db, user)
    if re.search(r"\b(lecture notes|my notes|study notes|topics from (the )?lecture)\b", folded):
        row = latest_note(db, user)
        if row is None:
            return _reply("Upload a lecture video, PDF, or Word file in AI Voice Assistant, then I can quiz you from those notes.", ["lecture_notes"])
        return _reply(notes_overview(row), ["lecture_notes"])
    plan_match = re.search(r"\b(?:report on|specialty)\s+([a-z][a-z \-]{2,40}?)\s+every\s+(\d+)\s+days?\b", folded)
    if plan_match:
        return _propose_plan(db, user, text, folded, plan_match.group(1).strip(), int(plan_match.group(2)))
    appointment = re.search(
        r"\bappointment:\s*(.+?)\s*\|\s*(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(?:\s*\|\s*(.+))?$",
        text,
        re.IGNORECASE,
    )
    if appointment:
        title, when, location = appointment.group(1).strip(), appointment.group(2), (appointment.group(3) or "").strip()
        summary = f"Add {title} on {when}" + (f" at {location}" if location else "") + "?"
        return _reply(
            summary + " Confirm to put it on your timeline.",
            ["propose_appointment"],
            _pending(str(user.id), summary, {
                "action": "add_appointment", "title": title, "starts_at": when, "location": location or None,
            }),
        )
    files = [str(name)[:255] for name in (active_files or []) if str(name).strip()][:8]
    if DOCUMENT_CUE.search(text) or FILE_MENTION.search(text):
        return _document_reply(db, user, text, files)
    if re.search(r"\b(appointment|timeline|schedule|report|finding|what'?s next|upcoming)\b", folded):
        return _reply(_timeline_text(timeline(db, user)), ["timeline"])
    graded = grade_answer(db, user, text)
    if graded is not None:
        return graded
    if re.search(r"\b(enable|turn on) voice\b", folded):
        profile = profile_snapshot(db, user)
        specialty = (profile.get("interests") or ["General medicine"])[0]
        summary = f"Allow voice questions and schedule a {specialty} report every 7 days?"
        return _reply(
            summary + " Recordings are not stored. Confirm to turn voice on.",
            ["propose_voice"],
            _pending(str(user.id), summary, {
                "action": "save_plan", "specialty": str(specialty)[:120], "cadence_days": 7, "voice_opt_in": True,
            }),
        )
    if STANDALONE_GREETING.fullmatch(text):
        return _reply(HELP_TEXT, ["help"])
    if files:
        return _document_reply(db, user, text, files)
    return _reply(
        "Upload a PDF or lecture video in this chat, then ask for the research findings or a paper overview.",
        ["help"],
    )


def _propose_plan(db: Session, user, text: str, folded: str, specialty: str | None = None, days: int | None = None) -> dict:
    if specialty is None or days is None:
        found_days = re.search(r"\bevery\s+(\d+)\s+days?\b", folded)
        days = int(found_days.group(1)) if found_days else 7
        specialty = "General medicine"
        for interest in profile_snapshot(db, user).get("interests") or []:
            if str(interest).casefold() in folded:
                specialty = str(interest)
                break
    voice = "voice" in folded
    summary = f"Schedule a {specialty} report every {days} days" + (" with voice" if voice else "") + "?"
    return _reply(
        summary + " Confirm and I’ll use only claims you have already checked.",
        ["propose_plan"],
        _pending(str(user.id), summary, {
            "action": "save_plan", "specialty": specialty[:120], "cadence_days": days, "voice_opt_in": voice,
        }),
    )
