"""Simulated clinical cases. The hidden diagnosis stays off every public payload."""

from __future__ import annotations

import json
import os
import re
import uuid
from datetime import datetime
from pathlib import Path
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from src.llm.claude_client_factory import (
    bedrock_message_text,
    get_bedrock_client,
    resolve_bedrock_model_id,
)
from modules.student.analyser_service import (
    AnalyserUploadError,
    _delete_stored_file,
    store_analyser_file,
    validate_analyser_upload,
)
from modules.student.models import (
    StudentClinicalCase,
    StudentClinicalCaseDocument,
    StudentClinicalCaseTurn,
)
from modules.student.schemas import (
    CASE_DIFFICULTIES,
    CASE_SPECIALTIES,
    FORBIDDEN_PUBLIC_KEYS,
    STUDY_DISCLAIMER,
    serialize_case_detail,
    serialize_case_document,
    serialize_case_opening,
    serialize_case_summary,
    serialize_case_turn,
)

MAX_PROMPT_CHARS = 1000
MAX_DIFFERENTIALS = 5
NOT_FOUND = "Case not found."
UNAVAILABLE = "The case assistant is unavailable."
UNUSABLE = "The case assistant returned an unusable response."
LEAKED = "The reply revealed the practice diagnosis and was not saved."
NOT_OBTAINED = "That test was not obtained for this case."

CASE_SYSTEM = (
    "You write one original practice case for a medical student. "
    "Return one JSON object and nothing else. "
    "Public fields must not name the diagnosis. "
    "Keys: title, chief_complaint, opening, vitals, hidden_case. "
    "vitals is an object of short strings: heart_rate, blood_pressure, "
    "respiratory_rate, temperature, oxygen_saturation. "
    "hidden_case keys: diagnosis, rubric, history_facts, exam_facts, findings, expected_management. "
    "findings is an object whose keys are test names and whose values are result sentences. "
    "diagnosis is a specific condition name, not an abbreviation, and at least 4 characters. "
    "history_facts, exam_facts, and findings must not contain the diagnosis text. "
    "Do not include email, phone, or real patient identifiers."
)
HISTORY_SYSTEM = (
    "You are the simulated patient and the clinical chart for a practice case. "
    "Answer only from the chief complaint, opening statement, history facts, and exam facts. "
    "Use those facts when they answer the question. "
    "Do not state the diagnosis, the most likely condition, or the teaching point. "
    "If the facts do not cover the question, say that it was not obtained. "
    "Write 1 to 4 sentences."
)
GRADE_SYSTEM = (
    "You grade a medical student's practice assessment against a hidden rubric. "
    "Return one JSON object and nothing else. "
    "Keys: correct (string), missed_red_flags (array of strings), learning_points (array of strings). "
    "correct says what the student got right. "
    "missed_red_flags lists important findings or actions they missed. "
    "learning_points lists short study points. "
    "Do not include email or phone."
)


def contains_diagnosis(text: str, diagnosis: str) -> bool:
    needle = " ".join((diagnosis or "").split()).casefold()
    if not needle:
        return False
    haystack = " ".join((text or "").split()).casefold()
    return needle in haystack


def _as_uuid(value) -> UUID | None:
    if isinstance(value, UUID):
        return value
    try:
        return UUID(str(value))
    except (TypeError, ValueError):
        return None


def _load_case(db: Session, case_id: str) -> StudentClinicalCase | None:
    parsed = _as_uuid(case_id)
    if parsed is None:
        return None
    return db.query(StudentClinicalCase).filter(StudentClinicalCase.id == parsed).one_or_none()


def _load_turns(db: Session, case_id) -> list[StudentClinicalCaseTurn]:
    return (
        db.query(StudentClinicalCaseTurn)
        .filter(StudentClinicalCaseTurn.case_id == case_id)
        .order_by(StudentClinicalCaseTurn.created_at.asc(), StudentClinicalCaseTurn.id.asc())
        .all()
    )


def require_owner(db: Session, user, case_id: str) -> StudentClinicalCase:
    case = _load_case(db, case_id)
    if case is None or str(case.owner_user_id) != str(user.id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=NOT_FOUND)
    return case


def _require_active(case: StudentClinicalCase) -> None:
    if case.status == "submitted":
        raise HTTPException(
            status_code=status.HTTP_409_CONFLICT,
            detail="This case is already submitted.",
        )


