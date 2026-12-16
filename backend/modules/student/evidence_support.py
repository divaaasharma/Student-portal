"""Citation and passage checks for the evidence core.

A claim is supported only when its quote is a contiguous span of a verified
paper. Vector similarity is not used: a nearby passage is not evidence that
the paper said the sentence.
"""

from __future__ import annotations

import re

REFUSAL = (
    "This assistant supports education and research appraisal only. "
    "It does not diagnose, read ECGs, or interpret images."
)
MIN_QUOTE_CHARS = 24

_CLINICAL_ACT = re.compile(
    r"("
    r"\bdiagnose\b|\bdiagnosing\b|"
    r"\bwhat(?:'s| is) (?:the |my |this patient'?s )?diagnosis\b|"
    r"\b(interpret|read|analyse|analyze)\b.{0,40}\b(ecg|ekg|x-ray|xray|ct|mri|scan|ultrasound|histology)\b|"
    r"\b(ecg|ekg|x-ray|mri|ct scan)\b.{0,40}\b(interpret|shows|mean|diagnosis)\b"
    r")",
    re.IGNORECASE,
)


def refuses_clinical_act(text: str) -> bool:
    return bool(_CLINICAL_ACT.search(text or ""))


def normalize_space(value: str | None) -> str:
    return re.sub(r"\s+", " ", (value or "")).strip()


def normalize_match(value: str | None) -> str:
    return normalize_space(value).casefold()


def openalex_key(value: str | None) -> str | None:
    text = (value or "").strip()
    if not text:
        return None
    text = text.rstrip("/").split("/")[-1]
    if not re.fullmatch(r"W\d+", text):
        return None
    return text


def chunk_text(text: str, size: int = 700, limit: int = 40) -> list[str]:
    words = normalize_space(text).split(" ")
    if not words or words == [""]:
        return []
    chunks: list[str] = []
    buf: list[str] = []
    length = 0
    for word in words:
        extra = len(word) + (1 if buf else 0)
        if buf and length + extra > size:
            chunks.append(" ".join(buf))
            if len(chunks) >= limit:
                return chunks
            buf = [word]
            length = len(word)
        else:
            buf.append(word)
            length += extra
    if buf and len(chunks) < limit:
        chunks.append(" ".join(buf))
    return chunks


def find_quote(quote: str, passages: list[dict]) -> dict | None:
    needle = normalize_match(quote)
    if len(needle) < MIN_QUOTE_CHARS:
        return None
    for passage in passages:
        if needle in normalize_match(passage.get("text")):
            return passage
    return None


def verify_claims(raw_claims: list, works_by_key: dict[str, dict], passages_by_work: dict[str, list[dict]]) -> dict:
    """Split model output into supported claims, ideas, and explicit misses.

    ``works_by_key`` maps an OpenAlex id to a work dict with ``id`` and
    ``is_preprint``. Passage dicts need ``id`` and ``text``.
    """
    supported: list[dict] = []
    ideas: list[dict] = []
    unsupported: list[dict] = []
    for item in raw_claims or []:
        if not isinstance(item, dict):
            continue
        text = normalize_space(str(item.get("text") or ""))
        if not text:
            continue
        label = str(item.get("label") or "").strip()
        quote = normalize_space(str(item.get("quote") or ""))
        key = openalex_key(str(item.get("openalex_id") or ""))
        if label == "ai_idea":
            ideas.append({
                "label": "ai_idea",
                "text": text,
                "quote": None,
                "work_id": None,
                "openalex_id": None,
                "reason": "AI-generated idea. This is not a finding from the selected papers.",
            })
            continue
        work = works_by_key.get(key) if key else None
        if work is None or label not in {"published_finding", "author_interpretation"}:
            unsupported.append({
                "label": "unsupported",
                "text": text,
                "quote": None,
                "work_id": None,
                "openalex_id": None,
                "reason": "This citation does not resolve to a paper selected for this session.",
            })
            continue
        passage = find_quote(quote, passages_by_work.get(str(work["id"]), []))
        if passage is None:
            unsupported.append({
                "label": "unsupported",
                "text": text,
                "quote": None,
                "work_id": work["id"],
                "openalex_id": key,
                "reason": "The selected paper does not contain this statement.",
            })
            continue
        final = "author_interpretation" if work.get("is_preprint") and label == "published_finding" else label
        supported.append({
            "label": final,
            "text": text,
            "quote": quote,
            "work_id": work["id"],
            "openalex_id": key,
            "passage_id": passage.get("id"),
            "reason": None,
        })
    return {"supported": supported, "ideas": ideas, "unsupported": unsupported}
