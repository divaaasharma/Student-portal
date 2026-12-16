"""Global chat rows for the student portal. Contact fields are not stored here."""

from __future__ import annotations

import uuid

from sqlalchemy import JSON, Boolean, CheckConstraint, Column, DateTime, ForeignKey, Index, Integer, String, Text, UniqueConstraint, false
from sqlalchemy.dialects.postgresql import JSONB, UUID
from sqlalchemy.sql import func

from src.database.connection import Base


class StudentChatMessage(Base):
    __tablename__ = "student_chat_messages"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    author_user_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    body = Column(Text, nullable=True)
    attachment_kind = Column(String(16), nullable=False, default="none")
    original_filename = Column(String(255), nullable=True)
    content_type = Column(String(120), nullable=True)
    byte_size = Column(Integer, nullable=True)
    storage_backend = Column(String(16), nullable=True)
    storage_key = Column(String(512), nullable=True)
    topic = Column(String(32), nullable=True, index=True)
    channel_id = Column(
        UUID(as_uuid=True),
        ForeignKey("student_community_channels.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    client_message_id = Column(UUID(as_uuid=True), nullable=True)
    reply_to_id = Column(
        UUID(as_uuid=True),
        ForeignKey("student_chat_messages.id", name="fk_student_chat_reply", ondelete="SET NULL"),
        index=True,
    )
    forwarded = Column(Boolean, nullable=False, default=False, server_default=false())
    created_at = Column(DateTime, default=func.current_timestamp(), index=True)

    __table_args__ = (
        Index("uq_student_chat_client_id", "channel_id", "author_user_id", "client_message_id", unique=True),
        CheckConstraint(
            "topic IS NULL OR topic IN ("
            "'Anatomy', 'Physiology', 'Pathology', 'Pharmacology', "
            "'Clinical Cases', 'Research'"
            ")",
            name="ck_student_chat_topic",
        ),
    )


class StudentChatAttachment(Base):
    __tablename__ = "student_chat_attachments"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    message_id = Column(
        UUID(as_uuid=True), ForeignKey("student_chat_messages.id", ondelete="CASCADE"), nullable=False,
    )
    position = Column(Integer, nullable=False)
    kind = Column(String(16), nullable=False)
    filename = Column(String(255), nullable=False)
    content_type = Column(String(120), nullable=False)
    byte_size = Column(Integer, nullable=False)
    storage_backend = Column(String(16), nullable=False)
    storage_key = Column(String(512), nullable=False)

    __table_args__ = (
        UniqueConstraint("message_id", "position", name="uq_student_chat_attachment_position"),
        CheckConstraint("position >= 0 AND byte_size > 0", name="ck_student_chat_attachment_size"),
        CheckConstraint(
            "kind IN ('image', 'video', 'pdf', 'note', 'document')",
            name="ck_student_chat_attachment_kind",
        ),
    )


class StudentCommunityForwardRequest(Base):
    """Atomic retry receipt; it survives deletion of a source or destination message."""

    __tablename__ = "student_community_forward_requests"

    actor_user_id = Column(
        UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True,
    )
    client_request_id = Column(UUID(as_uuid=True), primary_key=True)
    fingerprint = Column(String(64), nullable=False)
    message_ids = Column(JSON, nullable=False)


class StudentCommunityChannel(Base):
    __tablename__ = "student_community_channels"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    kind = Column(String(24), nullable=False)
    slug = Column(String(64), nullable=False, unique=True)
    name = Column(String(120), nullable=False)
    specialty_tag = Column(String(32), nullable=True)
    institution_label = Column(String(200), nullable=True)
    join_policy = Column(String(16), nullable=False, default="open")
    created_by_user_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    organization_id = Column(
        UUID(as_uuid=True),
        ForeignKey("organizations.id", ondelete="SET NULL"),
        nullable=True,
    )
    invite_code = Column(String(32), nullable=True, unique=True, index=True)
    is_archived = Column(Boolean, nullable=False, default=False)
    created_at = Column(DateTime, default=func.current_timestamp())

    __table_args__ = (
        CheckConstraint(
            "kind IN ('general', 'specialty', 'private_group')",
            name="ck_student_community_channel_kind",
        ),
        CheckConstraint(
            "join_policy IN ('open', 'invite', 'request')",
            name="ck_student_community_channel_join_policy",
        ),
    )


class StudentChannelMember(Base):
    __tablename__ = "student_channel_members"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    channel_id = Column(
        UUID(as_uuid=True),
        ForeignKey("student_community_channels.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    user_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    role = Column(String(16), nullable=False, default="member")
    status = Column(String(16), nullable=False, default="active")
    joined_at = Column(DateTime, default=func.current_timestamp())

    __table_args__ = (
        UniqueConstraint("channel_id", "user_id", name="uq_student_channel_member"),
        CheckConstraint(
            "role IN ('owner', 'moderator', 'member')",
            name="ck_student_channel_member_role",
        ),
        CheckConstraint(
            "status IN ('pending', 'active', 'banned')",
            name="ck_student_channel_member_status",
        ),
    )


class StudentChannelCaseSubmission(Base):
    __tablename__ = "student_channel_case_submissions"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    channel_id = Column(
        UUID(as_uuid=True),
        ForeignKey("student_community_channels.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    case_id = Column(
        UUID(as_uuid=True),
        ForeignKey("student_clinical_cases.id", ondelete="CASCADE"),
        nullable=False,
    )
    submitted_by_user_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    status = Column(String(20), nullable=False, default="pending")
    faculty_note = Column(Text, nullable=True)
    reviewed_by_user_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="SET NULL"),
        nullable=True,
    )
    reviewed_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=func.current_timestamp())

    __table_args__ = (
        UniqueConstraint("channel_id", "case_id", name="uq_student_channel_case_once"),
        CheckConstraint(
            "status IN ('pending', 'under_review', 'reviewed')",
            name="ck_student_channel_case_submission_status",
        ),
    )


class StudentChatPin(Base):
    """A private bookmark. One student, one global-chat message. No contact fields."""

    __tablename__ = "student_chat_pins"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    user_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    message_id = Column(
        UUID(as_uuid=True),
        ForeignKey("student_chat_messages.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    created_at = Column(DateTime, default=func.current_timestamp(), index=True)

    __table_args__ = (
        UniqueConstraint("user_id", "message_id", name="uq_student_chat_pin"),
    )


class StudentDirectThread(Base):
    """One conversation for an unordered pair of students."""

    __tablename__ = "student_direct_threads"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    participant_low = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    participant_high = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
    )
    created_at = Column(DateTime, default=func.current_timestamp())
    updated_at = Column(DateTime, default=func.current_timestamp(), index=True)

    __table_args__ = (
        UniqueConstraint(
            "participant_low",
            "participant_high",
            name="uq_student_direct_pair",
        ),
        CheckConstraint(
            "participant_low < participant_high",
            name="ck_student_direct_pair_order",
        ),
    )


class StudentDirectMessage(Base):
    """A message inside a 1-on-1 student thread. Contact fields are not stored."""

    __tablename__ = "student_direct_messages"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    thread_id = Column(
        UUID(as_uuid=True),
        ForeignKey("student_direct_threads.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    author_user_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    body = Column(Text, nullable=True)
    attachment_kind = Column(String(16), nullable=False, default="none")
    original_filename = Column(String(255), nullable=True)
    content_type = Column(String(120), nullable=True)
    byte_size = Column(Integer, nullable=True)
    storage_backend = Column(String(16), nullable=True)
    storage_key = Column(String(512), nullable=True)
    created_at = Column(DateTime, default=func.current_timestamp(), index=True)
    delivered_at = Column(DateTime)
    read_at = Column(DateTime)
    reply_to_id = Column(UUID(as_uuid=True), ForeignKey("student_direct_messages.id", ondelete="SET NULL"), index=True)
    forwarded_from_id = Column(UUID(as_uuid=True), ForeignKey("student_direct_messages.id", ondelete="SET NULL"), index=True)
    forwarded = Column(Boolean, nullable=False, default=False, server_default=false())
    client_message_id = Column(UUID(as_uuid=True))

    __table_args__ = (
        UniqueConstraint("thread_id", "author_user_id", "client_message_id", name="uq_student_dm_client_id"),
        CheckConstraint(
            "read_at IS NULL OR (delivered_at IS NOT NULL AND read_at >= delivered_at)",
            name="ck_student_dm_receipt_order",
        ),
    )


class StudentDirectAttachment(Base):
    __tablename__ = "student_direct_attachments"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    message_id = Column(
        UUID(as_uuid=True), ForeignKey("student_direct_messages.id", ondelete="CASCADE"), nullable=False,
    )
    position = Column(Integer, nullable=False)
    kind = Column(String(16), nullable=False)
    filename = Column(String(255), nullable=False)
    content_type = Column(String(120), nullable=False)
    byte_size = Column(Integer, nullable=False)
    storage_backend = Column(String(16), nullable=False)
    storage_key = Column(String(512), nullable=False)
    duration_ms = Column(Integer)

    __table_args__ = (
        UniqueConstraint("message_id", "position", name="uq_student_dm_attachment_position"),
        CheckConstraint("position >= 0 AND byte_size > 0", name="ck_student_dm_attachment_size"),
        CheckConstraint(
            "(kind = 'voice' AND duration_ms IS NOT NULL AND duration_ms > 0) OR "
            "(kind <> 'voice' AND duration_ms IS NULL)",
            name="ck_student_dm_voice_duration",
        ),
    )


class StudentDirectPin(Base):
    __tablename__ = "student_direct_pins"

    message_id = Column(
        UUID(as_uuid=True), ForeignKey("student_direct_messages.id", ondelete="CASCADE"), primary_key=True,
    )
    pinned_by = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    pinned_at = Column(DateTime, nullable=False)


class StudentDirectPresence(Base):
    __tablename__ = "student_direct_presence"

    user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    last_seen_at = Column(DateTime, nullable=False)


class StudentAnalyserDocument(Base):
    """A thesis, note, or image uploaded for grounded Q&A. Owned by one student."""

    __tablename__ = "student_analyser_documents"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_user_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    filename = Column(String(255), nullable=False)
    kind = Column(String(16), nullable=False)
    content_type = Column(String(120), nullable=False)
    byte_size = Column(Integer, nullable=False)
    storage_backend = Column(String(16), nullable=False)
    storage_key = Column(String(512), nullable=False)
    extracted_text = Column(Text, nullable=True)
    page_count = Column(Integer, nullable=True)
    created_at = Column(DateTime, default=func.current_timestamp(), index=True)


class StudentAnalyserMessage(Base):
    """A question or grounded answer for one analyser document."""

    __tablename__ = "student_analyser_messages"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    document_id = Column(
        UUID(as_uuid=True),
        ForeignKey("student_analyser_documents.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    role = Column(String(16), nullable=False)
    body = Column(Text, nullable=False)
    created_at = Column(DateTime, default=func.current_timestamp(), index=True)


class StudentClinicalCase(Base):
    """One simulated encounter. The hidden case stays on the server."""

    __tablename__ = "student_clinical_cases"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_user_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    specialty = Column(String(40), nullable=False)
    difficulty = Column(String(32), nullable=False)
    status = Column(String(16), nullable=False, default="active")
    title = Column(String(200), nullable=False)
    chief_complaint = Column(Text, nullable=False)
    opening = Column(Text, nullable=False)
    vitals = Column(JSONB, nullable=False)
    hidden_case = Column(JSONB, nullable=False)
    submission = Column(JSONB, nullable=True)
    debrief = Column(JSONB, nullable=True)
    created_at = Column(DateTime, default=func.current_timestamp(), index=True)
    updated_at = Column(DateTime, default=func.current_timestamp(), index=True)

    __table_args__ = (
        CheckConstraint(
            "specialty IN ("
            "'Cardiology', 'Pulmonology', 'Neurology', 'Gastroenterology', "
            "'Infectious Disease', 'Emergency Medicine'"
            ")",
            name="ck_student_case_specialty",
        ),
        CheckConstraint(
            "difficulty IN ('Pre-Clinical', 'Clinical Clerkship', 'Intern')",
            name="ck_student_case_difficulty",
        ),
        CheckConstraint(
            "status IN ('active', 'submitted')",
            name="ck_student_case_status",
        ),
    )


class StudentClinicalCaseDocument(Base):
    """A file the student attached to one practice case."""

    __tablename__ = "student_clinical_case_documents"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    case_id = Column(
        UUID(as_uuid=True),
        ForeignKey("student_clinical_cases.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    filename = Column(String(255), nullable=False)
    kind = Column(String(16), nullable=False)
    content_type = Column(String(120), nullable=False)
    byte_size = Column(Integer, nullable=False)
    body = Column(Text, nullable=True)
    storage_backend = Column(String(16), nullable=True)
    storage_key = Column(String(512), nullable=True)
    created_at = Column(DateTime, default=func.current_timestamp())
    updated_at = Column(DateTime, default=func.current_timestamp(), index=True)

    __table_args__ = (
        CheckConstraint(
            "kind IN ('pdf', 'note', 'image')",
            name="ck_student_case_document_kind",
        ),
    )


class StudentClinicalCaseTurn(Base):
    """A history or workup exchange. Contact fields are not stored."""

    __tablename__ = "student_clinical_case_turns"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    case_id = Column(
        UUID(as_uuid=True),
        ForeignKey("student_clinical_cases.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    kind = Column(String(16), nullable=False)
    prompt = Column(Text, nullable=False)
    response = Column(Text, nullable=False)
    created_at = Column(DateTime, default=func.current_timestamp(), index=True)

    __table_args__ = (
        CheckConstraint(
            "kind IN ('history', 'workup')",
            name="ck_student_case_turn_kind",
        ),
    )


class StudentResearchBrief(Base):
    """A saved research brief. Citations are copied only from retrieved sources."""

    __tablename__ = "student_research_briefs"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_user_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    mode = Column(String(16), nullable=False)
    query = Column(Text, nullable=False)
    title = Column(String(200), nullable=False)
    sources = Column(JSONB, nullable=False)
    body = Column(JSONB, nullable=False)
    created_at = Column(DateTime, default=func.current_timestamp(), index=True)

    __table_args__ = (
        CheckConstraint(
            "mode IN ('synthesis', 'protocol')",
            name="ck_student_research_mode",
        ),
    )


class StudentStudyDeck(Base):
    """Flashcards or a quiz owned by one student. Contact fields are not stored."""

    __tablename__ = "student_study_decks"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_user_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    kind = Column(String(16), nullable=False)
    source = Column(String(16), nullable=False)
    topic = Column(Text, nullable=True)
    document_id = Column(
        UUID(as_uuid=True),
        ForeignKey("student_analyser_documents.id", ondelete="SET NULL"),
        nullable=True,
        index=True,
    )
    exam = Column(String(16), nullable=True)
    title = Column(String(200), nullable=False)
    cards = Column(JSONB, nullable=False)
    attempts = Column(JSONB, nullable=False)
    created_at = Column(DateTime, default=func.current_timestamp(), index=True)
    updated_at = Column(DateTime, default=func.current_timestamp(), index=True)

    __table_args__ = (
        CheckConstraint(
            "kind IN ('flashcards', 'quiz')",
            name="ck_student_study_kind",
        ),
        CheckConstraint(
            "source IN ('topic', 'document')",
            name="ck_student_study_source",
        ),
        CheckConstraint(
            "exam IS NULL OR exam IN ('USMLE', 'NEET-PG', 'MBBS')",
            name="ck_student_study_exam",
        ),
        CheckConstraint(
            "(kind = 'flashcards' AND exam IS NULL) OR (kind = 'quiz' AND exam IS NOT NULL)",
            name="ck_student_study_exam_shape",
        ),
        CheckConstraint(
            "(source = 'topic' AND topic IS NOT NULL AND document_id IS NULL) OR "
            "(source = 'document' AND document_id IS NOT NULL AND topic IS NULL)",
            name="ck_student_study_source_shape",
        ),
    )

class StudentUserBlock(Base):
    """Cross-surface student block list (Communities + Personal Chat)."""

    __tablename__ = "student_user_blocks"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    blocker_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    blocked_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    scope = Column(String(32), nullable=False, default="all")
    created_at = Column(DateTime, default=func.current_timestamp(), index=True)

    __table_args__ = (
        UniqueConstraint("blocker_id", "blocked_id", name="uq_student_user_block"),
    )


class StudentFriendship(Base):
    """Two-way student friendship / request lifecycle."""

    __tablename__ = "student_friendships"

    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    pair_low_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    pair_high_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    requester_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    addressee_id = Column(
        UUID(as_uuid=True),
        ForeignKey("users.id", ondelete="CASCADE"),
        nullable=False,
        index=True,
    )
    status = Column(String(20), nullable=False, default="pending")
    created_at = Column(DateTime, default=func.current_timestamp(), index=True)
    updated_at = Column(DateTime, default=func.current_timestamp(), onupdate=func.current_timestamp())

    __table_args__ = (
        UniqueConstraint("pair_low_id", "pair_high_id", name="uq_student_friendship_pair"),
        CheckConstraint(
            "status IN ('pending', 'accepted', 'declined', 'cancelled')",
            name="ck_student_friendship_status",
        ),
    )


# Register Community moderation tables on the shared metadata.
from modules.student import community_moderation_models as _community_moderation_models  # noqa: E402,F401


class StudentEvidenceSession(Base):
    """One research-appraisal session. Claims are stored only after citation checks."""

    __tablename__ = "student_evidence_sessions"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    question = Column(Text, nullable=False)
    profile_snapshot = Column(JSON, nullable=False)
    created_at = Column(DateTime, default=func.current_timestamp(), index=True)


class StudentEvidenceWork(Base):
    __tablename__ = "student_evidence_works"
    __table_args__ = (
        UniqueConstraint("session_id", "openalex_id", name="uq_student_evidence_work"),
    )
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    session_id = Column(UUID(as_uuid=True), ForeignKey("student_evidence_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    openalex_id = Column(String(32), nullable=False)
    title = Column(Text, nullable=False)
    year = Column(Integer, nullable=True)
    doi = Column(String(255), nullable=True)
    landing_url = Column(Text, nullable=True)
    is_preprint = Column(Boolean, nullable=False, default=False)
    abstract = Column(Text, nullable=False, default="")
    verified_at = Column(DateTime, default=func.current_timestamp())


class StudentEvidencePassage(Base):
    __tablename__ = "student_evidence_passages"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    work_id = Column(UUID(as_uuid=True), ForeignKey("student_evidence_works.id", ondelete="CASCADE"), nullable=False, index=True)
    ordinal = Column(Integer, nullable=False)
    source_kind = Column(String(16), nullable=False)
    text = Column(Text, nullable=False)


class StudentEvidenceClaim(Base):
    __tablename__ = "student_evidence_claims"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    session_id = Column(UUID(as_uuid=True), ForeignKey("student_evidence_sessions.id", ondelete="CASCADE"), nullable=False, index=True)
    work_id = Column(UUID(as_uuid=True), ForeignKey("student_evidence_works.id", ondelete="SET NULL"), nullable=True)
    label = Column(String(32), nullable=False)
    text = Column(Text, nullable=False)
    quote = Column(Text, nullable=True)
    reason = Column(Text, nullable=True)
    created_at = Column(DateTime, default=func.current_timestamp())


class StudentResearchPlan(Base):
    """Approved schedule for specialty research reports. Voice stays off until opted in."""

    __tablename__ = "student_research_plans"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, unique=True)
    specialty = Column(String(120), nullable=False)
    cadence_days = Column(Integer, nullable=False, default=7)
    approved_at = Column(DateTime, nullable=True)
    voice_opt_in = Column(Boolean, nullable=False, default=False)
    next_run_at = Column(DateTime, nullable=True)
    created_at = Column(DateTime, default=func.current_timestamp())


class StudentResearchReport(Base):
    __tablename__ = "student_research_reports"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    plan_id = Column(UUID(as_uuid=True), ForeignKey("student_research_plans.id", ondelete="CASCADE"), nullable=False)
    specialty = Column(String(120), nullable=False)
    body = Column(JSON, nullable=False)
    created_at = Column(DateTime, default=func.current_timestamp(), index=True)


class StudentClinicReminder(Base):
    __tablename__ = "student_clinic_reminders"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(200), nullable=False)
    starts_at = Column(DateTime, nullable=False, index=True)
    location = Column(String(200), nullable=True)
    created_at = Column(DateTime, default=func.current_timestamp())


class StudentResearchTimeline(Base):
    __tablename__ = "student_research_timeline"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    kind = Column(String(24), nullable=False)
    title = Column(String(200), nullable=False)
    detail = Column(Text, nullable=True)
    occurs_at = Column(DateTime, nullable=False, index=True)


class StudentLectureNote(Base):
    """Structured study notes from a lecture video, audio, PDF, Word file, or transcript."""

    __tablename__ = "student_lecture_notes"
    id = Column(UUID(as_uuid=True), primary_key=True, default=uuid.uuid4)
    owner_user_id = Column(UUID(as_uuid=True), ForeignKey("users.id", ondelete="CASCADE"), nullable=False, index=True)
    title = Column(String(200), nullable=False)
    source_kind = Column(String(16), nullable=False)
    filename = Column(String(255), nullable=False)
    source_text = Column(Text, nullable=False)
    notes = Column(JSON, nullable=False)
    quiz_index = Column(Integer, nullable=False, default=0)
    created_at = Column(DateTime, default=func.current_timestamp(), index=True)

    __table_args__ = (
        CheckConstraint("source_kind IN ('video', 'audio', 'pdf', 'docx', 'txt')", name="ck_student_lecture_source"),
    )
