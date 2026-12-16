"""Anatomy atlas lookup and the study tutor. Questions are not stored."""

from __future__ import annotations

import os

from fastapi import HTTPException, status

from src.llm.claude_client_factory import (
    bedrock_message_text,
    get_bedrock_client,
    resolve_bedrock_model_id,
)
from modules.student.anatomy_catalog import (
    REGION_IDS,
    REGION_TITLES,
    SYSTEMS,
    structure_by_id,
    system_by_id,
)
from modules.student.schemas import (
    STUDY_SUPPORT_DISCLAIMER,
    serialize_anatomy_answer,
    serialize_anatomy_region_detail,
    serialize_anatomy_regions,
    serialize_anatomy_search,
    serialize_anatomy_structure,
    serialize_anatomy_structure_record,
    serialize_anatomy_system,
    serialize_anatomy_systems,
)
from modules.student.search_service import MEDICAL_ONLY_NOTICE, is_medical_query

MAX_QUESTION_CHARS = 1000
MAX_SEARCH_CHARS = 100
SEARCH_LIMIT = 25
MISSING_SYSTEM = "Choose an anatomy system."
BAD_QUESTION = "Enter a question between 1 and 1000 characters."
BAD_SEARCH = "Enter a search between 1 and 100 characters."
SYSTEM_NOT_FOUND = "Anatomy system not found."
STRUCTURE_NOT_FOUND = "Anatomy structure not found."
REGION_NOT_FOUND = "Anatomy region not found."
REGION_SUMMARIES = {
    "upper_limb": "Upper limb structures already in the atlas. The picture is a simplified schematic, not a photographed specimen.",
    "lower_limb": "Lower limb structures already in the atlas. The picture is a simplified schematic, not a photographed specimen.",
    "thorax": "Thoracic structures already in the atlas, including the heart and lungs. The picture is a simplified schematic, not a photographed specimen.",
    "abdomen": "Abdominal structures already in the atlas. The picture is a simplified schematic, not a photographed specimen.",
    "pelvis_perineum": "Pelvis and perineum structures already in the atlas. The picture is a simplified schematic, not a photographed specimen.",
    "head_neck": "Head and neck structures already in the atlas, including the brain. The picture is a simplified schematic, not a photographed specimen.",
    "back": "Back structures already in the atlas. The picture is a simplified schematic, not a photographed specimen.",
    "general": "Structures that cross more than one region. The picture is a simplified schematic, not a photographed specimen.",
}
UNAVAILABLE = "The anatomy tutor is unavailable."
UNUSABLE = "The anatomy tutor returned an unusable response."

UNSTATED = "Not stated in this draft."
TUTOR_SYSTEM = (
    "You are an anatomy tutor for a medical student. Answer only from the reference notes "
    "in the user message. Explain location, origin, insertion, action, blood supply, venous drainage, "
    "innervation, or clinical correlation as asked. Do not diagnose or prescribe for a real patient. If the "
    "notes do not contain the answer, say what the notes do cover. A detail that is absent from the notes "
    "is missing. Do not invent it, and do not use the words 'Not stated in this draft.' as an answer. "
    "Write plain prose in at most 160 words."
)


def list_systems() -> dict:
    return serialize_anatomy_systems(SYSTEMS)


def get_system(system_id: str) -> dict:
    system = system_by_id((system_id or "").strip())
    if system is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=SYSTEM_NOT_FOUND)
    return serialize_anatomy_system(system)


def list_regions() -> dict:
    counts = {region_id: 0 for region_id in REGION_IDS}
    for system in SYSTEMS:
        for structure in system["structures"]:
            region = structure.get("region") or ""
            if region in counts:
                counts[region] += 1
    rows = [
        {"id": region_id, "title": REGION_TITLES[region_id], "structure_count": counts[region_id]}
        for region_id in REGION_IDS
    ]
    return serialize_anatomy_regions(rows)


def get_region(region_id: str) -> dict:
    key = (region_id or "").strip()
    if key not in REGION_IDS:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=REGION_NOT_FOUND)
    entries = []
    for system in SYSTEMS:
        for structure in system["structures"]:
            if structure.get("region") == key:
                entries.append((system["id"], structure))
    return serialize_anatomy_region_detail(key, REGION_TITLES[key], REGION_SUMMARIES[key], entries)


def search_structures(query: str | None) -> dict:
    text = "" if query is None else str(query).strip()
    if not text or len(text) > MAX_SEARCH_CHARS:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=BAD_SEARCH)
    needle = text.casefold()
    hits = []
    for system in SYSTEMS:
        system_hay = f"{system['id']} {system['title']}".casefold()
        for structure in system["structures"]:
            region = str(structure.get("region") or "")
            region_hay = f"{region} {REGION_TITLES.get(region, '')}".casefold()
            if needle in str(structure["name"]).casefold() or needle in region_hay or needle in system_hay:
                hits.append(
                    {
                        "id": structure["id"],
                        "name": structure["name"],
                        "system": system["id"],
                        "region": region,
                    }
                )
    hits.sort(key=lambda item: (item["name"].casefold(), item["id"]))
    return serialize_anatomy_search(hits[:SEARCH_LIMIT])


