"""Public student profile and global chat payloads. Contact fields are absent."""

from __future__ import annotations

from datetime import datetime
from typing import Any

PUBLIC_PROFILE_KEYS = ("id", "full_name", "institution", "course_year", "interests")
FORBIDDEN_PUBLIC_KEYS = frozenset(
    {
        "email",
        "phone",
        "phone_e164",
        "password",
        "password_hash",
    }
)


def serialize_public_profile(profile: Any) -> dict:
    """Academic fields only. Email and phone on the user row are never copied."""
    interests = getattr(profile, "interests", None) or []
    payload = {
        "id": str(profile.user_id),
        "full_name": profile.full_name,
        "institution": profile.institution,
        "course_year": profile.course_year,
        "interests": [str(item) for item in interests],
    }
    if set(payload) != set(PUBLIC_PROFILE_KEYS):
        raise RuntimeError("Student public profile keys drifted from the allowlist.")
    if not FORBIDDEN_PUBLIC_KEYS.isdisjoint(payload):
        raise RuntimeError("Student public profile included a contact field.")
    return payload


STUDY_TOPICS = (
    "Anatomy",
    "Physiology",
    "Pathology",
    "Pharmacology",
    "Clinical Cases",
    "Research",
)

ATTACHMENT_KEYS = ("kind", "filename", "content_type", "byte_size")
CHAT_MESSAGE_KEYS = (
    "id",
    "created_at",
    "body",
    "attachment",
    "author",
    "topic",
    "saved",
    "channel_id",
    "channel_slug",
)

CHANNEL_KEYS = (
    "id",
    "slug",
    "name",
    "kind",
    "specialty_tag",
    "joined",
    "subtitle",
    "my_role",
    "join_policy",
)


def _reject_contact_fields(value: Any) -> None:
    if isinstance(value, dict):
        leaked = FORBIDDEN_PUBLIC_KEYS.intersection(value)
        if leaked:
            raise RuntimeError("Student chat payload included a contact field.")
        for item in value.values():
            _reject_contact_fields(item)
    elif isinstance(value, list):
        for item in value:
            _reject_contact_fields(item)


def serialize_channel(
    channel: Any,
    *,
    joined: bool,
    institution_hint: str | None = None,
    my_role: str | None = None,
    include_invite_code: bool = False,
) -> dict:
    subtitle = None
    kind = getattr(channel, "kind", "") or ""
    if kind == "general":
        subtitle = institution_hint or "Student lounge — chat history is only for this room"
    elif kind == "specialty":
        subtitle = "Separate chat history for this specialty"
    elif kind == "private_group":
        subtitle = "Separate chat history for this study group"

    payload = {
        "id": str(channel.id),
        "slug": channel.slug,
        "name": channel.name,
        "kind": kind,
        "specialty_tag": getattr(channel, "specialty_tag", None),
        "joined": bool(joined),
        "subtitle": subtitle,
        "my_role": my_role,
        "join_policy": getattr(channel, "join_policy", None) or "open",
    }
    if include_invite_code and my_role in {"owner", "moderator"}:
        code = getattr(channel, "invite_code", None)
        if code:
            payload["invite_code"] = code
    if set(payload.keys()) - {"invite_code"} != set(CHANNEL_KEYS):
        raise RuntimeError("Student community channel keys drifted from the allowlist.")
    return payload


