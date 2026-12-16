"""Public author cards for community chat (students and faculty)."""

from __future__ import annotations

from uuid import UUID

from sqlalchemy.orm import Session

from src.database.models import Doctor, StudentProfile, User
from modules.student.schemas import serialize_public_profile

_FACULTY_COURSE = "Faculty"


def format_doctor_institution(doctor: Doctor) -> str:
    """Format hospital/practice/medical school and location for a doctor card."""
    place_parts: list[str] = []
    for raw in (
        getattr(doctor, "hospital_name", None),
        getattr(doctor, "practice_name", None),
        getattr(doctor, "medical_school", None),
    ):
        val = (raw or "").strip()
        if val and val.lower() not in [p.lower() for p in place_parts]:
            place_parts.append(val)
    loc_parts: list[str] = []
    for raw in (getattr(doctor, "city", None), getattr(doctor, "state", None)):
        val = (raw or "").strip()
        if val and val.lower() not in [p.lower() for p in loc_parts]:
            loc_parts.append(val)
    place = " · ".join(place_parts[:2])
    loc = ", ".join(loc_parts)
    if place and loc:
        combined = f"{place} ({loc})"
    elif place:
        combined = place
    elif loc:
        combined = loc
    else:
        combined = (getattr(doctor, "specialty", None) or "").strip() or "Clinical faculty"
    return combined[:200]


def _as_uuid(value) -> UUID:
    if isinstance(value, UUID):
        return value
    return UUID(str(value))


def serialize_community_author(db: Session, user_id) -> dict | None:
    uid = _as_uuid(user_id)
    user = db.query(User).filter(User.id == uid, User.is_active.is_(True)).one_or_none()
    if user is None:
        return None
    if user.user_type == "student":
        profile = db.query(StudentProfile).filter(StudentProfile.user_id == uid).one_or_none()
        if profile is None:
            return None
        return serialize_public_profile(profile)
    if user.user_type == "doctor":
        doctor = db.query(Doctor).filter(Doctor.user_id == uid).one_or_none()
        if doctor is None:
            return None
        name = f"Dr. {doctor.first_name} {doctor.last_name}".strip()
        interests: list[str] = []
        if doctor.sub_specialty:
            interests = [str(doctor.sub_specialty)]
        elif doctor.specialty:
            interests = [str(doctor.specialty)]
        institution = format_doctor_institution(doctor)
        return {
            "id": str(uid),
            "full_name": name,
            "institution": institution[:200] if institution else "Clinical faculty",
            "course_year": _FACULTY_COURSE,
            "interests": interests[:10],
        }
    return None


def community_authors_for(db: Session, user_ids: list) -> dict:
    unique = list({_as_uuid(item) for item in user_ids})
    out: dict = {}
    for uid in unique:
        card = serialize_community_author(db, uid)
        if card:
            out[uid] = card
    return out