def _prompt(raw: str | None) -> str:
    text = (raw or "").strip()
    if not text or len(text) > MAX_PROMPT_CHARS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Enter between 1 and 1000 characters.",
        )
    return text


def _choice(raw: str | None, allowed: tuple[str, ...], label: str) -> str:
    text = (raw or "").strip()
    if text not in allowed:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail=f"Choose a valid {label}.",
        )
    return text


def _complete(system: str, user_text: str, max_tokens: int) -> str:
    client = get_bedrock_client()
    if client is None:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=UNAVAILABLE)
    model = resolve_bedrock_model_id(os.getenv("DIA_BEDROCK_MODEL", ""))
    try:
        response = client.messages.create(
            model=model,
            max_tokens=max_tokens,
            temperature=0.2,
            system=system,
            messages=[{"role": "user", "content": user_text}],
        )
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=UNUSABLE) from exc
    text = bedrock_message_text(response).strip()
    if not text:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=UNUSABLE)
    return text


def _parse_object(text: str) -> dict:
    raw = text.strip()
    if raw.startswith("```"):
        lines = raw.splitlines()
        if lines and lines[0].startswith("```"):
            lines = lines[1:]
        if lines and lines[-1].strip().startswith("```"):
            lines = lines[:-1]
        raw = "\n".join(lines).strip()
    start = raw.find("{")
    end = raw.rfind("}")
    if start < 0 or end <= start:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=UNUSABLE)
    snippet = re.sub(r",(\s*[}\]])", r"\1", raw[start : end + 1])
    try:
        data = json.loads(snippet)
    except json.JSONDecodeError as exc:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=UNUSABLE) from exc
    if not isinstance(data, dict):
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=UNUSABLE)
    return data


def _coerce_text(value) -> str | None:
    if isinstance(value, str):
        return value
    if isinstance(value, list):
        parts = [str(item).strip() for item in value if str(item).strip()]
        return " ".join(parts)
    return None


def _text_field(data: dict, key: str, *, min_len: int, max_len: int) -> str:
    text = _coerce_text(data.get(key))
    if text is None:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=UNUSABLE)
    text = " ".join(text.split())
    if len(text) < min_len or len(text) > max_len:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=UNUSABLE)
    return text


def _string_map(value, *, required: bool) -> dict[str, str]:
    if not isinstance(value, dict):
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=UNUSABLE)
    cleaned: dict[str, str] = {}
    for key, item in value.items():
        name = str(key).strip()
        if not name or name.casefold() in FORBIDDEN_PUBLIC_KEYS:
            continue
        text = "" if item is None else str(item).strip()
        if text:
            cleaned[name] = text
    if required and not cleaned:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=UNUSABLE)
    return cleaned


def _scrub(value):
    if isinstance(value, dict):
        return {
            str(key): _scrub(item)
            for key, item in value.items()
            if str(key).strip().casefold() not in FORBIDDEN_PUBLIC_KEYS
        }
    if isinstance(value, list):
        return [_scrub(item) for item in value]
    return value


def _string_list(value, limit: int) -> list[str]:
    if isinstance(value, str):
        value = [value]
    if not isinstance(value, list):
        return []
    items: list[str] = []
    for item in value:
        text = " ".join(str(item).split())
        if text:
            items.append(text[:500])
        if len(items) >= limit:
            break
    return items


def _reject_if_named(diagnosis: str, *parts: str) -> None:
    blob = "\n".join(parts)
    if contains_diagnosis(blob, diagnosis):
        raise HTTPException(
            status_code=status.HTTP_502_BAD_GATEWAY,
            detail="The case assistant revealed the practice diagnosis and the case was not saved.",
        )


