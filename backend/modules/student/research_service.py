"""Saved research briefs. Claims survive only when their URL was retrieved."""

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
from modules.student.models import StudentResearchBrief
from modules.student.schemas import (
    RESEARCH_MODES,
    serialize_research_brief,
    serialize_research_run,
    serialize_research_summary,
)
from modules.student.search_service import (
    MEDICAL_ONLY_NOTICE,
    NO_GROUNDED_NOTICE,
    NO_SOURCES_NOTICE,
    canonical_source_key,
    is_medical_query,
    retrieve_medical_sources,
)

MAX_QUERY_CHARS = 1000
NOT_FOUND = "Brief not found."
UNUSABLE = "The research assistant returned an unusable response."
UNAVAILABLE = "Medical search is unavailable."

SYNTHESIS_SYSTEM = (
    "You write a literature synthesis for a medical student. Use only the numbered sources. "
    "Return one JSON object and nothing else. Keys: title, consensus, controversies, gaps. "
    "Each of those three arrays contains objects with keys text and url. "
    "The url must be copied exactly from a source. "
    "consensus states peer-reviewed points of agreement. "
    "controversies states disagreements between sources. "
    "gaps states open research questions supported by the sources. "
    "Drop any statement you cannot tie to a source URL. Do not invent citations."
)
PROTOCOL_SYSTEM = (
    "You draft a study protocol outline for a medical student. Use only the numbered sources. "
    "Return one JSON object and nothing else. "
    "Keys: title, pico, sections. "
    "pico has keys population, intervention, comparison, outcome. "
    "sections is an array of objects with keys heading, text, and urls. "
    "heading is one of Introduction, Methods, Results, Discussion. "
    "Every url must be copied exactly from a source. "
    "Omit a section you cannot support with at least one source URL. Do not invent citations."
)


def _as_uuid(value) -> UUID | None:
    if isinstance(value, UUID):
        return value
    try:
        return UUID(str(value))
    except (TypeError, ValueError):
        return None


def _load_brief(db: Session, brief_id: str) -> StudentResearchBrief | None:
    parsed = _as_uuid(brief_id)
    if parsed is None:
        return None
    return db.query(StudentResearchBrief).filter(StudentResearchBrief.id == parsed).one_or_none()


def require_owner(db: Session, user, brief_id: str) -> StudentResearchBrief:
    brief = _load_brief(db, brief_id)
    if brief is None or str(brief.owner_user_id) != str(user.id):
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=NOT_FOUND)
    return brief


def _query(raw: str | None) -> str:
    text = (raw or "").strip()
    if not text or len(text) > MAX_QUERY_CHARS:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Enter between 1 and 1000 characters.",
        )
    return text


def _mode(raw: str | None) -> str:
    text = (raw or "").strip()
    if text not in RESEARCH_MODES:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail="Choose a valid research mode.")
    return text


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


def _source_index(sources: list[dict]) -> dict[str, dict]:
    indexed: dict[str, dict] = {}
    for source in sources:
        url = str(source.get("url") or "").strip()
        if not url:
            continue
        indexed[canonical_source_key(url)] = {
            "title": source.get("title") or "Medical source",
            "url": url,
            "published": source.get("published"),
        }
    return indexed


def _cited(url: str, indexed: dict[str, dict]) -> dict | None:
    return indexed.get(canonical_source_key(url))


def _claims(items, indexed: dict[str, dict]) -> list[dict]:
    kept: list[dict] = []
    seen: set[str] = set()
    for item in items or []:
        if not isinstance(item, dict):
            continue
        text = " ".join(str(item.get("text") or "").split())
        source = _cited(str(item.get("url") or ""), indexed)
        if not text or source is None:
            continue
        key = canonical_source_key(source["url"]) + text.casefold()
        if key in seen:
            continue
        seen.add(key)
        kept.append({"text": text, "source": source})
    return kept


def _heading(value: str) -> str | None:
    text = value.strip().lower()
    if "introduction" in text:
        return "Introduction"
    if "method" in text:
        return "Methods"
    if "result" in text:
        return "Results"
    if "discussion" in text:
        return "Discussion"
    return None


