"""Flashcards and quizzes for one student. Answers stay off the quiz payload."""

from __future__ import annotations

import json
import os
import re
import uuid
from datetime import datetime
from uuid import UUID

from fastapi import HTTPException, status
from sqlalchemy.orm import Session

from src.llm.claude_client_factory import (
    bedrock_message_text,
    get_bedrock_client,
    resolve_bedrock_model_id,
)
from modules.student.analyser_service import require_owner as require_document_owner
from modules.student.models import StudentStudyDeck
from modules.student.schemas import (
    STUDY_EXAMS,
    STUDY_KINDS,
    serialize_study_deck,
    serialize_study_run,
    serialize_study_summary,
)
from modules.student.search_service import MEDICAL_ONLY_NOTICE, is_medical_query

MAX_TOPIC_CHARS = 1000
FLASHCARD_COUNT = 8
QUIZ_COUNT = 5
MAX_ATTEMPTS = 20
EXCERPT_CHARS = 12_000
NOT_FOUND = "Deck not found."
UNUSABLE = "The study assistant returned an unusable response."
UNAVAILABLE = "The study assistant is unavailable."

FLASH_SYSTEM = (
    "You write active-recall flashcards for a medical student from the supplied material only. "
    "Return one JSON object and nothing else. Keys: title, cards. "
    "cards must contain exactly 8 objects with keys front, back, and explanation. "
    "Do not invent facts that are not supported by the material."
)
QUIZ_SYSTEM = (
    "You write clinical vignette multiple-choice questions for a medical student from the supplied material only. "
    "Return one JSON object and nothing else. Keys: title, questions. "
    "questions must contain exactly 5 objects with keys stem, options, correct_index, and rationale. "
    "options is an array of exactly 4 strings. correct_index is 0, 1, 2, or 3. "
    "Do not invent facts that are not supported by the material."
)


def _as_uuid(value) -> UUID | None:
    if isinstance(value, UUID):
        return value
    try:
        return UUID(str(value))
    except (TypeError, ValueError):
        return None


def _load_deck(db: Session, deck_id: str) -> StudentStudyDeck | None:
    parsed = _as_uuid(deck_id)
    if parsed is None:
        return None
    return db.query(StudentStudyDeck).filter(StudentStudyDeck.id == parsed).one_or_none()


def require_owner(db: Session, user, deck_id: str) -> StudentStudyDeck:
    deck = _load_deck(db, deck_id)
    if deck is None or str(deck.owner_user_id) != str(user.id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=NOT_FOUND)
    return deck


def _complete(system: str, user_text: str) -> str:
    client = get_bedrock_client()
    if client is None:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=UNAVAILABLE)
    model = resolve_bedrock_model_id(os.getenv("DIA_BEDROCK_MODEL", ""))
    try:
        response = client.messages.create(
            model=model,
            max_tokens=1800,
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


def _flashcards(data: dict) -> list[dict]:
    cards = data.get("cards")
    if not isinstance(cards, list) or len(cards) != FLASHCARD_COUNT:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=UNUSABLE)
    cleaned = []
    for card in cards:
        if not isinstance(card, dict):
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=UNUSABLE)
        front = " ".join(str(card.get("front") or "").split())
        back = " ".join(str(card.get("back") or "").split())
        explanation = " ".join(str(card.get("explanation") or "").split())
        if not front or not back or not explanation:
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=UNUSABLE)
        cleaned.append({"front": front, "back": back, "explanation": explanation})
    return cleaned


def _questions(data: dict) -> list[dict]:
    questions = data.get("questions")
    if not isinstance(questions, list) or len(questions) != QUIZ_COUNT:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=UNUSABLE)
    cleaned = []
    for question in questions:
        if not isinstance(question, dict):
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=UNUSABLE)
        stem = " ".join(str(question.get("stem") or "").split())
        options = question.get("options")
        rationale = " ".join(str(question.get("rationale") or "").split())
        index = question.get("correct_index")
        if (
            not stem
            or not rationale
            or not isinstance(options, list)
            or len(options) != 4
            or isinstance(index, bool)
            or not isinstance(index, int)
            or index not in range(4)
        ):
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=UNUSABLE)
        labels = [" ".join(str(option).split()) for option in options]
        if any(not label for label in labels):
            raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=UNUSABLE)
        cleaned.append(
            {"stem": stem, "options": labels, "correct_index": index, "rationale": rationale}
        )
    return cleaned


def _source_request(payload: dict) -> tuple[str, str | None, object | None]:
    if not isinstance(payload, dict):
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Choose a topic or a document.")
    topic = " ".join(str(payload.get("topic") or "").split())
    document_id = str(payload.get("document_id") or "").strip()
    has_topic = bool(topic)
    has_document = bool(document_id)
    if has_topic == has_document:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Choose a topic or one of your documents.",
        )
    kind = str(payload.get("kind") or "").strip()
    if kind not in STUDY_KINDS:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Choose flashcards or a quiz.")
    exam = str(payload.get("exam") or "").strip()
    if kind == "quiz":
        if exam not in STUDY_EXAMS:
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Choose a valid exam style.")
    elif exam:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Flashcards do not use an exam style.")
    if has_topic and len(topic) > MAX_TOPIC_CHARS:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="That topic is too long.")
    return kind, topic or None, document_id or None


