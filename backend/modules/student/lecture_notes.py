"""Turn a lecture video or study file into topics, definitions, examples, explanations, and questions."""

from __future__ import annotations

import json
import os
import re
import subprocess
import tempfile
import zipfile
from pathlib import Path
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy.orm import Session
from sqlalchemy.orm.attributes import flag_modified

from src.llm.claude_client_factory import bedrock_message_text, get_bedrock_client, resolve_bedrock_model_id
from modules.student.evidence_support import normalize_space, refuses_clinical_act
from modules.student.models import StudentLectureNote

MAX_UPLOAD = 150 * 1024 * 1024
MAX_SOURCE_CHARS = 24_000
UNUSABLE = "The lecture notes could not be structured from that file."
SYSTEM = (
    "You write descriptive study notes for a medical student from the lecture or document text only. "
    "Return one JSON object and nothing else. Keys: title, topics. "
    "topics is an array of 3 to 8 objects with keys name, definition, explanation, examples, questions. "
    "examples is an array of 1 to 4 short strings. "
    "questions is an array of 2 to 4 objects with keys prompt and answer. "
    "Do not invent facts that are not in the source. Do not diagnose patients."
)


def _uuid(value) -> UUID | None:
    if isinstance(value, UUID):
        return value
    try:
        return UUID(str(value))
    except (TypeError, ValueError):
        return None


def latest_note(db: Session, user) -> StudentLectureNote | None:
    return (
        db.query(StudentLectureNote)
        .filter(StudentLectureNote.owner_user_id == user.id)
        .order_by(StudentLectureNote.created_at.desc())
        .first()
    )


def list_notes(db: Session, user) -> list[dict]:
    rows = (
        db.query(StudentLectureNote)
        .filter(StudentLectureNote.owner_user_id == user.id)
        .order_by(StudentLectureNote.created_at.desc())
        .limit(20)
        .all()
    )
    return [serialize_note(row, include_text=False) for row in rows]


def get_note(db: Session, user, note_id: str) -> dict:
    return serialize_note(_require(db, user, note_id), include_text=True)


def delete_note(db: Session, user, note_id: str) -> dict:
    row = _require(db, user, note_id)
    db.delete(row)
    db.commit()
    return {"ok": True}


def _require(db: Session, user, note_id: str) -> StudentLectureNote:
    row = db.get(StudentLectureNote, _uuid(note_id)) if _uuid(note_id) else None
    if row is None or str(row.owner_user_id) != str(user.id):
        raise HTTPException(status.HTTP_404_NOT_FOUND, "Lecture notes not found.")
    return row


def serialize_note(row: StudentLectureNote, include_text: bool = False) -> dict:
    payload = {
        "id": str(row.id),
        "title": row.title,
        "source_kind": row.source_kind,
        "filename": row.filename,
        "notes": row.notes,
        "created_at": row.created_at.isoformat() if row.created_at else None,
    }
    if include_text:
        payload["source_text"] = row.source_text
    return payload


def _kind(filename: str, content_type: str) -> str:
    name = Path(filename or "").suffix.lower()
    media = (content_type or "").split(";", 1)[0].strip().lower()
    if name in {".mp4", ".mov", ".webm"} or media.startswith("video/"):
        return "video"
    if name in {".mp3", ".wav", ".m4a", ".ogg"} or media.startswith("audio/"):
        return "audio"
    if name == ".pdf" or media == "application/pdf":
        return "pdf"
    if name == ".docx" or media in {
        "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    }:
        return "docx"
    if name in {".txt", ".md"} or media.startswith("text/"):
        return "txt"
    raise HTTPException(status.HTTP_400_BAD_REQUEST, "Upload a lecture video, audio, PDF, Word (.docx), or text file.")


def extract_source(data: bytes, filename: str, content_type: str) -> tuple[str, str]:
    if not data:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "The file is empty.")
    if len(data) > MAX_UPLOAD:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "File exceeds 150 MB.")
    kind = _kind(filename, content_type)
    if kind == "pdf":
        from src.services.chat_pdf_service import ChatPdfError, extract_pdf_content
        try:
            text, tables, _pages = extract_pdf_content(data)
        except ChatPdfError as exc:
            raise HTTPException(status.HTTP_400_BAD_REQUEST, "The PDF could not be read.") from exc
        source = normalize_space(f"{text}\n{tables}")
    elif kind == "docx":
        source = _docx_text(data)
    elif kind == "txt":
        source = data.decode("utf-8", errors="ignore")
    else:
        source = transcribe_media(data, filename)
    source = normalize_space(source)
    if len(source) < 80:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "Not enough lecture text was found in that file.")
    return kind, source[:MAX_SOURCE_CHARS]


