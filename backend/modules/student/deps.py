"""Session gate for /api/student/*."""

from __future__ import annotations

from fastapi import Depends, HTTPException, status
from sqlalchemy.orm import Session

from src.auth.security import get_current_user
from src.database.connection import get_db
from src.database.models import User
from modules.student.community_rbac import can_use_community


def require_student(current_user: User = Depends(get_current_user)) -> User:
    """Allow an active student session. Everyone else is rejected."""
    if not getattr(current_user, "is_active", False) or getattr(current_user, "user_type", None) != "student":
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Student access only",
        )
    return current_user


def require_community_participant(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> User:
    """Students and verified faculty (doctors) may use community endpoints."""
    if not can_use_community(db, current_user):
        raise HTTPException(
            status_code=status.HTTP_403_FORBIDDEN,
            detail="Community access denied.",
        )
    return current_user