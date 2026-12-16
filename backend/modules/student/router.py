"""Authenticated student session, chat, analyser, search, cases, research, study, and anatomy."""

from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Body, Depends, File, Form, HTTPException, Request, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import Response
from python_multipart.exceptions import MultipartParseError
from sqlalchemy.orm import Session
from starlette.datastructures import FormData, UploadFile as FormUploadFile
from starlette.formparsers import FormParser, MultiPartException, MultiPartParser

from src.database.connection import get_db
from modules.student.anatomy_service import (
    ask_anatomy,
    get_region,
    get_structure,
    get_structure_record,
    get_system,
    list_regions,
    list_systems,
    search_structures,
)
from modules.student.case_service import (
    create_case,
    delete_case_document,
    get_case,
    history_turn,
    list_cases,
    submit_case,
    replace_case_document,
    update_case_document,
    upload_case_document,
    workup_turn,
)
from modules.student.analyser_service import (
    ask_document,
    create_document,
    create_document_from_url,
    delete_document,
    get_document,
    list_documents,
    open_document_file,
)
from modules.student.chat_service import (
    create_chat_message,
    list_chat_messages,
    list_saved_messages,
    open_attachment,
    pin_chat_message,
    public_classmate,
    unpin_chat_message,
)
from modules.student.community_forward import MAX_FORWARD_TARGETS, forward_channel_message, list_forward_targets
from modules.student.community_service import (
    approve_join_request,
    create_private_group,
    create_specialty_channel,
    remove_specialty_channel,
    delete_channel_message,
    invite_member,
    join_channel,
    list_case_submissions,
    list_channel_messages,
    list_community,
    list_community_notifications,
    list_my_join_requests,
    list_pending_join_requests,
    open_channel_attachment,
    promote_member,
    reject_join_request,
    review_case_submission,
    submit_case_for_review,
)
from modules.student.community_upload import COMMUNITY_MESSAGE_FORM, channel_attachment_response, receive_channel_message
from modules.student.workspace_service import load_workspace
from modules.student.deps import require_community_participant, require_student
from pydantic import BaseModel, Field, ValidationError
from modules.student.direct_media import MAX_FILES, MAX_FILE_BYTES, MAX_UPLOAD_BYTES
from modules.student.direct_realtime import router as direct_realtime_router
from modules.student.direct_service import (
    DirectUpload,
    authorize_direct_upload,
    create_direct_message,
    delete_direct_message,
    forward_direct_message,
    get_thread_messages,
    list_directory,
    list_direct_threads,
    join_direct_video,
    open_direct_attachment,
    open_direct_avatar,
    open_direct_thread,
    set_direct_pin,
    update_direct_receipts,
)
from modules.student.research_service import (
    create_brief,
    delete_brief,
    get_brief,
    list_briefs,
)
from modules.student.search_service import search_medical
from modules.student.study_service import (
    create_deck,
    delete_deck,
    get_deck,
    list_decks,
    record_attempt,
)
from modules.student.service import (
    delete_student_avatar,
    load_public_profile,
    load_student_settings,
    read_student_avatar,
    save_student_avatar,
    update_student_settings,
)
from modules.student.social_service import (
    block_user,
    list_blocked_users,
    list_friend_requests,
    list_friends,
    respond_friend_request,
    send_friend_request,
    unblock_user,
    unfriend_user,
)

router = APIRouter(prefix="/api/student", tags=["student-portal"])
router.include_router(direct_realtime_router)


class CreateGroupBody(BaseModel):
    name: str = Field(..., min_length=3, max_length=120)
    specialty_tag: str | None = None
    institution_label: str | None = None
    join_policy: str = "invite"


class CreateSpecialtyBody(BaseModel):
    name: str = Field(..., min_length=2, max_length=120)


class UpdateStudentSettingsBody(BaseModel):
    full_name: str | None = None
    institution: str | None = None
    course_year: str | None = None
    interests: list[str] | None = None
    email: str | None = None
    phone_e164: str | None = None
    privacy: dict[str, bool] | None = None


class UserTargetBody(BaseModel):
    user_id: str


class JoinChannelBody(BaseModel):
    invite_code: str | None = None