def _docx_text(data: bytes) -> str:
    try:
        with zipfile.ZipFile(io_bytes(data)) as archive:
            xml = archive.read("word/document.xml").decode("utf-8", errors="ignore")
    except Exception as exc:
        raise HTTPException(status.HTTP_400_BAD_REQUEST, "The Word file could not be read.") from exc
    return re.sub(r"<[^>]+>", " ", xml)


def io_bytes(data: bytes):
    import io
    return io.BytesIO(data)


def transcribe_media(data: bytes, filename: str) -> str:
    suffix = Path(filename or "lecture.bin").suffix or ".mp4"
    try:
        with tempfile.TemporaryDirectory() as folder:
            source = Path(folder) / f"source{suffix}"
            audio = Path(folder) / "audio.mp3"
            source.write_bytes(data)
            subprocess.run(
                ["ffmpeg", "-y", "-i", str(source), "-vn", "-ac", "1", "-ar", "16000", "-b:a", "32k", str(audio)],
                check=True, capture_output=True, timeout=300,
            )
            if not audio.exists() or audio.stat().st_size == 0:
                raise RuntimeError("empty audio")
            if audio.stat().st_size > 24 * 1024 * 1024:
                raise HTTPException(status.HTTP_400_BAD_REQUEST, "The lecture audio is too long to transcribe in one pass.")
            from modules.student.evidence_voice import transcribe_clip
            return transcribe_clip(
                audio.read_bytes(), "audio.mp3", "", max_bytes=24 * 1024 * 1024, with_timestamps=True,
            )
    except HTTPException:
        raise
    except FileNotFoundError as exc:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "Lecture audio extraction is unavailable.") from exc
    except Exception as exc:
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "The lecture could not be transcribed.") from exc


def structure_notes(source: str) -> dict:
    client = get_bedrock_client()
    if client is None:
        raise HTTPException(status.HTTP_503_SERVICE_UNAVAILABLE, "The study model is unavailable.")
    model = resolve_bedrock_model_id(os.getenv("DIA_BEDROCK_MODEL", ""))
    try:
        response = client.messages.create(
            model=model, max_tokens=3500, temperature=0,
            system=SYSTEM,
            messages=[{"role": "user", "content": source}],
        )
        raw = bedrock_message_text(response).strip()
        data = json.loads(raw[raw.find("{") : raw.rfind("}") + 1])
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, UNUSABLE) from exc
    topics = []
    for item in data.get("topics") or []:
        if not isinstance(item, dict):
            continue
        name = normalize_space(str(item.get("name") or ""))[:160]
        definition = normalize_space(str(item.get("definition") or ""))[:800]
        explanation = normalize_space(str(item.get("explanation") or ""))[:2000]
        examples = [normalize_space(str(example))[:400] for example in (item.get("examples") or []) if str(example).strip()][:4]
        questions = []
        for question in item.get("questions") or []:
            if not isinstance(question, dict):
                continue
            prompt = normalize_space(str(question.get("prompt") or ""))[:400]
            answer = normalize_space(str(question.get("answer") or ""))[:800]
            if prompt and answer:
                questions.append({"prompt": prompt, "answer": answer})
        if name and definition and explanation:
            topics.append({
                "name": name, "definition": definition, "explanation": explanation,
                "examples": examples[:4] or ["See the lecture source."],
                "questions": questions[:4] or [{"prompt": f"What is {name}?", "answer": definition}],
            })
    if not topics:
        raise HTTPException(status.HTTP_502_BAD_GATEWAY, UNUSABLE)
    title = normalize_space(str(data.get("title") or topics[0]["name"]))[:200]
    return {"title": title, "topics": topics[:8]}