def get_structure_record(structure_id: str) -> dict:
    needle = (structure_id or "").strip()
    matches = []
    for system in SYSTEMS:
        structure = structure_by_id(system, needle)
        if structure is not None:
            matches.append((system, structure))
    if len(matches) != 1:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=STRUCTURE_NOT_FOUND)
    system, structure = matches[0]
    return serialize_anatomy_structure_record(structure, system["id"])


def get_structure(system_id: str, structure_id: str) -> dict:
    system = system_by_id((system_id or "").strip())
    if system is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=SYSTEM_NOT_FOUND)
    structure = structure_by_id(system, (structure_id or "").strip())
    if structure is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=STRUCTURE_NOT_FOUND)
    return serialize_anatomy_structure(structure, system["id"])


def _complete(system: str, user_text: str) -> str:
    client = get_bedrock_client()
    if client is None:
        raise HTTPException(status_code=status.HTTP_503_SERVICE_UNAVAILABLE, detail=UNAVAILABLE)
    model = resolve_bedrock_model_id(os.getenv("DIA_BEDROCK_MODEL", ""))
    try:
        response = client.messages.create(
            model=model,
            max_tokens=700,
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


def _selected_system(payload: dict) -> dict:
    if "system_id" not in payload or payload.get("system_id") is None:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=MISSING_SYSTEM)
    system_id = str(payload.get("system_id")).strip()
    if not system_id:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=MISSING_SYSTEM)
    system = system_by_id(system_id)
    if system is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=SYSTEM_NOT_FOUND)
    return system


def _selected_structure(system: dict, payload: dict) -> dict | None:
    raw = payload.get("structure_id")
    if raw is None or str(raw).strip() == "":
        return None
    structure = structure_by_id(system, str(raw).strip())
    if structure is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail=STRUCTURE_NOT_FOUND)
    return structure


def _question(payload: dict) -> str:
    text = str(payload.get("question") or "").strip()
    if not text or len(text) > MAX_QUESTION_CHARS:
        raise HTTPException(status_code=status.HTTP_400_BAD_REQUEST, detail=BAD_QUESTION)
    return text


def _stated(text: object) -> str:
    """Drop any sentence that only marks a draft gap, so the tutor cannot quote it."""
    raw = str(text or "").strip()
    if not raw or raw == UNSTATED:
        return ""
    sentences = [part.strip() for part in raw.replace("\n", " ").split(".")]
    kept = [part for part in sentences if part and UNSTATED.strip(".") not in part]
    if not kept:
        return ""
    return ". ".join(kept) + "."


def _notes(structure: dict) -> str:
    lines = [f"Structure: {structure['name']}"]
    location = _stated(structure.get("location"))
    if location:
        lines.append(f"Location and relations: {location}")
    for label, key in (
        ("Origin", "origin"),
        ("Insertion", "insertion"),
        ("Action", "action"),
        ("Arterial supply", "arterial_supply"),
        ("Venous drainage", "venous_drainage"),
        ("Innervation", "innervation"),
        ("Clinical correlation", "clinical_correlations"),
    ):
        text = _stated(structure.get(key))
        if text:
            lines.append(f"{label}: {text}")
    return "\n".join(lines)


def _prompt(system: dict, structure: dict | None, question: str) -> str:
    if structure is None:
        body = "\n\n".join(_notes(item) for item in system["structures"])
        focus = "the whole system"
    else:
        body = _notes(structure)
        focus = structure["name"]
    return (
        f"System: {system['title']}\n"
        f"Selected focus: {focus}\n\n"
        f"Reference notes:\n{body}\n\n"
        f"Student question: {question}"
    )


def ask_anatomy(payload: dict) -> dict:
    system = _selected_system(payload or {})
    structure = _selected_structure(system, payload or {})
    question = _question(payload or {})
    structure_id = None if structure is None else structure["id"]
    if not is_medical_query(question):
        return serialize_anatomy_answer(
            accepted=False,
            notice=MEDICAL_ONLY_NOTICE,
            system_id=system["id"],
            structure_id=structure_id,
            question=question,
            answer=None,
            disclaimer=None,
        )
    answer = _complete(TUTOR_SYSTEM, _prompt(system, structure, question)).strip()
    if not answer:
        raise HTTPException(status_code=status.HTTP_502_BAD_GATEWAY, detail=UNUSABLE)
    return serialize_anatomy_answer(
        accepted=True,
        notice=None,
        system_id=system["id"],
        structure_id=structure_id,
        question=question,
        answer=answer,
        disclaimer=STUDY_SUPPORT_DISCLAIMER,
    )