def _generated_case(specialty: str, difficulty: str) -> dict:
    request = (
        f"Specialty: {specialty}\n"
        f"Difficulty: {difficulty}\n"
        "Write one fictional practice case. Do not use a real patient's name."
    )
    raw = _complete(CASE_SYSTEM, request, 1800)
    try:
        data = _parse_object(raw)
    except HTTPException as exc:
        if exc.status_code != status.HTTP_502_BAD_GATEWAY:
            raise
        raw = _complete(
            "Return one valid JSON object and nothing else. Keep the same case content.",
            raw[:6000],
            1800,
        )
        data = _parse_object(raw)
    hidden = data.get("hidden_case")
    if not isinstance(hidden, dict):
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=UNUSABLE)
    diagnosis = _text_field(hidden, "diagnosis", min_len=4, max_len=200)
    rubric = _text_field(hidden, "rubric", min_len=8, max_len=8000)
    history_facts = _text_field(hidden, "history_facts", min_len=8, max_len=8000)
    exam_facts = _text_field(hidden, "exam_facts", min_len=8, max_len=8000)
    expected = _text_field(hidden, "expected_management", min_len=8, max_len=8000)
    findings = _string_map(hidden.get("findings"), required=False)
    title = _text_field(data, "title", min_len=3, max_len=180)
    chief = _text_field(data, "chief_complaint", min_len=3, max_len=500)
    opening = _text_field(data, "opening", min_len=3, max_len=2000)
    vitals = _string_map(data.get("vitals"), required=True)
    _reject_if_named(
        diagnosis,
        title,
        chief,
        opening,
        " ".join(vitals.values()),
        history_facts,
        exam_facts,
        " ".join(findings.values()),
    )
    return {
        "title": title,
        "chief_complaint": chief,
        "opening": opening,
        "vitals": vitals,
        "hidden_case": _scrub(
            {
                "diagnosis": diagnosis,
                "rubric": rubric,
                "history_facts": history_facts,
                "exam_facts": exam_facts,
                "findings": findings,
                "expected_management": expected,
            }
        ),
    }


def _guard_reply(reply: str, diagnosis: str) -> str:
    text = reply.strip()
    if not text:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=UNUSABLE)
    if contains_diagnosis(text, diagnosis):
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=LEAKED)
    return text


def _diagnosis(case: StudentClinicalCase) -> str:
    hidden = case.hidden_case if isinstance(case.hidden_case, dict) else {}
    return str(hidden.get("diagnosis") or "").strip()


def _save_turn(db: Session, case: StudentClinicalCase, kind: str, prompt: str, response: str) -> dict:
    now = datetime.utcnow()
    turn = StudentClinicalCaseTurn(
        id=uuid.uuid4(),
        case_id=case.id,
        kind=kind,
        prompt=prompt,
        response=response,
        created_at=now,
    )
    case.updated_at = now
    db.add(turn)
    db.commit()
    db.refresh(turn)
    payload = {"turn": serialize_case_turn(turn)}
    return payload


def list_cases(db: Session, user) -> dict:
    rows = (
        db.query(StudentClinicalCase)
        .filter(StudentClinicalCase.owner_user_id == user.id)
        .order_by(StudentClinicalCase.updated_at.desc(), StudentClinicalCase.id.desc())
        .all()
    )
    return {"cases": [serialize_case_summary(row) for row in rows]}


def create_case(db: Session, user, specialty: str | None, difficulty: str | None) -> dict:
    chosen_specialty = _choice(specialty, CASE_SPECIALTIES, "specialty")
    chosen_difficulty = _choice(difficulty, CASE_DIFFICULTIES, "difficulty")
    generated = _generated_case(chosen_specialty, chosen_difficulty)
    now = datetime.utcnow()
    case = StudentClinicalCase(
        id=uuid.uuid4(),
        owner_user_id=user.id,
        specialty=chosen_specialty,
        difficulty=chosen_difficulty,
        status="active",
        title=generated["title"],
        chief_complaint=generated["chief_complaint"],
        opening=generated["opening"],
        vitals=generated["vitals"],
        hidden_case=generated["hidden_case"],
        submission=None,
        debrief=None,
        created_at=now,
        updated_at=now,
    )
    db.add(case)
    db.commit()
    db.refresh(case)
    return serialize_case_opening(case)


def _load_documents(db: Session, case_id) -> list[StudentClinicalCaseDocument]:
    return (
        db.query(StudentClinicalCaseDocument)
        .filter(StudentClinicalCaseDocument.case_id == case_id)
        .order_by(StudentClinicalCaseDocument.created_at.asc(), StudentClinicalCaseDocument.id.asc())
        .all()
    )


def _detail(db: Session, case: StudentClinicalCase) -> dict:
    return serialize_case_detail(case, _load_turns(db, case.id), _load_documents(db, case.id))


def get_case(db: Session, user, case_id: str) -> dict:
    case = require_owner(db, user, case_id)
    return _detail(db, case)