def serialize_chat_message(
    message: Any,
    profile: Any,
    *,
    saved: bool = False,
    channel_id: str | None = None,
    channel_slug: str | None = None,
) -> dict:
    """Chat row plus the academic profile. Storage keys and contact fields stay out.

    Direct messages have no study topic and are never bookmarked, so those
    fields are null and false. Global chat sets both from the row and the viewer.
    """
    attachment = None
    kind = getattr(message, "attachment_kind", None) or "none"
    if kind != "none":
        attachment = {
            "kind": kind,
            "filename": message.original_filename,
            "content_type": message.content_type,
            "byte_size": message.byte_size,
        }
        if set(attachment) != set(ATTACHMENT_KEYS):
            raise RuntimeError("Student attachment keys drifted from the allowlist.")
    created = getattr(message, "created_at", None)
    topic = getattr(message, "topic", None)
    cid = channel_id if channel_id is not None else getattr(message, "channel_id", None)
    payload = {
        "id": str(message.id),
        "created_at": created.isoformat() if isinstance(created, datetime) else created,
        "body": message.body,
        "attachment": attachment,
        "author": serialize_public_profile(profile),
        "topic": topic if topic in STUDY_TOPICS else None,
        "saved": bool(saved),
        "channel_id": str(cid) if cid else None,
        "channel_slug": channel_slug,
    }
    if set(payload) != set(CHAT_MESSAGE_KEYS):
        raise RuntimeError("Student chat message keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload


DIRECT_THREAD_KEYS = ("id", "updated_at", "classmate", "preview", "last_message_at")


def _iso(value: Any) -> str | None:
    if isinstance(value, datetime):
        return value.isoformat()
    return value


def message_preview(message: Any) -> str:
    body = (getattr(message, "body", None) or "").strip()
    if body:
        return body[:140]
    kind = getattr(message, "attachment_kind", None) or "none"
    filename = getattr(message, "original_filename", None) or "attachment"
    if kind == "pdf":
        return f"PDF: {filename}"[:140]
    if kind == "note":
        return f"Note: {filename}"[:140]
    if kind == "video":
        return f"Video: {filename}"[:140]
    return ""


def serialize_direct_thread(thread: Any, classmate: Any, latest: Any | None) -> dict:
    payload = {
        "id": str(thread.id),
        "updated_at": _iso(getattr(thread, "updated_at", None)),
        "classmate": serialize_public_profile(classmate),
        "preview": message_preview(latest) if latest is not None else "",
        "last_message_at": _iso(getattr(latest, "created_at", None)) if latest is not None else None,
    }
    if set(payload) != set(DIRECT_THREAD_KEYS):
        raise RuntimeError("Student direct thread keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload


WORKSPACE_KEYS = PUBLIC_PROFILE_KEYS + (
    "streak_days",
    "chat_messages",
    "documents",
    "saved_notes",
)


def serialize_workspace(
    profile: Any,
    *,
    streak_days: int,
    chat_messages: int,
    documents: int,
    saved_notes: int,
) -> dict:
    """Academic profile plus this student's own activity counts."""
    payload = serialize_public_profile(profile)
    payload["streak_days"] = int(streak_days)
    payload["chat_messages"] = int(chat_messages)
    payload["documents"] = int(documents)
    payload["saved_notes"] = int(saved_notes)
    if set(payload) != set(WORKSPACE_KEYS):
        raise RuntimeError("Student workspace keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload


def serialize_directory(profiles: list[Any]) -> dict:
    payload = {"students": [serialize_public_profile(profile) for profile in profiles]}
    _reject_contact_fields(payload)
    return payload


ANALYSER_DOCUMENT_KEYS = (
    "id",
    "filename",
    "kind",
    "content_type",
    "byte_size",
    "page_count",
    "created_at",
)
ANALYSER_MESSAGE_KEYS = ("id", "role", "body", "created_at")


def serialize_analyser_document(document: Any) -> dict:
    payload = {
        "id": str(document.id),
        "filename": document.filename,
        "kind": document.kind,
        "content_type": document.content_type,
        "byte_size": document.byte_size,
        "page_count": document.page_count,
        "created_at": _iso(getattr(document, "created_at", None)),
    }
    if set(payload) != set(ANALYSER_DOCUMENT_KEYS):
        raise RuntimeError("Student analyser document keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload


def serialize_analyser_message(message: Any) -> dict:
    payload = {
        "id": str(message.id),
        "role": message.role,
        "body": message.body,
        "created_at": _iso(getattr(message, "created_at", None)),
    }
    if set(payload) != set(ANALYSER_MESSAGE_KEYS):
        raise RuntimeError("Student analyser message keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload


def serialize_analyser_detail(document: Any, messages: list[Any]) -> dict:
    payload = {
        "document": serialize_analyser_document(document),
        "messages": [serialize_analyser_message(message) for message in messages],
    }
    _reject_contact_fields(payload)
    return payload


SEARCH_RESPONSE_KEYS = ("accepted", "notice", "query", "answers")
SEARCH_ANSWER_KEYS = ("point", "source")
SEARCH_SOURCE_KEYS = ("title", "url", "published")


def serialize_search_response(
    *,
    accepted: bool,
    notice: str | None,
    query: str,
    answers: list[dict],
) -> dict:
    """Cited study points only. Contact fields are never part of this payload."""
    payload = {
        "accepted": accepted,
        "notice": notice,
        "query": query,
        "answers": answers,
    }
    if set(payload) != set(SEARCH_RESPONSE_KEYS):
        raise RuntimeError("Student search keys drifted from the allowlist.")
    for answer in answers:
        if set(answer) != set(SEARCH_ANSWER_KEYS):
            raise RuntimeError("Student search answer keys drifted from the allowlist.")
        source = answer.get("source")
        if not isinstance(source, dict) or set(source) != set(SEARCH_SOURCE_KEYS):
            raise RuntimeError("Student search source keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload


CASE_SPECIALTIES = (
    "Cardiology",
    "Pulmonology",
    "Neurology",
    "Gastroenterology",
    "Infectious Disease",
    "Emergency Medicine",
)
CASE_DIFFICULTIES = ("Pre-Clinical", "Clinical Clerkship", "Intern")
STUDY_DISCLAIMER = (
    "This is a practice case for study. It is not a diagnosis or treatment for a real patient."
)

CASE_SUMMARY_KEYS = (
    "id",
    "specialty",
    "difficulty",
    "status",
    "title",
    "chief_complaint",
    "updated_at",
)
CASE_OPENING_KEYS = (
    "id",
    "specialty",
    "difficulty",
    "status",
    "title",
    "chief_complaint",
    "opening",
    "vitals",
    "created_at",
    "updated_at",
)
CASE_DETAIL_KEYS = CASE_OPENING_KEYS + ("turns", "submission", "debrief", "documents")
CASE_DOCUMENT_KEYS = (
    "id",
    "filename",
    "kind",
    "content_type",
    "byte_size",
    "body",
    "updated_at",
)
CASE_TURN_KEYS = ("id", "kind", "prompt", "response", "created_at")
CASE_DEBRIEF_KEYS = (
    "correct",
    "missed_red_flags",
    "learning_points",
    "diagnosis",
    "disclaimer",
)
CASE_SUBMISSION_KEYS = ("primary_diagnosis", "differentials", "management_plan")


def _string_map(value: Any) -> dict[str, str]:
    if not isinstance(value, dict):
        return {}
    cleaned: dict[str, str] = {}
    for key, item in value.items():
        name = str(key).strip()
        if not name or name.casefold() in FORBIDDEN_PUBLIC_KEYS:
            continue
        cleaned[name] = "" if item is None else str(item)
    return cleaned


def serialize_case_summary(case: Any) -> dict:
    payload = {
        "id": str(case.id),
        "specialty": case.specialty,
        "difficulty": case.difficulty,
        "status": case.status,
        "title": case.title,
        "chief_complaint": case.chief_complaint,
        "updated_at": _iso(getattr(case, "updated_at", None)),
    }
    if set(payload) != set(CASE_SUMMARY_KEYS):
        raise RuntimeError("Student case summary keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload


def serialize_case_opening(case: Any) -> dict:
    """Public opening only. The hidden case column is never copied."""
    payload = {
        "id": str(case.id),
        "specialty": case.specialty,
        "difficulty": case.difficulty,
        "status": case.status,
        "title": case.title,
        "chief_complaint": case.chief_complaint,
        "opening": case.opening,
        "vitals": _string_map(getattr(case, "vitals", None)),
        "created_at": _iso(getattr(case, "created_at", None)),
        "updated_at": _iso(getattr(case, "updated_at", None)),
    }
    if set(payload) != set(CASE_OPENING_KEYS):
        raise RuntimeError("Student case opening keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload


def serialize_case_turn(turn: Any) -> dict:
    payload = {
        "id": str(turn.id),
        "kind": turn.kind,
        "prompt": turn.prompt,
        "response": turn.response,
        "created_at": _iso(getattr(turn, "created_at", None)),
    }
    if set(payload) != set(CASE_TURN_KEYS):
        raise RuntimeError("Student case turn keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload


def serialize_case_submission(raw: Any) -> dict | None:
    if not isinstance(raw, dict):
        return None
    differentials = raw.get("differentials") or []
    payload = {
        "primary_diagnosis": str(raw.get("primary_diagnosis") or ""),
        "differentials": [str(item) for item in differentials],
        "management_plan": str(raw.get("management_plan") or ""),
    }
    if set(payload) != set(CASE_SUBMISSION_KEYS):
        raise RuntimeError("Student case submission keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload


def serialize_case_debrief(raw: Any) -> dict | None:
    if not isinstance(raw, dict):
        return None
    flags = raw.get("missed_red_flags") or []
    points = raw.get("learning_points") or []
    payload = {
        "correct": str(raw.get("correct") or ""),
        "missed_red_flags": [str(item) for item in flags],
        "learning_points": [str(item) for item in points],
        "diagnosis": str(raw.get("diagnosis") or ""),
        "disclaimer": STUDY_DISCLAIMER,
    }
    if set(payload) != set(CASE_DEBRIEF_KEYS):
        raise RuntimeError("Student case debrief keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload


def serialize_case_document(document: Any) -> dict:
    payload = {
        "id": str(document.id),
        "filename": document.filename,
        "kind": document.kind,
        "content_type": document.content_type,
        "byte_size": int(document.byte_size or 0),
        "body": document.body if document.kind == "note" else None,
        "updated_at": _iso(getattr(document, "updated_at", None)),
    }
    if set(payload) != set(CASE_DOCUMENT_KEYS):
        raise RuntimeError("Student case document keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload


def serialize_case_detail(case: Any, turns: list[Any], documents: list[Any] | None = None) -> dict:
    payload = serialize_case_opening(case)
    payload["turns"] = [serialize_case_turn(turn) for turn in turns]
    payload["submission"] = serialize_case_submission(getattr(case, "submission", None))
    payload["debrief"] = (
        serialize_case_debrief(getattr(case, "debrief", None))
        if getattr(case, "status", None) == "submitted"
        else None
    )
    payload["documents"] = [serialize_case_document(document) for document in (documents or [])]
    if set(payload) != set(CASE_DETAIL_KEYS):
        raise RuntimeError("Student case detail keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload


STUDY_SUPPORT_DISCLAIMER = (
    "This is study support for a medical student. It is not a diagnosis, a prescription, "
    "or a substitute for a course."
)
RESEARCH_MODES = ("synthesis", "protocol")
STUDY_KINDS = ("flashcards", "quiz")
STUDY_EXAMS = ("USMLE", "NEET-PG", "MBBS")
RESEARCH_SOURCE_KEYS = ("title", "url", "published")
RESEARCH_CLAIM_KEYS = ("text", "source")
RESEARCH_SYNTHESIS_KEYS = ("consensus", "controversies", "gaps")
RESEARCH_PICO_KEYS = ("population", "intervention", "comparison", "outcome")
RESEARCH_SECTION_KEYS = ("heading", "text", "sources")
RESEARCH_PROTOCOL_KEYS = ("pico", "sections")
RESEARCH_BODY_KEYS = ("synthesis", "protocol")
RESEARCH_BRIEF_KEYS = (
    "id",
    "mode",
    "query",
    "title",
    "sources",
    "body",
    "disclaimer",
    "created_at",
)
RESEARCH_SUMMARY_KEYS = ("id", "mode", "title", "query", "created_at")
RESEARCH_RUN_KEYS = ("accepted", "notice", "query", "mode", "brief")
STUDY_SCORE_KEYS = ("correct", "total")
FLASH_CARD_KEYS = ("front", "back", "explanation")
QUIZ_CARD_KEYS = ("stem", "options")
FLASH_MISSED_KEYS = ("index", "front", "back", "explanation")
QUIZ_MISSED_KEYS = ("index", "stem", "selected", "correct_index", "rationale")
STUDY_DECK_KEYS = (
    "id",
    "kind",
    "source",
    "topic",
    "document_id",
    "exam",
    "title",
    "cards",
    "latest_score",
    "missed",
    "disclaimer",
    "created_at",
    "updated_at",
)
STUDY_SUMMARY_KEYS = ("id", "kind", "title", "source", "exam", "latest_score", "updated_at")
STUDY_RUN_KEYS = ("accepted", "notice", "deck")


def _research_source(raw: Any) -> dict | None:
    if not isinstance(raw, dict):
        return None
    payload = {
        "title": str(raw.get("title") or "Medical source"),
        "url": str(raw.get("url") or ""),
        "published": raw.get("published") if raw.get("published") else None,
    }
    if set(payload) != set(RESEARCH_SOURCE_KEYS) or not payload["url"]:
        return None
    return payload


def _research_claims(items: Any) -> list[dict]:
    claims: list[dict] = []
    for item in items or []:
        if not isinstance(item, dict):
            continue
        source = _research_source(item.get("source"))
        text = str(item.get("text") or "").strip()
        if source is None or not text:
            continue
        claim = {"text": text, "source": source}
        if set(claim) != set(RESEARCH_CLAIM_KEYS):
            raise RuntimeError("Student research claim keys drifted from the allowlist.")
        claims.append(claim)
    return claims


def serialize_research_brief(brief: Any) -> dict:
    body = brief.body if isinstance(brief.body, dict) else {}
    synthesis = body.get("synthesis")
    protocol = body.get("protocol")
    if isinstance(synthesis, dict):
        synthesis_payload = {
            "consensus": _research_claims(synthesis.get("consensus")),
            "controversies": _research_claims(synthesis.get("controversies")),
            "gaps": _research_claims(synthesis.get("gaps")),
        }
    else:
        synthesis_payload = None
    if isinstance(protocol, dict):
        pico = protocol.get("pico") if isinstance(protocol.get("pico"), dict) else {}
        sections = []
        for section in protocol.get("sections") or []:
            if not isinstance(section, dict):
                continue
            sources = [source for source in (_research_source(item) for item in section.get("sources") or []) if source]
            sections.append(
                {
                    "heading": str(section.get("heading") or ""),
                    "text": str(section.get("text") or ""),
                    "sources": sources,
                }
            )
        protocol_payload = {
            "pico": {
                "population": str(pico.get("population") or ""),
                "intervention": str(pico.get("intervention") or ""),
                "comparison": str(pico.get("comparison") or ""),
                "outcome": str(pico.get("outcome") or ""),
            },
            "sections": sections,
        }
        if set(protocol_payload["pico"]) != set(RESEARCH_PICO_KEYS):
            raise RuntimeError("Student research PICO keys drifted from the allowlist.")
    else:
        protocol_payload = None
    sources = [source for source in (_research_source(item) for item in brief.sources or []) if source]
    payload = {
        "id": str(brief.id),
        "mode": brief.mode,
        "query": brief.query,
        "title": brief.title,
        "sources": sources,
        "body": {"synthesis": synthesis_payload, "protocol": protocol_payload},
        "disclaimer": STUDY_SUPPORT_DISCLAIMER,
        "created_at": _iso(getattr(brief, "created_at", None)),
    }
    if set(payload) != set(RESEARCH_BRIEF_KEYS) or set(payload["body"]) != set(RESEARCH_BODY_KEYS):
        raise RuntimeError("Student research brief keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload


def serialize_research_summary(brief: Any) -> dict:
    payload = {
        "id": str(brief.id),
        "mode": brief.mode,
        "title": brief.title,
        "query": brief.query,
        "created_at": _iso(getattr(brief, "created_at", None)),
    }
    if set(payload) != set(RESEARCH_SUMMARY_KEYS):
        raise RuntimeError("Student research summary keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload


def serialize_research_run(*, accepted: bool, notice: str | None, query: str, mode: str, brief: Any) -> dict:
    payload = {
        "accepted": accepted,
        "notice": notice,
        "query": query,
        "mode": mode,
        "brief": serialize_research_brief(brief) if brief is not None else None,
    }
    if set(payload) != set(RESEARCH_RUN_KEYS):
        raise RuntimeError("Student research run keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload


def _latest_attempt(deck: Any) -> dict | None:
    attempts = deck.attempts if isinstance(deck.attempts, list) else []
    if not attempts:
        return None
    last = attempts[-1]
    return last if isinstance(last, dict) else None


def _public_cards(deck: Any) -> list[dict]:
    cards = deck.cards if isinstance(deck.cards, list) else []
    public: list[dict] = []
    if deck.kind == "flashcards":
        for card in cards:
            if not isinstance(card, dict):
                continue
            public.append(
                {
                    "front": str(card.get("front") or ""),
                    "back": str(card.get("back") or ""),
                    "explanation": str(card.get("explanation") or ""),
                }
            )
        return public
    for card in cards:
        if not isinstance(card, dict):
            continue
        options = [str(item) for item in (card.get("options") or [])]
        public.append({"stem": str(card.get("stem") or ""), "options": options})
    return public


def _public_missed(deck: Any, attempt: dict | None) -> list[dict]:
    if not attempt:
        return []
    missed = attempt.get("missed") or []
    public: list[dict] = []
    for item in missed:
        if not isinstance(item, dict):
            continue
        if deck.kind == "flashcards":
            public.append(
                {
                    "index": int(item.get("index") or 0),
                    "front": str(item.get("front") or ""),
                    "back": str(item.get("back") or ""),
                    "explanation": str(item.get("explanation") or ""),
                }
            )
        else:
            public.append(
                {
                    "index": int(item.get("index") or 0),
                    "stem": str(item.get("stem") or ""),
                    "selected": int(item.get("selected") or 0),
                    "correct_index": int(item.get("correct_index") or 0),
                    "rationale": str(item.get("rationale") or ""),
                }
            )
    return public


def serialize_study_deck(deck: Any) -> dict:
    attempt = _latest_attempt(deck)
    score = None
    if attempt is not None:
        score = {"correct": int(attempt.get("correct") or 0), "total": int(attempt.get("total") or 0)}
        if set(score) != set(STUDY_SCORE_KEYS):
            raise RuntimeError("Student study score keys drifted from the allowlist.")
    payload = {
        "id": str(deck.id),
        "kind": deck.kind,
        "source": deck.source,
        "topic": deck.topic,
        "document_id": str(deck.document_id) if deck.document_id else None,
        "exam": deck.exam,
        "title": deck.title,
        "cards": _public_cards(deck),
        "latest_score": score,
        "missed": _public_missed(deck, attempt),
        "disclaimer": STUDY_SUPPORT_DISCLAIMER,
        "created_at": _iso(getattr(deck, "created_at", None)),
        "updated_at": _iso(getattr(deck, "updated_at", None)),
    }
    if set(payload) != set(STUDY_DECK_KEYS):
        raise RuntimeError("Student study deck keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload


def serialize_study_summary(deck: Any) -> dict:
    attempt = _latest_attempt(deck)
    score = None
    if attempt is not None:
        score = {"correct": int(attempt.get("correct") or 0), "total": int(attempt.get("total") or 0)}
    payload = {
        "id": str(deck.id),
        "kind": deck.kind,
        "title": deck.title,
        "source": deck.source,
        "exam": deck.exam,
        "latest_score": score,
        "updated_at": _iso(getattr(deck, "updated_at", None)),
    }
    if set(payload) != set(STUDY_SUMMARY_KEYS):
        raise RuntimeError("Student study summary keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload


def serialize_study_run(*, accepted: bool, notice: str | None, deck: Any) -> dict:
    payload = {
        "accepted": accepted,
        "notice": notice,
        "deck": serialize_study_deck(deck) if deck is not None else None,
    }
    if set(payload) != set(STUDY_RUN_KEYS):
        raise RuntimeError("Student study run keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload


ANATOMY_SYSTEM_SUMMARY_KEYS = ("id", "title", "summary", "layers")
ANATOMY_LANDMARK_KEYS = ("id", "name", "position")
ANATOMY_MESH_KEYS = ("kind", "position", "rotation", "scale", "color", "layer")
ANATOMY_STRUCTURE_KEYS = (
    "id",
    "name",
    "layer",
    "tissue",
    "parent_id",
    "summary",
    "location",
    "origin",
    "insertion",
    "action",
    "arterial_supply",
    "venous_drainage",
    "innervation",
    "clinical_correlations",
    "landmarks",
    "mesh",
)
ANATOMY_STRUCTURE_DETAIL_KEYS = ANATOMY_STRUCTURE_KEYS + ("system_id",)
ANATOMY_SYSTEM_KEYS = ("id", "title", "summary", "layers", "structures")
ANATOMY_ANSWER_KEYS = (
    "accepted",
    "notice",
    "system_id",
    "structure_id",
    "question",
    "answer",
    "disclaimer",
)
ANATOMY_REGION_KEYS = ("id", "title", "structure_count")
ANATOMY_SEARCH_HIT_KEYS = ("id", "name", "system", "region")
ANATOMY_SOURCE_KEYS = ("work", "locator")
ANATOMY_CURRICULUM_KEYS = (
    "region",
    "cbme_codes",
    "exam_tags",
    "high_yield",
    "mnemonic",
    "sources",
    "review_status",
    "last_reviewed",
    "muscle",
    "nerve",
    "vessel",
)
ANATOMY_STRUCTURE_RECORD_KEYS = ANATOMY_STRUCTURE_DETAIL_KEYS + ANATOMY_CURRICULUM_KEYS


def _vec3(value: Any) -> list[float]:
    return [float(value[0]), float(value[1]), float(value[2])]


def _serialize_landmark(landmark: dict) -> dict:
    payload = {
        "id": str(landmark["id"]),
        "name": str(landmark["name"]),
        "position": _vec3(landmark["position"]),
    }
    if set(payload) != set(ANATOMY_LANDMARK_KEYS):
        raise RuntimeError("Student anatomy landmark keys drifted from the allowlist.")
    return payload


def _serialize_mesh(mesh: dict) -> dict:
    payload = {
        "kind": str(mesh["kind"]),
        "position": _vec3(mesh["position"]),
        "rotation": _vec3(mesh["rotation"]),
        "scale": _vec3(mesh["scale"]),
        "color": str(mesh["color"]),
        "layer": str(mesh["layer"]),
    }
    if set(payload) != set(ANATOMY_MESH_KEYS):
        raise RuntimeError("Student anatomy mesh keys drifted from the allowlist.")
    return payload


def _serialize_structure_body(structure: dict) -> dict:
    payload = {
        "id": str(structure["id"]),
        "name": str(structure["name"]),
        "layer": str(structure["layer"]),
        "tissue": str(structure.get("tissue") or ""),
        "parent_id": str(structure.get("parent_id") or ""),
        "summary": str(structure["summary"]),
        "location": str(structure["location"]),
        "origin": str(structure.get("origin") or ""),
        "insertion": str(structure.get("insertion") or ""),
        "action": str(structure.get("action") or ""),
        "arterial_supply": str(structure["arterial_supply"]),
        "venous_drainage": str(structure["venous_drainage"]),
        "innervation": str(structure["innervation"]),
        "clinical_correlations": str(structure["clinical_correlations"]),
        "landmarks": [_serialize_landmark(item) for item in structure["landmarks"]],
        "mesh": _serialize_mesh(structure["mesh"]),
    }
    if set(payload) != set(ANATOMY_STRUCTURE_KEYS):
        raise RuntimeError("Student anatomy structure keys drifted from the allowlist.")
    return payload


def serialize_anatomy_systems(systems: Any) -> dict:
    items = []
    for system in systems:
        payload = {
            "id": str(system["id"]),
            "title": str(system["title"]),
            "summary": str(system["summary"]),
            "layers": [str(layer) for layer in system["layers"]],
        }
        if set(payload) != set(ANATOMY_SYSTEM_SUMMARY_KEYS):
            raise RuntimeError("Student anatomy summary keys drifted from the allowlist.")
        items.append(payload)
    body = {"systems": items}
    _reject_contact_fields(body)
    return body


def serialize_anatomy_system(system: dict) -> dict:
    payload = {
        "id": str(system["id"]),
        "title": str(system["title"]),
        "summary": str(system["summary"]),
        "layers": [str(layer) for layer in system["layers"]],
        "structures": [_serialize_structure_body(item) for item in system["structures"]],
    }
    if set(payload) != set(ANATOMY_SYSTEM_KEYS):
        raise RuntimeError("Student anatomy system keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload


def serialize_anatomy_structure(structure: dict, system_id: str) -> dict:
    payload = _serialize_structure_body(structure)
    payload["system_id"] = str(system_id)
    if set(payload) != set(ANATOMY_STRUCTURE_DETAIL_KEYS):
        raise RuntimeError("Student anatomy structure detail keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload


def _serialize_source(source: dict) -> dict:
    payload = {"work": str(source["work"]), "locator": str(source["locator"])}
    if set(payload) != set(ANATOMY_SOURCE_KEYS):
        raise RuntimeError("Student anatomy source keys drifted from the allowlist.")
    return payload


def _serialize_detail_block(value: Any) -> dict | None:
    if value is None:
        return None
    if not isinstance(value, dict):
        raise RuntimeError("Student anatomy detail block drifted from the allowlist.")
    return {str(key): str(item) for key, item in value.items()}


def serialize_anatomy_regions(regions: Any) -> dict:
    items = []
    for region in regions:
        payload = {
            "id": str(region["id"]),
            "title": str(region["title"]),
            "structure_count": int(region["structure_count"]),
        }
        if set(payload) != set(ANATOMY_REGION_KEYS):
            raise RuntimeError("Student anatomy region keys drifted from the allowlist.")
        items.append(payload)
    body = {"regions": items}
    _reject_contact_fields(body)
    return body


def serialize_anatomy_search(hits: Any) -> dict:
    items = []
    for hit in hits:
        payload = {
            "id": str(hit["id"]),
            "name": str(hit["name"]),
            "system": str(hit["system"]),
            "region": str(hit["region"]),
        }
        if set(payload) != set(ANATOMY_SEARCH_HIT_KEYS):
            raise RuntimeError("Student anatomy search keys drifted from the allowlist.")
        items.append(payload)
    body = {"results": items}
    _reject_contact_fields(body)
    return body


ANATOMY_REGION_DETAIL_KEYS = ("id", "title", "summary", "structures")


def serialize_anatomy_region_detail(region_id: str, title: str, summary: str, entries: Any) -> dict:
    structures = []
    for system_id, structure in entries:
        body = _serialize_structure_body(structure)
        body["system_id"] = str(system_id)
        if set(body) != set(ANATOMY_STRUCTURE_DETAIL_KEYS):
            raise RuntimeError("Student anatomy region structure keys drifted from the allowlist.")
        structures.append(body)
    payload = {
        "id": str(region_id),
        "title": str(title),
        "summary": str(summary),
        "structures": structures,
    }
    if set(payload) != set(ANATOMY_REGION_DETAIL_KEYS):
        raise RuntimeError("Student anatomy region detail keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload


def serialize_anatomy_structure_record(structure: dict, system_id: str) -> dict:
    payload = _serialize_structure_body(structure)
    payload["system_id"] = str(system_id)
    payload["region"] = str(structure.get("region") or "")
    payload["cbme_codes"] = [str(code) for code in structure.get("cbme_codes") or []]
    payload["exam_tags"] = [str(tag) for tag in structure.get("exam_tags") or []]
    payload["high_yield"] = bool(structure.get("high_yield"))
    payload["mnemonic"] = str(structure.get("mnemonic") or "")
    payload["sources"] = [_serialize_source(item) for item in structure.get("sources") or []]
    payload["review_status"] = str(structure.get("review_status") or "")
    reviewed = structure.get("last_reviewed")
    payload["last_reviewed"] = None if reviewed is None else str(reviewed)
    payload["muscle"] = _serialize_detail_block(structure.get("muscle"))
    payload["nerve"] = _serialize_detail_block(structure.get("nerve"))
    payload["vessel"] = _serialize_detail_block(structure.get("vessel"))
    if set(payload) != set(ANATOMY_STRUCTURE_RECORD_KEYS):
        raise RuntimeError("Student anatomy structure record keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload


def serialize_anatomy_answer(
    *,
    accepted: bool,
    notice: str | None,
    system_id: str,
    structure_id: str | None,
    question: str,
    answer: str | None,
    disclaimer: str | None,
) -> dict:
    payload = {
        "accepted": accepted,
        "notice": notice,
        "system_id": system_id,
        "structure_id": structure_id,
        "question": question,
        "answer": answer,
        "disclaimer": disclaimer,
    }
    if set(payload) != set(ANATOMY_ANSWER_KEYS):
        raise RuntimeError("Student anatomy answer keys drifted from the allowlist.")
    _reject_contact_fields(payload)
    return payload