def _protocol(data: dict, indexed: dict[str, dict]) -> dict | None:
    pico_raw = data.get("pico") if isinstance(data.get("pico"), dict) else {}
    pico = {}
    for key in ("population", "intervention", "comparison", "outcome"):
        text = " ".join(str(pico_raw.get(key) or "").split())
        if not text:
            return None
        pico[key] = text
    order = {"Introduction": 0, "Methods": 1, "Results": 2, "Discussion": 3}
    sections = []
    for item in data.get("sections") or []:
        if not isinstance(item, dict):
            continue
        heading = _heading(str(item.get("heading") or ""))
        text = " ".join(str(item.get("text") or "").split())
        urls = item.get("urls") or []
        sources = []
        seen: set[str] = set()
        for url in urls:
            source = _cited(str(url), indexed)
            if source is None:
                continue
            key = canonical_source_key(source["url"])
            if key in seen:
                continue
            seen.add(key)
            sources.append(source)
        if heading is None or not text or not sources:
            continue
        sections.append({"heading": heading, "text": text, "sources": sources})
    sections.sort(key=lambda section: order[section["heading"]])
    if not sections:
        return None
    return {"pico": pico, "sections": sections}


def _synthesis(data: dict, indexed: dict[str, dict]) -> dict | None:
    body = {
        "consensus": _claims(data.get("consensus"), indexed),
        "controversies": _claims(data.get("controversies"), indexed),
        "gaps": _claims(data.get("gaps"), indexed),
    }
    if not body["consensus"] and not body["controversies"] and not body["gaps"]:
        return None
    return body


def _prompt(query: str, sources: list[dict]) -> str:
    numbered = []
    for index, source in enumerate(sources, start=1):
        excerpt = str(source.get("content") or "")[:2000]
        numbered.append(f"[{index}] {source.get('title') or 'Untitled'}\nURL: {source['url']}\n{excerpt}")
    return "Sources:\n" + "\n\n".join(numbered) + f"\n\nQuestion: {query}"


def _public_sources(sources: list[dict]) -> list[dict]:
    public = []
    for source in sources:
        public.append(
            {
                "title": source.get("title") or "Medical source",
                "url": source["url"],
                "published": source.get("published"),
            }
        )
    return public


def list_briefs(db: Session, user) -> dict:
    rows = (
        db.query(StudentResearchBrief)
        .filter(StudentResearchBrief.owner_user_id == user.id)
        .order_by(StudentResearchBrief.created_at.desc(), StudentResearchBrief.id.desc())
        .all()
    )
    return {"briefs": [serialize_research_summary(row) for row in rows]}


def get_brief(db: Session, user, brief_id: str) -> dict:
    return serialize_research_brief(require_owner(db, user, brief_id))


def delete_brief(db: Session, user, brief_id: str) -> dict:
    brief = require_owner(db, user, brief_id)
    db.delete(brief)
    db.commit()
    return {"deleted": True}


def create_brief(db: Session, user, query: str | None, mode: str | None) -> dict:
    chosen = _mode(mode)
    text = _query(query)
    if not is_medical_query(text):
        return serialize_research_run(
            accepted=False,
            notice=MEDICAL_ONLY_NOTICE,
            query=text,
            mode=chosen,
            brief=None,
        )
    sources = retrieve_medical_sources(text)
    if not sources:
        return serialize_research_run(
            accepted=True,
            notice=NO_SOURCES_NOTICE,
            query=text,
            mode=chosen,
            brief=None,
        )
    system = SYNTHESIS_SYSTEM if chosen == "synthesis" else PROTOCOL_SYSTEM
    raw = _complete(system, _prompt(text, sources))
    try:
        data = _parse_object(raw)
    except HTTPException as exc:
        if exc.status_code != status.HTTP_502_BAD_GATEWAY:
            raise
        raw = _complete("Return one valid JSON object and nothing else. Keep the same content.", raw[:6000])
        data = _parse_object(raw)
    indexed = _source_index(sources)
    if chosen == "synthesis":
        body = {"synthesis": _synthesis(data, indexed), "protocol": None}
        citable = body["synthesis"] is not None
    else:
        body = {"synthesis": None, "protocol": _protocol(data, indexed)}
        citable = body["protocol"] is not None
    if not citable:
        return serialize_research_run(
            accepted=True,
            notice=NO_GROUNDED_NOTICE,
            query=text,
            mode=chosen,
            brief=None,
        )
    title = " ".join(str(data.get("title") or "").split()) or text[:180]
    brief = StudentResearchBrief(
        id=uuid.uuid4(),
        owner_user_id=user.id,
        mode=chosen,
        query=text,
        title=title[:200],
        sources=_public_sources(sources),
        body=body,
        created_at=datetime.utcnow(),
    )
    db.add(brief)
    db.commit()
    db.refresh(brief)
    return serialize_research_run(accepted=True, notice=None, query=text, mode=chosen, brief=brief)
