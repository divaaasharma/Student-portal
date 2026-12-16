"""Load and update the signed-in student's profile and private settings."""

from __future__ import annotations

import json
import os
import re
from pathlib import Path

from fastapi import HTTPException, status
from sqlalchemy import func
from sqlalchemy.orm import Session

from src.database.models import StudentProfile, User
from modules.student.schemas import serialize_public_profile

MAX_AVATAR_BYTES = 5 * 1024 * 1024
_EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
_PHONE_RE = re.compile(r"^\+?[1-9]\d{7,14}$")

DEFAULT_PRIVACY = {
    "show_institution": True,
    "show_course_year": True,
    "show_interests": True,
    "allow_direct_messages": True,
}


def _settings_root() -> Path:
    base = Path(os.getenv("STUDENT_CHAT_UPLOAD_DIR", "./uploads/student_chat"))
    return base / "_student_settings"


def _user_dir(user_id) -> Path:
    safe = str(user_id).replace("/", "_").replace("..", "_")
    return _settings_root() / safe


def _load_privacy(user_id) -> dict[str, bool]:
    path = _user_dir(user_id) / "privacy.json"
    if not path.exists():
        return dict(DEFAULT_PRIVACY)
    try:
        raw = json.loads(path.read_text(encoding="utf-8"))
        return {
            key: bool(raw.get(key, default))
            for key, default in DEFAULT_PRIVACY.items()
        }
    except Exception:
        return dict(DEFAULT_PRIVACY)


def _save_privacy(user_id, privacy: dict[str, bool]) -> dict[str, bool]:
    cleaned = {
        key: bool(privacy.get(key, default))
        for key, default in DEFAULT_PRIVACY.items()
    }
    target = _user_dir(user_id)
    target.mkdir(parents=True, exist_ok=True)
    (target / "privacy.json").write_text(json.dumps(cleaned), encoding="utf-8")
    return cleaned


def _avatar_paths(user_id) -> tuple[Path, Path]:
    d = _user_dir(user_id)
    return d / "avatar.bin", d / "avatar.json"


def _detect_image_type(data: bytes) -> str | None:
    if data.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if data.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if len(data) >= 12 and data[:4] == b"RIFF" and data[8:12] == b"WEBP":
        return "image/webp"
    return None


def _profile_or_404(db: Session, user_id) -> StudentProfile:
    profile = (
        db.query(StudentProfile)
        .filter(StudentProfile.user_id == user_id)
        .one_or_none()
    )
    if profile is None:
        raise HTTPException(
            status_code=status.HTTP_404_NOT_FOUND,
            detail="Student profile not found",
        )
    return profile


def load_public_profile(db: Session, user) -> dict:
    profile = _profile_or_404(db, user.id)
    return serialize_public_profile(profile)


def load_student_settings(db: Session, user: User) -> dict:
    profile = _profile_or_404(db, user.id)
    db_user = db.query(User).filter(User.id == user.id).one_or_none() or user
    avatar_bin, _ = _avatar_paths(user.id)
    has_avatar = avatar_bin.exists()
    return {
        "id": str(profile.user_id),
        "full_name": profile.full_name,
        "institution": profile.institution,
        "course_year": profile.course_year,
        "interests": [str(item) for item in (profile.interests or [])],
        "email": None if getattr(db_user, "email_is_placeholder", False) else db_user.email,
        "phone_e164": db_user.phone_e164,
        "has_avatar": has_avatar,
        "avatar_url": "/api/student/settings/avatar" if has_avatar else None,
        "privacy": _load_privacy(user.id),
    }


