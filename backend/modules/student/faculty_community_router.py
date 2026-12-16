"""Verified doctors: cohort channels and community participation."""

from __future__ import annotations

from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Request, status
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from src.auth.security import get_current_user
from src.database.connection import get_db
from src.database.models import User
from modules.student.community_rbac import is_verified_faculty
from modules.student.community_service import (
    faculty_create_cohort,
    list_channel_messages,
    list_community,
    open_channel_attachment,
)
from modules.student.community_upload import COMMUNITY_MESSAGE_FORM, channel_attachment_response, receive_channel_message
from modules.student.deps import require_community_participant

router = APIRouter(prefix="/api/faculty/community", tags=["faculty-community"])


def require_verified_faculty(
    current_user: User = Depends(get_current_user),
    db: Session = Depends(get_db),
) -> User:
    if not is_verified_faculty(db, current_user):
        raise HTTPException(status_code=status.HTTP_403_FORBIDDEN, detail="Verified doctor required.")
    return current_user


class FacultyCohortBody(BaseModel):
    name: str = Field(..., min_length=3, max_length=120)
    specialty_tag: str | None = None
    institution_label: str | None = None


@router.get("")
def faculty_list_community(
    current_user=Depends(require_community_participant),
    db: Session = Depends(get_db),
):
    return list_community(db, current_user)


@router.post("/cohorts")
def faculty_create_cohort_route(
    body: FacultyCohortBody,
    current_user=Depends(require_verified_faculty),
    db: Session = Depends(get_db),
):
    return faculty_create_cohort(
        db,
        current_user,
        name=body.name,
        specialty_tag=body.specialty_tag,
        institution_label=body.institution_label,
    )


@router.get("/channels/{slug}/messages")
def faculty_channel_messages(
    slug: str,
    current_user=Depends(require_community_participant),
    db: Session = Depends(get_db),
):
    return list_channel_messages(db, current_user, slug)


@router.post("/channels/{slug}/messages", openapi_extra=COMMUNITY_MESSAGE_FORM)
async def faculty_channel_post(
    slug: str,
    request: Request,
    current_user=Depends(require_verified_faculty),
    db: Session = Depends(get_db),
):
    return await receive_channel_message(request, db, current_user, slug)


@router.get("/channels/{slug}/messages/{message_id}/attachments/{attachment_id}")
def faculty_channel_attachment(
    slug: str,
    message_id: str,
    attachment_id: UUID,
    current_user=Depends(require_community_participant),
    db: Session = Depends(get_db),
):
    return channel_attachment_response(*open_channel_attachment(db, current_user, slug, message_id, attachment_id))