def create_notes(db: Session, user, data: bytes, filename: str, content_type: str) -> dict:
    kind, source = extract_source(data, filename, content_type)
    if refuses_clinical_act(source[:1000]):
        raise HTTPException(status.HTTP_422_UNPROCESSABLE_CONTENT, "This assistant does not extract diagnostic impressions from clinical recordings.")
    notes = structure_notes(source)
    row = StudentLectureNote(
        owner_user_id=user.id,
        title=notes["title"],
        source_kind=kind,
        filename=Path(filename or "lecture").name[:255],
        source_text=source,
        notes=notes,
        quiz_index=0,
    )
    db.add(row)
    db.commit()
    db.refresh(row)
    payload = serialize_note(row)
    payload["assistant_text"] = research_brief(row)
    return payload


def all_questions(notes: dict) -> list[dict]:
    items = []
    for topic in notes.get("topics") or []:
        for question in topic.get("questions") or []:
            items.append({**question, "topic": topic.get("name")})
    return items


TYPE_LABEL = {
    "video": "Lecture Video",
    "audio": "Lecture Audio",
    "pdf": "Research Paper",
    "docx": "Clinical Brief",
    "txt": "Study Notes",
}
METHOD_HINT = re.compile(
    r"\b(randomi[sz]ed|cohort|sample size|n\s*=\s*\d+|methods|participants|double-blind|"
    r"retrospective|prospective|trial|framework)\b",
    re.IGNORECASE,
)


def format_timed_transcript(text: str, segments: list | None) -> str:
    """Keep Whisper text, prefixing segments with [mm:ss] when start times exist."""
    lines = []
    for segment in segments or []:
        if isinstance(segment, dict):
            start = segment.get("start")
            spoken = str(segment.get("text") or "")
        else:
            start = getattr(segment, "start", None)
            spoken = str(getattr(segment, "text", "") or "")
        spoken = normalize_space(spoken)
        if not spoken:
            continue
        if isinstance(start, (int, float)):
            total = max(0, int(start))
            lines.append(f"[{total // 60:02d}:{total % 60:02d}] {spoken}")
        else:
            lines.append(spoken)
    return "\n".join(lines) if lines else normalize_space(text)


def _method_sentences(source: str) -> list[str]:
    sentences = re.split(r"(?<=[.!?])\s+", source or "")
    found = []
    for sentence in sentences:
        cleaned = normalize_space(sentence)
        if cleaned and METHOD_HINT.search(cleaned):
            found.append(cleaned[:400])
        if len(found) == 4:
            break
    return found


def _timestamp_lines(source: str) -> list[str]:
    lines = []
    for line in (source or "").splitlines():
        cleaned = line.strip()
        if re.match(r"^\[\d{2}:\d{2}\]", cleaned):
            lines.append(cleaned[:400])
        if len(lines) == 5:
            break
    return lines