def update_student_settings(
    db: Session,
    user: User,
    *,
    full_name: str | None = None,
    institution: str | None = None,
    course_year: str | None = None,
    interests: list[str] | None = None,
    email: str | None = None,
    phone_e164: str | None = None,
    privacy: dict[str, bool] | None = None,
) -> dict:
    profile = _profile_or_404(db, user.id)
    db_user = db.query(User).filter(User.id == user.id).one_or_none()
    if db_user is None:
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="User not found")

    if full_name is not None:
        cleaned_name = full_name.strip()
        if len(cleaned_name) < 2 or len(cleaned_name) > 200:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Name must be between 2 and 200 characters.",
            )
        profile.full_name = cleaned_name

    if institution is not None:
        cleaned_inst = institution.strip()
        if len(cleaned_inst) < 2 or len(cleaned_inst) > 200:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="University / institution must be between 2 and 200 characters.",
            )
        profile.institution = cleaned_inst

    if course_year is not None:
        cleaned_cy = course_year.strip()
        if len(cleaned_cy) < 2 or len(cleaned_cy) > 120:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Course & year must be between 2 and 120 characters.",
            )
        profile.course_year = cleaned_cy

    if interests is not None:
        deduped: list[str] = []
        seen: set[str] = set()
        for raw in interests:
            tag = str(raw).strip()
            if not tag:
                continue
            if len(tag) > 60:
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Each academic interest must be 60 characters or fewer.",
                )
            key = tag.lower()
            if key not in seen:
                seen.add(key)
                deduped.append(tag)
        if len(deduped) > 15:
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="You can list up to 15 academic interests.",
            )
        profile.interests = deduped

    if email is not None:
        cleaned_email = email.strip().lower()
        if not cleaned_email or not _EMAIL_RE.match(cleaned_email):
            raise HTTPException(
                status_code=status.HTTP_400_BAD_REQUEST,
                detail="Enter a valid email address.",
            )
        conflict = (
            db.query(User.id)
            .filter(func.lower(User.email) == cleaned_email, User.id != user.id)
            .first()
        )
        if conflict is not None:
            raise HTTPException(
                status_code=status.HTTP_409_CONFLICT,
                detail="That email address is already in use.",
            )
        db_user.email = cleaned_email
        if hasattr(db_user, "email_is_placeholder"):
            db_user.email_is_placeholder = False

    if phone_e164 is not None:
        cleaned_phone = re.sub(r"[\s\-()]", "", phone_e164.strip())
        if not cleaned_phone:
            db_user.phone_e164 = None
        else:
            if not cleaned_phone.startswith("+"):
                cleaned_phone = f"+{cleaned_phone}"
            if not _PHONE_RE.match(cleaned_phone):
                raise HTTPException(
                    status_code=status.HTTP_400_BAD_REQUEST,
                    detail="Enter a valid phone number with country code (e.g. +919876543210).",
                )
            db_user.phone_e164 = cleaned_phone

    if privacy is not None:
        current = _load_privacy(user.id)
        for key in DEFAULT_PRIVACY:
            if key in privacy:
                current[key] = bool(privacy[key])
        _save_privacy(user.id, current)

    db.commit()
    db.refresh(profile)
    db.refresh(db_user)
    return load_student_settings(db, db_user)


def save_student_avatar(db: Session, user: User, data: bytes) -> dict:
    _profile_or_404(db, user.id)
    if not data:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Choose an image file to upload.",
        )
    if len(data) > MAX_AVATAR_BYTES:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Profile image must be 5 MB or smaller.",
        )
    mime = _detect_image_type(data)
    if mime is None:
        raise HTTPException(
            status_code=status.HTTP_400_BAD_REQUEST,
            detail="Upload a PNG, JPEG, or WebP image.",
        )
    avatar_bin, avatar_meta = _avatar_paths(user.id)
    avatar_bin.parent.mkdir(parents=True, exist_ok=True)
    avatar_bin.write_bytes(data)
    avatar_meta.write_text(json.dumps({"content_type": mime}), encoding="utf-8")
    return load_student_settings(db, user)


def read_student_avatar(user: User) -> tuple[bytes, str]:
    avatar_bin, avatar_meta = _avatar_paths(user.id)
    if not avatar_bin.exists():
        raise HTTPException(status_code=status.HTTP_404_NOT_FOUND, detail="Avatar not found")
    mime = "image/png"
    if avatar_meta.exists():
        try:
            mime = json.loads(avatar_meta.read_text(encoding="utf-8")).get("content_type", mime)
        except Exception:
            pass
    return avatar_bin.read_bytes(), mime


def delete_student_avatar(db: Session, user: User) -> dict:
    _profile_or_404(db, user.id)
    avatar_bin, avatar_meta = _avatar_paths(user.id)
    if avatar_bin.exists():
        avatar_bin.unlink()
    if avatar_meta.exists():
        avatar_meta.unlink()
    return load_student_settings(db, user)