def history_turn(db: Session, user, case_id: str, prompt: str | None) -> dict:
    case = require_owner(db, user, case_id)
    _require_active(case)
    question = _prompt(prompt)
    hidden = case.hidden_case if isinstance(case.hidden_case, dict) else {}
    reply = _complete(
        HISTORY_SYSTEM,
        (
            f"Chief complaint: {case.chief_complaint}\n"
            f"Opening statement: {case.opening}\n\n"
            "History facts:\n"
            f"{hidden.get('history_facts') or ''}\n\n"
            "Exam facts:\n"
            f"{hidden.get('exam_facts') or ''}\n\n"
            f"Student question: {question}"
        ),
        500,
    )
    safe = _guard_reply(reply, _diagnosis(case))
    return _save_turn(db, case, "history", question, safe)


def match_finding(prompt: str, findings: dict) -> str | None:
    text = prompt.strip().casefold()
    best = None
    best_len = 0
    for key, value in findings.items():
        label = str(key).strip()
        if not label:
            continue
        folded = label.casefold()
        if folded == text or folded in text or (len(text) >= 3 and text in folded):
            if len(label) > best_len:
                best = "" if value is None else str(value).strip()
                best_len = len(label)
    return best or None


def workup_turn(db: Session, user, case_id: str, prompt: str | None) -> dict:
    case = require_owner(db, user, case_id)
    _require_active(case)
    question = _prompt(prompt)
    hidden = case.hidden_case if isinstance(case.hidden_case, dict) else {}
    findings = hidden.get("findings") if isinstance(hidden.get("findings"), dict) else {}
    matched = match_finding(question, findings)
    reply = matched or NOT_OBTAINED
    safe = _guard_reply(reply, _diagnosis(case))
    return _save_turn(db, case, "workup", question, safe)


def _assessment(payload: dict) -> dict:
    if not isinstance(payload, dict):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Enter an assessment.")
    primary = " ".join(str(payload.get("primary_diagnosis") or "").split())
    management = " ".join(str(payload.get("management_plan") or "").split())
    raw_differentials = payload.get("differentials")
    if raw_differentials is None:
        raw_differentials = []
    if not isinstance(raw_differentials, list) or len(raw_differentials) > MAX_DIFFERENTIALS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Enter at most 5 differentials.",
        )
    differentials = []
    for item in raw_differentials:
        text = " ".join(str(item).split())
        if not text or len(text) > 300:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Each differential must be 1 to 300 characters.",
            )
        differentials.append(text)
    if not primary or len(primary) > 1000 or not management or len(management) > 4000:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Enter a primary diagnosis and a management plan.",
        )
    return {
        "primary_diagnosis": primary,
        "differentials": differentials,
        "management_plan": management,
    }


def _grade(case: StudentClinicalCase, submission: dict) -> dict:
    hidden = case.hidden_case if isinstance(case.hidden_case, dict) else {}
    raw = _complete(
        GRADE_SYSTEM,
        (
            f"Diagnosis: {hidden.get('diagnosis') or ''}\n"
            f"Rubric: {hidden.get('rubric') or ''}\n"
            f"Expected management: {hidden.get('expected_management') or ''}\n"
            f"Primary diagnosis: {submission['primary_diagnosis']}\n"
            f"Differentials: {', '.join(submission['differentials']) or 'none'}\n"
            f"Management plan: {submission['management_plan']}"
        ),
        1200,
    )
    data = _parse_object(raw)
    correct = _text_field(data, "correct", min_len=1, max_len=4000)
    return {
        "correct": correct,
        "missed_red_flags": _string_list(data.get("missed_red_flags"), 8),
        "learning_points": _string_list(data.get("learning_points"), 8),
        "diagnosis": _diagnosis(case),
        "disclaimer": STUDY_DISCLAIMER,
    }


def submit_case(db: Session, user, case_id: str, payload: dict) -> dict:
    case = require_owner(db, user, case_id)
    _require_active(case)
    submission = _assessment(payload)
    debrief = _grade(case, submission)
    case.submission = submission
    case.debrief = debrief
    case.status = "submitted"
    case.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(case)
    return _detail(db, case)


MAX_NOTE_CHARS = 20_000