def research_brief(row: StudentLectureNote) -> str:
    """Structured findings grounded in the extracted note. No outside statistics."""
    notes = row.notes or {}
    topics = [topic for topic in (notes.get("topics") or []) if isinstance(topic, dict)]
    kind = "Roadmap" if "roadmap" in (row.title or "").casefold() else TYPE_LABEL.get(row.source_kind, "Study document")
    overview_bits = []
    for topic in topics[:2]:
        for key in ("definition", "explanation"):
            bit = normalize_space(str(topic.get(key) or ""))
            if bit and bit not in overview_bits:
                overview_bits.append(bit)
    overview = " ".join(overview_bits)[:700] or "The extracted text does not state a separate objective."
    findings = []
    for topic in topics[:8]:
        name = normalize_space(str(topic.get("name") or "Finding"))
        point = normalize_space(str(topic.get("explanation") or topic.get("definition") or ""))
        if point:
            findings.append(f"- {name}: {point}")
    if row.source_kind in {"video", "audio"}:
        findings.extend(f"- {line}" for line in _timestamp_lines(row.source_text or ""))
    methods = _method_sentences(row.source_text or "")
    methods_block = (
        "\n".join(f"- {sentence}" for sentence in methods)
        if methods
        else "- The source does not state a study design, sample size, or methods section."
    )
    actions = []
    for topic in topics[:6]:
        name = normalize_space(str(topic.get("name") or ""))
        definition = normalize_space(str(topic.get("definition") or ""))
        if name and definition:
            actions.append(f"- {name}: {definition}")
        for example in (topic.get("examples") or [])[:2]:
            example_text = normalize_space(str(example))
            if example_text and example_text != "See the lecture source.":
                actions.append(f"- Example: {example_text}")
    if not actions:
        actions.append("- Re-read the extracted text and ask for a quiz on the sections that were found.")
    filename = row.filename or "uploaded file"
    body = (
        f"Document / Video Overview\n"
        f"{row.title} ({filename}) is a {kind}. {overview}\n\n"
        f"Key Research Findings & Takeaways\n"
        f"{chr(10).join(findings) or '- No findings could be extracted from this file.'}\n\n"
        f"Methodology / Evidence Base\n{methods_block}\n\n"
        f"Actionable Study Notes / Next Steps\n{chr(10).join(actions[:8])}\n\n"
        f"Suggested Follow-ups\n"
        f"- Quiz me on these findings\n"
        f"- Explain the methodology in detail"
    )
    return body[:4000]


ANSWER_SYSTEM = (
    "You are the DKAI Student AI Voice Assistant for a medical student. "
    "Answer only from the DOCUMENT CONTEXT. That context is extracted PDF or Word text, "
    "or a lecture video/audio transcript. Timestamp lines look like [mm:ss]. "
    "When the student asks for research findings, a paper, ppr, an overview, or a summary, use these headings: "
    "Document / Video Overview; Key Research Findings & Takeaways; Methodology / Evidence Base; "
    "Actionable Study Notes / Next Steps; Suggested Follow-ups. "
    "For any other question while this file is in the chat, answer from the same context in plain prose. "
    "Do not invent statistics, sample sizes, or results that are not in the context. "
    "Do not diagnose patients, interpret ECGs, or read diagnostic scans. "
    "If the context does not contain the answer, say what is missing."
)


def answer_from_document(question: str, row: StudentLectureNote) -> str:
    """Ask the study model with the uploaded file injected. Fall back to the grounded brief."""
    client = get_bedrock_client()
    source = (row.source_text or "").strip()
    if client is None or not source:
        return research_brief(row)
    kind = row.source_kind or "document"
    context_label = "audio transcript" if kind in {"video", "audio"} else "extracted document text"
    prompt = (
        f"FILE: {row.filename or 'uploaded file'}\n"
        f"TITLE: {row.title or 'Untitled'}\n"
        f"TYPE: {kind}\n"
        f"CONTEXT KIND: {context_label}\n\n"
        f"DOCUMENT CONTEXT:\n{source[:MAX_SOURCE_CHARS]}\n\n"
        f"STUDENT QUESTION:\n{question}"
    )
    try:
        response = client.messages.create(
            model=resolve_bedrock_model_id(os.getenv("DIA_BEDROCK_MODEL", "")),
            max_tokens=1800,
            temperature=0,
            system=ANSWER_SYSTEM,
            messages=[{"role": "user", "content": prompt}],
        )
        text = bedrock_message_text(response).strip()
    except Exception:
        return research_brief(row)
    return text[:4000] if text else research_brief(row)