def list_decks(db: Session, user) -> dict:
    rows = (
        db.query(StudentStudyDeck)
        .filter(StudentStudyDeck.owner_user_id == user.id)
        .order_by(StudentStudyDeck.updated_at.desc(), StudentStudyDeck.id.desc())
        .all()
    )
    return {"decks": [serialize_study_summary(row) for row in rows]}


def get_deck(db: Session, user, deck_id: str) -> dict:
    return serialize_study_deck(require_owner(db, user, deck_id))


def delete_deck(db: Session, user, deck_id: str) -> dict:
    deck = require_owner(db, user, deck_id)
    db.delete(deck)
    db.commit()
    return {"deleted": True}


def create_deck(db: Session, user, payload: dict) -> dict:
    kind, topic, document_id = _source_request(payload)
    exam = str(payload.get("exam") or "").strip() or None
    material = topic
    source = "topic"
    owned_document_id = None
    if document_id:
        document = require_document_owner(db, user, document_id)
        material = (document.extracted_text or "").strip()
        if not material:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="This document has no text to study.",
            )
        source = "document"
        owned_document_id = document.id
        material = material[:EXCERPT_CHARS]
    elif not is_medical_query(topic or ""):
        return serialize_study_run(accepted=False, notice=MEDICAL_ONLY_NOTICE, deck=None)
    system = FLASH_SYSTEM if kind == "flashcards" else QUIZ_SYSTEM
    exam_line = f"Exam style: {exam}\n" if exam else ""
    raw = _complete(system, f"{exam_line}Material:\n{material}")
    try:
        data = _parse_object(raw)
    except HTTPException as exc:
        if exc.status_code != status.HTTP_502_BAD_GATEWAY:
            raise
        raw = _complete("Return one valid JSON object and nothing else. Keep the same content.", raw[:6000])
        data = _parse_object(raw)
    cards = _flashcards(data) if kind == "flashcards" else _questions(data)
    title = " ".join(str(data.get("title") or "").split()) or (topic or "Study deck")
    now = datetime.utcnow()
    deck = StudentStudyDeck(
        id=uuid.uuid4(),
        owner_user_id=user.id,
        kind=kind,
        source=source,
        topic=topic if source == "topic" else None,
        document_id=owned_document_id,
        exam=exam if kind == "quiz" else None,
        title=title[:200],
        cards=cards,
        attempts=[],
        created_at=now,
        updated_at=now,
    )
    db.add(deck)
    db.commit()
    db.refresh(deck)
    return serialize_study_run(accepted=True, notice=None, deck=deck)


def record_attempt(db: Session, user, deck_id: str, payload: dict) -> dict:
    deck = require_owner(db, user, deck_id)
    cards = deck.cards if isinstance(deck.cards, list) else []
    if deck.kind == "quiz":
        answers = payload.get("answers") if isinstance(payload, dict) else None
        if not isinstance(answers, list) or len(answers) != len(cards):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Answer every question.")
        missed = []
        correct = 0
        for index, card in enumerate(cards):
            selected = answers[index]
            if isinstance(selected, bool) or not isinstance(selected, int) or selected not in range(4):
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Choose one option for each question.")
            if selected == card["correct_index"]:
                correct += 1
                continue
            missed.append(
                {
                    "index": index,
                    "stem": card["stem"],
                    "selected": selected,
                    "correct_index": card["correct_index"],
                    "rationale": card["rationale"],
                }
            )
    else:
        marks = payload.get("marks") if isinstance(payload, dict) else None
        if not isinstance(marks, list) or len(marks) != len(cards):
            raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Mark every card.")
        seen: set[int] = set()
        known = {}
        for mark in marks:
            if not isinstance(mark, dict) or not isinstance(mark.get("index"), int):
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Mark every card.")
            index = mark["index"]
            if index not in range(len(cards)) or index in seen or not isinstance(mark.get("known"), bool):
                raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Mark every card.")
            seen.add(index)
            known[index] = mark["known"]
        missed = []
        correct = 0
        for index, card in enumerate(cards):
            if known[index]:
                correct += 1
                continue
            missed.append(
                {
                    "index": index,
                    "front": card["front"],
                    "back": card["back"],
                    "explanation": card["explanation"],
                }
            )
    attempt = {"correct": correct, "total": len(cards), "missed": missed}
    history = list(deck.attempts or [])
    history.append(attempt)
    deck.attempts = history[-MAX_ATTEMPTS:]
    deck.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(deck)
    return serialize_study_deck(deck)