def _document_name(raw: str, kind: str, fallback: str) -> str:
    cleaned = Path(raw or "").name.replace("\x00", "").strip()
    cleaned = "".join(ch if ch.isalnum() or ch in "._- " else "_" for ch in cleaned).strip("._ ")[:180]
    if not cleaned:
        cleaned = fallback
    suffix = Path(cleaned).suffix.lower()
    if kind == "pdf" and suffix != ".pdf":
        cleaned = f"{Path(cleaned).stem or 'document'}.pdf"
    elif kind == "note" and suffix != ".txt":
        cleaned = f"{Path(cleaned).stem or 'note'}.txt"
    elif kind == "image" and suffix not in {".png", ".jpg", ".jpeg", ".webp"}:
        cleaned = f"{Path(cleaned).stem or 'image'}.png"
    return cleaned


def _owned_document(db: Session, user, case_id: str, document_id: str) -> tuple[StudentClinicalCase, StudentClinicalCaseDocument]:
    case = require_owner(db, user, case_id)
    try:
        parsed = UUID(str(document_id))
    except (ValueError, TypeError) as exc:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.") from exc
    document = (
        db.query(StudentClinicalCaseDocument)
        .filter(
            StudentClinicalCaseDocument.id == parsed,
            StudentClinicalCaseDocument.case_id == case.id,
        )
        .one_or_none()
    )
    if document is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Document not found.")
    return case, document


def upload_case_document(
    db: Session,
    user,
    case_id: str,
    data: bytes,
    filename: str,
    content_type: str | None,
) -> dict:
    case = require_owner(db, user, case_id)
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
    now = datetime.utcnow()
    document = StudentClinicalCaseDocument(
        id=uuid.uuid4(),
        case_id=case.id,
        filename=safe_name,
        kind=kind,
        content_type=normalized,
        byte_size=len(data),
        body=data.decode("utf-8") if kind == "note" else None,
        storage_backend=backend,
        storage_key=storage_key,
        created_at=now,
        updated_at=now,
    )
    case.updated_at = now
    db.add(document)
    db.commit()
    db.refresh(document)
    return {"document": serialize_case_document(document)}


def update_case_document(db: Session, user, case_id: str, document_id: str, payload: dict) -> dict:
    case, document = _owned_document(db, user, case_id, document_id)
    if not isinstance(payload, dict):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Invalid document update.")
    filename = payload.get("filename")
    body = payload.get("body")
    if filename is None and body is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Nothing to update.")
    if filename is not None:
        document.filename = _document_name(str(filename), document.kind, document.filename)
    if body is not None:
        if document.kind != "note":
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Only text notes can be edited. Rename the file, or upload a new one.",
            )
        text = str(body)
        if len(text) > MAX_NOTE_CHARS:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail=f"Notes must be {MAX_NOTE_CHARS} characters or fewer.",
            )
        encoded = text.encode("utf-8")
        backend, storage_key = store_analyser_file(
            encoded,
            filename=document.filename,
            content_type="text/plain",
            owner_id=str(user.id),
        )
        _delete_stored_file(document.storage_backend, document.storage_key)
        document.body = text
        document.byte_size = len(encoded)
        document.storage_backend = backend
        document.storage_key = storage_key
        document.content_type = "text/plain"
    now = datetime.utcnow()
    document.updated_at = now
    case.updated_at = now
    db.commit()
    db.refresh(document)
    return {"document": serialize_case_document(document)}


def replace_case_document(
    db: Session,
    user,
    case_id: str,
    document_id: str,
    data: bytes,
    filename: str,
    content_type: str | None,
) -> dict:
    """Replace the stored file for a document the student already uploaded."""
    case, document = _owned_document(db, user, case_id, document_id)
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
    _delete_stored_file(document.storage_backend, document.storage_key)
    now = datetime.utcnow()
    document.filename = safe_name
    document.kind = kind
    document.content_type = normalized
    document.byte_size = len(data)
    document.body = data.decode("utf-8") if kind == "note" else None
    document.storage_backend = backend
    document.storage_key = storage_key
    document.updated_at = now
    case.updated_at = now
    db.commit()
    db.refresh(document)
    return {"document": serialize_case_document(document)}


def delete_case_document(db: Session, user, case_id: str, document_id: str) -> dict:
    case, document = _owned_document(db, user, case_id, document_id)
    _delete_stored_file(document.storage_backend, document.storage_key)
    db.delete(document)
    case.updated_at = datetime.utcnow()
    db.commit()
    return {"deleted": True, "id": str(document.id)}