def recent_notes(db: Session, user, limit: int = 20) -> list[StudentLectureNote]:
    return (
        db.query(StudentLectureNote)
        .filter(StudentLectureNote.owner_user_id == user.id)
        .order_by(StudentLectureNote.created_at.desc())
        .limit(limit)
        .all()
    )


def _same_file(filename: str, wanted: str) -> bool:
    left = Path(filename or "").name.casefold()
    right = Path(wanted or "").name.casefold()
    return bool(left and right and (left == right or Path(left).stem == Path(right).stem))


def select_workspace_note(
    db: Session, user, message: str, active_files: list[str] | None = None,
) -> tuple[StudentLectureNote | None, str | None]:
    """Return the referenced note, or the missing filename the user named."""
    rows = recent_notes(db, user)
    mentions = re.findall(
        r"[\w.\-]+\.(?:pdf|docx|txt|md|mp4|mov|webm|mp3|wav|m4a|ogg)",
        message or "",
        flags=re.IGNORECASE,
    )
    for wanted in mentions:
        match = next((row for row in rows if _same_file(row.filename, wanted)), None)
        if match is not None:
            return match, None
        return None, Path(wanted).name
    folded = (message or "").casefold()
    for row in rows:
        stem = Path(row.filename or "").stem.casefold()
        if len(stem) >= 3 and stem in folded:
            return row, None
    for name in reversed(active_files or []):
        match = next((row for row in rows if _same_file(row.filename, name)), None)
        if match is not None:
            return match, None
    if rows:
        return rows[0], None
    return None, None


def notes_overview(row: StudentLectureNote) -> str:
    blocks = [row.title]
    for topic in row.notes.get("topics") or []:
        lines = [
            f"Topic: {topic.get('name')}.",
            f"Definition: {topic.get('definition')}",
            f"Explanation: {topic.get('explanation')}",
        ]
        examples = [example for example in (topic.get("examples") or []) if example]
        if examples:
            lines.append("Examples: " + "; ".join(examples))
        questions = topic.get("questions") or []
        for question in questions:
            lines.append(f"Question: {question.get('prompt')} Answer: {question.get('answer')}")
        blocks.append(" ".join(part for part in lines if part))
    return "\n\n".join(blocks)[:4000]


def next_question(db: Session, user) -> dict:
    row = latest_note(db, user)
    if row is None:
        return {"text": "Upload a lecture video, PDF, or Word notes first, then ask me to quiz you.", "tools_used": ["lecture_notes"], "pending_confirmation": None}
    questions = all_questions(row.notes)
    if not questions:
        return {"text": f"{row.title} has no questions yet.", "tools_used": ["lecture_notes"], "pending_confirmation": None}
    index = row.quiz_index % len(questions)
    item = questions[index]
    payload = dict(row.notes or {})
    payload["awaiting_answer"] = True
    row.quiz_index = index + 1
    row.notes = payload
    flag_modified(row, "notes")
    db.commit()
    return {
        "text": f"From {row.title}, {item.get('topic')}: {item['prompt']}",
        "tools_used": ["lecture_quiz"],
        "pending_confirmation": None,
    }


def grade_answer(db: Session, user, attempt: str) -> dict | None:
    row = latest_note(db, user)
    if row is None or not (row.notes or {}).get("awaiting_answer"):
        return None
    questions = all_questions(row.notes)
    if not questions:
        return None
    item = questions[(row.quiz_index - 1) % len(questions)]
    expected = set(re.findall(r"[a-z0-9]{4,}", item["answer"].casefold()))
    got = set(re.findall(r"[a-z0-9]{4,}", attempt.casefold()))
    hit = len(expected & got)
    ok = bool(expected) and hit >= max(1, min(3, len(expected) // 3))
    result = "That's consistent with the lecture notes." if ok else "Not quite."
    payload = dict(row.notes)
    payload["awaiting_answer"] = False
    row.notes = payload
    flag_modified(row, "notes")
    db.commit()
    return {
        "text": f"{result} Answer: {item['answer']}",
        "tools_used": ["lecture_quiz"],
        "pending_confirmation": None,
    }