class InviteMemberBody(BaseModel):
    user_id: str
    role: str = "member"


class MemberRoleBody(BaseModel):
    role: str


class CaseSubmitBody(BaseModel):
    case_id: str


class CaseReviewBody(BaseModel):
    status: str
    faculty_note: str | None = None


class CommunityForwardBody(BaseModel):
    recipient_ids: list[UUID] = Field(default_factory=list, max_length=MAX_FORWARD_TARGETS)
    room_slugs: list[str] = Field(default_factory=list, max_length=MAX_FORWARD_TARGETS)
    client_request_id: UUID


@router.get("/workspace")
def student_workspace(
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return load_workspace(db, current_user)


@router.get("/me")
def student_me(
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return load_public_profile(db, current_user)


@router.get("/settings")
def student_settings_get(
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return load_student_settings(db, current_user)


@router.patch("/settings")
def student_settings_patch(
    payload: UpdateStudentSettingsBody,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return update_student_settings(
        db,
        current_user,
        full_name=payload.full_name,
        institution=payload.institution,
        course_year=payload.course_year,
        interests=payload.interests,
        email=payload.email,
        phone_e164=payload.phone_e164,
        privacy=payload.privacy,
    )


@router.get("/settings/avatar")
def student_settings_avatar_get(
    current_user=Depends(require_student),
):
    data, mime = read_student_avatar(current_user)
    return Response(
        content=data,
        media_type=mime,
        headers={"Cache-Control": "no-store"},
    )


@router.post("/settings/avatar")
async def student_settings_avatar_upload(
    file: UploadFile = File(...),
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    data = await file.read()
    return save_student_avatar(db, current_user, data)


@router.delete("/settings/avatar")
def student_settings_avatar_delete(
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return delete_student_avatar(db, current_user)


@router.get("/classmates/{user_id}")
def student_classmate(
    user_id: str,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return public_classmate(db, user_id, viewer=current_user)


@router.get("/blocks")
def student_blocks_list(
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return list_blocked_users(db, current_user)


@router.post("/blocks")
def student_blocks_add(
    payload: UserTargetBody,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return block_user(db, current_user, payload.user_id)


@router.delete("/blocks/{user_id}")
def student_blocks_remove(
    user_id: str,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return unblock_user(db, current_user, user_id)


@router.get("/friends")
def student_friends_list(
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return list_friends(db, current_user)


@router.get("/friends/requests")
def student_friend_requests_list(
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return list_friend_requests(db, current_user)


@router.post("/friends/requests")
def student_friend_requests_send(
    payload: UserTargetBody,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return send_friend_request(db, current_user, payload.user_id)


@router.post("/friends/requests/{request_id}/accept")
def student_friend_requests_accept(
    request_id: str,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return respond_friend_request(db, current_user, request_id, "accept")


@router.post("/friends/requests/{request_id}/decline")
def student_friend_requests_decline(
    request_id: str,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return respond_friend_request(db, current_user, request_id, "decline")


@router.post("/friends/requests/{request_id}/cancel")
def student_friend_requests_cancel(
    request_id: str,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return respond_friend_request(db, current_user, request_id, "cancel")


@router.delete("/friends/{user_id}")
def student_friends_remove(
    user_id: str,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return unfriend_user(db, current_user, user_id)


@router.get("/community")
def student_community(
    current_user=Depends(require_community_participant),
    db: Session = Depends(get_db),
):
    return list_community(db, current_user)


@router.get("/community/join-requests")
def student_community_my_join_requests(
    current_user=Depends(require_community_participant),
    db: Session = Depends(get_db),
):
    return list_my_join_requests(db, current_user)


@router.get("/community/notifications")
def student_community_notifications(
    current_user=Depends(require_community_participant),
    db: Session = Depends(get_db),
):
    return list_community_notifications(db, current_user)


@router.post("/community/groups")
def student_community_create_group(
    payload: CreateGroupBody,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return create_private_group(
        db,
        current_user,
        name=payload.name,
        specialty_tag=payload.specialty_tag,
        institution_label=payload.institution_label,
        join_policy=payload.join_policy,
    )


@router.post("/community/specialties")
def student_community_create_specialty(
    payload: CreateSpecialtyBody,
    current_user=Depends(require_community_participant),
    db: Session = Depends(get_db),
):
    return create_specialty_channel(db, current_user, name=payload.name)


@router.delete("/community/specialties/{slug}")
def student_community_delete_specialty(
    slug: str,
    current_user=Depends(require_community_participant),
    db: Session = Depends(get_db),
):
    return remove_specialty_channel(db, current_user, slug)


@router.post("/community/channels/{slug}/join")
def student_community_join(
    slug: str,
    payload: JoinChannelBody,
    current_user=Depends(require_community_participant),
    db: Session = Depends(get_db),
):
    return join_channel(db, current_user, slug, payload.invite_code)


@router.post("/community/channels/{slug}/invites")
def student_community_invite(
    slug: str,
    payload: InviteMemberBody,
    current_user=Depends(require_community_participant),
    db: Session = Depends(get_db),
):
    return invite_member(db, current_user, slug, payload.user_id, payload.role)


@router.patch("/community/channels/{slug}/members/{user_id}")
def student_community_member_role(
    slug: str,
    user_id: str,
    payload: MemberRoleBody,
    current_user=Depends(require_community_participant),
    db: Session = Depends(get_db),
):
    return promote_member(db, current_user, slug, user_id, payload.role)


@router.delete("/community/channels/{slug}/messages/{message_id}")
def student_community_delete_message(
    slug: str,
    message_id: str,
    current_user=Depends(require_community_participant),
    db: Session = Depends(get_db),
):
    return delete_channel_message(db, current_user, slug, message_id)


@router.get("/community/channels/{slug}/join-requests")
def student_community_join_requests(
    slug: str,
    current_user=Depends(require_community_participant),
    db: Session = Depends(get_db),
):
    return list_pending_join_requests(db, current_user, slug)


@router.post("/community/channels/{slug}/join-requests/{user_id}/approve")
def student_community_approve_join(
    slug: str,
    user_id: str,
    current_user=Depends(require_community_participant),
    db: Session = Depends(get_db),
):
    return approve_join_request(db, current_user, slug, user_id)


@router.post("/community/channels/{slug}/join-requests/{user_id}/reject")
def student_community_reject_join(
    slug: str,
    user_id: str,
    current_user=Depends(require_community_participant),
    db: Session = Depends(get_db),
):
    return reject_join_request(db, current_user, slug, user_id)


@router.post("/community/channels/{slug}/cases/submit")
def student_community_submit_case(
    slug: str,
    body: CaseSubmitBody,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return submit_case_for_review(db, current_user, slug, body.case_id)


@router.get("/community/channels/{slug}/cases/submissions")
def student_community_case_submissions(
    slug: str,
    status: str | None = None,
    current_user=Depends(require_community_participant),
    db: Session = Depends(get_db),
):
    return list_case_submissions(db, current_user, slug, status)


@router.patch("/community/channels/{slug}/cases/submissions/{submission_id}")
def student_community_review_case(
    slug: str,
    submission_id: str,
    body: CaseReviewBody,
    current_user=Depends(require_community_participant),
    db: Session = Depends(get_db),
):
    return review_case_submission(
        db,
        current_user,
        slug,
        submission_id,
        status=body.status,
        faculty_note=body.faculty_note,
    )


@router.get("/community/channels/{slug}/messages")
def student_community_channel_messages(
    slug: str,
    before_id: str | None = None,
    limit: int = 100,
    current_user=Depends(require_community_participant),
    db: Session = Depends(get_db),
):
    return list_channel_messages(db, current_user, slug, limit=limit, before_id=before_id)


@router.post("/community/channels/{slug}/messages", openapi_extra=COMMUNITY_MESSAGE_FORM)
async def student_community_channel_post(
    slug: str,
    request: Request,
    current_user=Depends(require_community_participant),
    db: Session = Depends(get_db),
):
    return await receive_channel_message(request, db, current_user, slug)


@router.get("/community/channels/{slug}/forward-targets")
def student_community_forward_targets(
    slug: str,
    q: str | None = None,
    current_user=Depends(require_community_participant),
    db: Session = Depends(get_db),
):
    return list_forward_targets(db, current_user, slug, q)


@router.post("/community/channels/{slug}/messages/{message_id}/forward")
def student_community_forward_message(
    slug: str,
    message_id: UUID,
    payload: CommunityForwardBody,
    current_user=Depends(require_community_participant),
    db: Session = Depends(get_db),
):
    return forward_channel_message(
        db, current_user, slug, message_id, payload.recipient_ids, payload.room_slugs, payload.client_request_id,
    )


@router.get("/community/channels/{slug}/messages/{message_id}/attachments/{attachment_id}")
def student_community_attachment(
    slug: str,
    message_id: str,
    attachment_id: UUID,
    current_user=Depends(require_community_participant),
    db: Session = Depends(get_db),
):
    return channel_attachment_response(*open_channel_attachment(db, current_user, slug, message_id, attachment_id))


@router.get("/chat")
def student_chat(
    topic: str | None = None,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return list_chat_messages(db, current_user, topic)


@router.get("/chat/saved")
def student_chat_saved(
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return list_saved_messages(db, current_user)


@router.post("/chat")
async def student_chat_post(
    body: str = Form(""),
    topic: str = Form(""),
    file: UploadFile | None = File(None),
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    file_bytes = None
    filename = None
    content_type = None
    if file is not None and file.filename:
        file_bytes = await file.read()
        filename = file.filename
        content_type = file.content_type
    return create_chat_message(
        db,
        current_user,
        body,
        file_bytes,
        filename,
        content_type,
        topic,
    )


@router.post("/chat/{message_id}/pin")
def student_chat_pin(
    message_id: str,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return pin_chat_message(db, current_user, message_id)


@router.delete("/chat/{message_id}/pin")
def student_chat_unpin(
    message_id: str,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return unpin_chat_message(db, current_user, message_id)


@router.get("/chat/attachments/{message_id}")
def student_chat_attachment(
    message_id: str,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return channel_attachment_response(*open_attachment(db, current_user, message_id))


def _inline_headers(filename: str) -> dict[str, str]:
    ascii_name = "".join(ch if 32 <= ord(ch) < 127 and ch not in {'"', "\\"} else "_" for ch in filename)
    ascii_name = ascii_name.strip() or "attachment"
    return {
        "Cache-Control": "private",
        "Content-Disposition": f"inline; filename=\"{ascii_name}\"; filename*=UTF-8''{quote(filename)}",
    }


@router.get("/directory")
def student_directory(
    q: str | None = None,
    university: str | None = None,
    course: str | None = None,
    year: str | None = None,
    location: str | None = None,
    for_direct: bool = False,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return list_directory(
        db,
        current_user,
        q,
        university=university,
        course=course,
        year=year,
        location=location,
        for_direct=for_direct,
    )


@router.get("/messages")
def student_direct_list(
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return list_direct_threads(db, current_user)


@router.post("/messages")
def student_direct_open(
    payload: dict = Body(...),
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    classmate = str(payload.get("with") or "").strip()
    if not classmate:
        raise HTTPException(status_code=400, detail="Choose a classmate.")
    return open_direct_thread(db, current_user, classmate)


@router.get("/messages/{thread_id}")
def student_direct_messages(
    thread_id: str,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return get_thread_messages(db, current_user, thread_id)


@router.delete("/messages/{thread_id}/messages/{message_id}")
def student_direct_message_delete(
    thread_id: str,
    message_id: str,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return delete_direct_message(db, current_user, thread_id, message_id)


class DirectMessageForm(BaseModel):
    body: str = ""
    reply_to_id: UUID | None = None
    voice_duration_ms: int | None = None
    client_message_id: UUID | None = None


class DirectReceiptsBody(BaseModel):
    delivered_through: UUID | None = None
    read_ids: list[UUID] = Field(default_factory=list, max_length=100)


class DirectForwardBody(BaseModel):
    message_id: UUID
    recipient_ids: list[UUID] = Field(min_length=1, max_length=20)
    client_request_id: UUID


class _DirectUploadTooLarge(MultiPartException):
    pass


async def _direct_message_form(request: Request) -> FormData:
    content_type = request.headers.get("content-type", "").split(";", 1)[0].strip().lower()
    if not content_type:
        return FormData()
    multipart = content_type == "multipart/form-data"
    if not multipart and content_type != "application/x-www-form-urlencoded":
        raise HTTPException(415, "Send the message as form data.")

    max_bytes = MAX_UPLOAD_BYTES + 64 * 1024 if multipart else 64 * 1024

    async def limited_stream():
        consumed = 0
        async for part in request.stream():
            consumed += len(part)
            if consumed > max_bytes:
                # The multipart parser catches this exception and closes every temporary file.
                raise _DirectUploadTooLarge("Attachments must total at most 50 MB.")
            yield part

    try:
        if int(request.headers.get("content-length", "0")) > max_bytes:
            raise _DirectUploadTooLarge("Attachments must total at most 50 MB.")
        if multipart:
            return await MultiPartParser(
                request.headers, limited_stream(), max_files=MAX_FILES, max_fields=6, max_part_size=32 * 1024,
            ).parse()
        return await FormParser(request.headers, limited_stream()).parse()
    except _DirectUploadTooLarge as exc:
        raise HTTPException(413, exc.message) from exc
    except (MultiPartException, MultipartParseError, ValueError) as exc:
        raise HTTPException(400, "Invalid form data. Attach at most 8 files.") from exc


@router.post("/messages/{thread_id}", openapi_extra={"requestBody": {"content": {"multipart/form-data": {
    "schema": {"type": "object", "properties": {
        "body": {"type": "string"}, "reply_to_id": {"type": "string", "format": "uuid"},
        "client_message_id": {"type": "string", "format": "uuid"}, "voice_duration_ms": {"type": "integer"},
        "files": {"type": "array", "items": {"type": "string", "format": "binary"}},
        "file": {"type": "string", "format": "binary"},
    }},
}}}})
async def student_direct_post(
    thread_id: str,
    request: Request,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    await run_in_threadpool(authorize_direct_upload, db, current_user, thread_id)
    form = await _direct_message_form(request)
    try:
        try:
            fields = DirectMessageForm.model_validate(dict(form))
        except ValidationError as exc:
            raise HTTPException(422, "Invalid direct message fields.") from exc
        uploads = []
        size = 0
        for key, file in form.multi_items():
            if key not in {"file", "files"}:
                continue
            if not isinstance(file, FormUploadFile) or not file.filename:
                raise HTTPException(400, "Invalid attachment.")
            if file.size and file.size > MAX_FILE_BYTES:
                raise HTTPException(413, "Each attachment must be 25 MB or smaller.")
            data = await file.read(MAX_FILE_BYTES + 1)
            size += len(data)
            if len(data) > MAX_FILE_BYTES or size > MAX_UPLOAD_BYTES:
                raise HTTPException(413, "Each attachment must be at most 25 MB, with 50 MB total.")
            uploads.append(DirectUpload(data, file.filename, file.content_type))
    finally:
        await form.close()
    return await run_in_threadpool(
        create_direct_message, db, current_user, thread_id, fields.body, None, None, None,
        uploads=uploads, reply_to_id=fields.reply_to_id, voice_duration_ms=fields.voice_duration_ms,
        client_message_id=fields.client_message_id,
    )


@router.post("/messages/{thread_id}/receipts")
def student_direct_receipts(
    thread_id: str, payload: DirectReceiptsBody, current_user=Depends(require_student), db: Session = Depends(get_db),
):
    return update_direct_receipts(db, current_user, thread_id, payload.delivered_through, payload.read_ids)


@router.put("/messages/{thread_id}/pins/{message_id}")
def student_direct_pin(
    thread_id: str, message_id: str, current_user=Depends(require_student), db: Session = Depends(get_db),
):
    return set_direct_pin(db, current_user, thread_id, message_id, pinned=True)


@router.delete("/messages/{thread_id}/pins/{message_id}")
def student_direct_unpin(
    thread_id: str, message_id: str, current_user=Depends(require_student), db: Session = Depends(get_db),
):
    return set_direct_pin(db, current_user, thread_id, message_id, pinned=False)


@router.post("/messages/{thread_id}/forward")
def student_direct_forward(
    thread_id: str, payload: DirectForwardBody, current_user=Depends(require_student), db: Session = Depends(get_db),
):
    return forward_direct_message(db, current_user, thread_id, payload.message_id, payload.recipient_ids, payload.client_request_id)


@router.post("/messages/{thread_id}/video")
def student_direct_video(
    thread_id: str,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return join_direct_video(db, current_user, thread_id)


@router.get("/messages/{thread_id}/attachments/{message_id}")
def student_direct_attachment(
    thread_id: str,
    message_id: str,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    data, content_type, filename = open_direct_attachment(db, current_user, thread_id, message_id)
    return _direct_media_response(data, content_type, filename)


@router.get("/messages/{thread_id}/attachments/{message_id}/{attachment_id}")
def student_direct_attachment_item(
    thread_id: str, message_id: str, attachment_id: str,
    current_user=Depends(require_student), db: Session = Depends(get_db),
):
    return _direct_media_response(*open_direct_attachment(db, current_user, thread_id, message_id, attachment_id))


def _direct_media_response(data: bytes, content_type: str, filename: str) -> Response:
    headers = _inline_headers(filename)
    headers["X-Content-Type-Options"] = "nosniff"
    if not content_type.startswith(("image/", "audio/", "video/")):
        headers["Content-Disposition"] = headers["Content-Disposition"].replace("inline;", "attachment;", 1)
    return Response(content=data, media_type=content_type, headers=headers)


@router.get("/messages/{thread_id}/avatar")
def student_direct_avatar(
    thread_id: str, current_user=Depends(require_student), db: Session = Depends(get_db),
):
    data, content_type = open_direct_avatar(db, current_user, thread_id)
    return Response(
        content=data, media_type=content_type,
        headers={"Cache-Control": "private, no-store", "X-Content-Type-Options": "nosniff"},
    )


@router.get("/analyser/documents")
def student_analyser_list(
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return list_documents(db, current_user)


@router.post("/analyser/documents")
async def student_analyser_upload(
    file: UploadFile = File(...),
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    data = await file.read()
    return create_document(db, current_user, data, file.filename or "", file.content_type)


@router.post("/analyser/url")
def student_analyser_url(
    payload: dict = Body(...),
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return create_document_from_url(db, current_user, str(payload.get("url") or ""))


@router.get("/analyser/documents/{document_id}")
def student_analyser_detail(
    document_id: str,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return get_document(db, current_user, document_id)


@router.delete("/analyser/documents/{document_id}")
def student_analyser_delete(
    document_id: str,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return delete_document(db, current_user, document_id)


@router.get("/analyser/documents/{document_id}/file")
def student_analyser_file(
    document_id: str,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    data, content_type, filename = open_document_file(db, current_user, document_id)
    return Response(content=data, media_type=content_type, headers=_inline_headers(filename))


@router.post("/analyser/documents/{document_id}/questions")
def student_analyser_ask(
    document_id: str,
    payload: dict = Body(...),
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return ask_document(db, current_user, document_id, str(payload.get("question") or ""))


@router.post("/search")
def student_medical_search(
    payload: dict = Body(...),
    current_user=Depends(require_student),
):
    del current_user
    raw = payload.get("query")
    return search_medical("" if raw is None else str(raw))


@router.get("/cases")
def student_cases(
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return list_cases(db, current_user)


@router.post("/cases")
def student_case_create(
    payload: dict = Body(...),
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return create_case(
        db,
        current_user,
        "" if payload.get("specialty") is None else str(payload.get("specialty")),
        "" if payload.get("difficulty") is None else str(payload.get("difficulty")),
    )


@router.get("/cases/{case_id}")
def student_case_detail(
    case_id: str,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return get_case(db, current_user, case_id)


@router.post("/cases/{case_id}/history")
def student_case_history(
    case_id: str,
    payload: dict = Body(...),
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return history_turn(
        db,
        current_user,
        case_id,
        "" if payload.get("prompt") is None else str(payload.get("prompt")),
    )


@router.post("/cases/{case_id}/workup")
def student_case_workup(
    case_id: str,
    payload: dict = Body(...),
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return workup_turn(
        db,
        current_user,
        case_id,
        "" if payload.get("prompt") is None else str(payload.get("prompt")),
    )


@router.post("/cases/{case_id}/submit")
def student_case_submit(
    case_id: str,
    payload: dict = Body(...),
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return submit_case(db, current_user, case_id, payload)


@router.post("/cases/{case_id}/documents")
async def student_case_document_upload(
    case_id: str,
    file: UploadFile = File(...),
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    data = await file.read()
    return upload_case_document(db, current_user, case_id, data, file.filename or "", file.content_type)


@router.post("/cases/{case_id}/documents/{document_id}/file")
async def student_case_document_replace(
    case_id: str,
    document_id: str,
    file: UploadFile = File(...),
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    data = await file.read()
    return replace_case_document(
        db,
        current_user,
        case_id,
        document_id,
        data,
        file.filename or "",
        file.content_type,
    )


@router.patch("/cases/{case_id}/documents/{document_id}")
def student_case_document_update(
    case_id: str,
    document_id: str,
    payload: dict = Body(...),
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return update_case_document(db, current_user, case_id, document_id, payload)


@router.delete("/cases/{case_id}/documents/{document_id}")
def student_case_document_delete(
    case_id: str,
    document_id: str,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return delete_case_document(db, current_user, case_id, document_id)


@router.get("/research/briefs")
def student_research_briefs(
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return list_briefs(db, current_user)


@router.post("/research")
def student_research_create(
    payload: dict = Body(...),
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return create_brief(
        db,
        current_user,
        "" if payload.get("query") is None else str(payload.get("query")),
        "" if payload.get("mode") is None else str(payload.get("mode")),
    )


@router.get("/research/briefs/{brief_id}")
def student_research_detail(
    brief_id: str,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return get_brief(db, current_user, brief_id)


@router.delete("/research/briefs/{brief_id}")
def student_research_delete(
    brief_id: str,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return delete_brief(db, current_user, brief_id)


@router.get("/study/decks")
def student_study_decks(
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return list_decks(db, current_user)


@router.post("/study/decks")
def student_study_create(
    payload: dict = Body(...),
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return create_deck(db, current_user, payload)


@router.get("/study/decks/{deck_id}")
def student_study_detail(
    deck_id: str,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return get_deck(db, current_user, deck_id)


@router.delete("/study/decks/{deck_id}")
def student_study_delete(
    deck_id: str,
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return delete_deck(db, current_user, deck_id)


@router.post("/study/decks/{deck_id}/attempts")
def student_study_attempt(
    deck_id: str,
    payload: dict = Body(...),
    current_user=Depends(require_student),
    db: Session = Depends(get_db),
):
    return record_attempt(db, current_user, deck_id, payload)


@router.get("/anatomy/regions/{region_id}")
def student_anatomy_region(region_id: str, current_user=Depends(require_student)):
    del current_user
    return get_region(region_id)


@router.get("/anatomy/regions")
def student_anatomy_regions(current_user=Depends(require_student)):
    del current_user
    return list_regions()


@router.get("/anatomy/search")
def student_anatomy_search(q: str | None = None, current_user=Depends(require_student)):
    del current_user
    return search_structures(q)


@router.get("/anatomy/structure/{structure_id}")
def student_anatomy_structure_record(structure_id: str, current_user=Depends(require_student)):
    del current_user
    return get_structure_record(structure_id)


@router.get("/anatomy/systems")
def student_anatomy_systems(current_user=Depends(require_student)):
    del current_user
    return list_systems()


@router.get("/anatomy/systems/{system_id}")
def student_anatomy_system(system_id: str, current_user=Depends(require_student)):
    del current_user
    return get_system(system_id)


@router.get("/anatomy/systems/{system_id}/structures/{structure_id}")
def student_anatomy_structure(
    system_id: str,
    structure_id: str,
    current_user=Depends(require_student),
):
    del current_user
    return get_structure(system_id, structure_id)


@router.post("/anatomy/ask")
def student_anatomy_ask(
    payload: dict = Body(...),
    current_user=Depends(require_student),
):
    del current_user
    return ask_anatomy(payload)
