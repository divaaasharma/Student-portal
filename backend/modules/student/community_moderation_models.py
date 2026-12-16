"""Persistence for Community moderation; never used by Personal Chats."""

from uuid import uuid4

from sqlalchemy import (
    JSON, CheckConstraint, Column, DateTime, Float, ForeignKey, Index, Integer,
    LargeBinary, String, UniqueConstraint, Uuid, func,
)

from src.database.connection import Base


class ModerationCase(Base):
    __tablename__ = "student_moderation_cases"
    __table_args__ = (
        CheckConstraint("severity BETWEEN 0 AND 100", name="ck_student_mod_severity"),
        CheckConstraint("confidence IS NULL OR confidence BETWEEN 0 AND 1", name="ck_student_mod_confidence"),
        Index("ix_student_mod_case_queue", "required_rank", "status", "created_at"),
        Index("ix_student_mod_case_subject", "subject_id", "created_at"),
    )
    id = Column(Uuid, primary_key=True, default=uuid4)
    channel_id = Column(Uuid, ForeignKey("student_community_channels.id"), nullable=False)
    subject_id = Column(Uuid, ForeignKey("users.id"), nullable=False)
    # Keep the identifier after message removal; this is evidence, not a live join.
    message_id = Column(Uuid)
    incident_key = Column(String(64), nullable=False, unique=True)
    content_digest = Column(String(64))
    source = Column(String(8), nullable=False)
    status = Column(String(24), nullable=False, default="submitted")
    category = Column(String(80), nullable=False)
    severity = Column(Integer, nullable=False, default=0)
    confidence = Column(Float)
    required_rank = Column(Integer, nullable=False)
    evidence = Column(LargeBinary)
    explanation = Column(String(500))
    rewrite = Column(LargeBinary)
    resolution = Column(String(2000))
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    updated_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now(), onupdate=func.now())


class ModerationReport(Base):
    __tablename__ = "student_moderation_reports"
    __table_args__ = (
        UniqueConstraint("case_id", "reporter_id", name="uq_student_mod_case_reporter"),
        Index("ix_student_mod_reporter_date", "reporter_id", "created_at"),
    )
    id = Column(Uuid, primary_key=True, default=uuid4)
    case_id = Column(Uuid, ForeignKey("student_moderation_cases.id"), nullable=False)
    reporter_id = Column(Uuid, ForeignKey("users.id"), nullable=False)
    reason = Column(String(80), nullable=False)
    description = Column(LargeBinary)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())


class ModerationAppeal(Base):
    __tablename__ = "student_moderation_appeals"
    __table_args__ = (
        UniqueConstraint("case_id", "appellant_id", name="uq_student_mod_case_appellant"),
        Index("ix_student_mod_appeal_status", "status", "created_at"),
    )
    id = Column(Uuid, primary_key=True, default=uuid4)
    case_id = Column(Uuid, ForeignKey("student_moderation_cases.id"), nullable=False)
    appellant_id = Column(Uuid, ForeignKey("users.id"), nullable=False)
    reason = Column(LargeBinary, nullable=False)
    status = Column(String(24), nullable=False, default="submitted")
    resolution = Column(String(2000))
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())


class ModerationStrike(Base):
    __tablename__ = "student_moderation_strikes"
    __table_args__ = (
        CheckConstraint("points > 0", name="ck_student_mod_positive_points"),
        Index("ix_student_mod_strike_active", "subject_id", "expires_at"),
    )
    id = Column(Uuid, primary_key=True, default=uuid4)
    case_id = Column(Uuid, ForeignKey("student_moderation_cases.id"), nullable=False, unique=True)
    subject_id = Column(Uuid, ForeignKey("users.id"), nullable=False)
    points = Column(Integer, nullable=False)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    expires_at = Column(DateTime(timezone=True), nullable=False)
    revoked_at = Column(DateTime(timezone=True))


class ModerationRestriction(Base):
    __tablename__ = "student_moderation_restrictions"
    __table_args__ = (Index("ix_student_mod_restriction_subject", "subject_id", "channel_id", "ends_at"),)
    id = Column(Uuid, primary_key=True, default=uuid4)
    case_id = Column(Uuid, ForeignKey("student_moderation_cases.id"), index=True)
    subject_id = Column(Uuid, ForeignKey("users.id"), nullable=False)
    channel_id = Column(Uuid, ForeignKey("student_community_channels.id"))
    kind = Column(String(32), nullable=False)
    reason = Column(String(2000), nullable=False)
    starts_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
    ends_at = Column(DateTime(timezone=True))
    revoked_at = Column(DateTime(timezone=True))


class ModerationPreference(Base):
    __tablename__ = "student_moderation_preferences"
    owner_id = Column(Uuid, ForeignKey("users.id", ondelete="CASCADE"), primary_key=True)
    kind = Column(String(24), primary_key=True)
    target_id = Column(Uuid, primary_key=True)


class ModerationPolicy(Base):
    __tablename__ = "student_moderation_policy"
    id = Column(Integer, primary_key=True)
    config = Column(JSON, nullable=False)


class ModerationAudit(Base):
    __tablename__ = "student_moderation_audit"
    __table_args__ = (Index("ix_student_mod_audit_case_date", "case_id", "created_at"),)
    id = Column(Uuid, primary_key=True, default=uuid4)
    # No cascading FK: account deletion must not erase the audit trail.
    case_id = Column(Uuid)
    actor_id = Column(Uuid)
    action = Column(String(80), nullable=False)
    metadata_json = Column(JSON, nullable=False, default=dict)
    created_at = Column(DateTime(timezone=True), nullable=False, server_default=func.now())
