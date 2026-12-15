from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    BigInteger,
    Boolean,
    CheckConstraint,
    DateTime,
    ForeignKey,
    Index,
    Integer,
    Numeric,
    String,
    Text,
    UniqueConstraint,
    func,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


DEFAULT_WORKSPACE_ID = "ws_default_01"


class Workspace(Base):
    """Tenant workspace isolating staff, jobs, applications, and reviews."""

    __tablename__ = "workspaces"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    name: Mapped[str] = mapped_column(String(160), nullable=False)
    slug: Mapped[str] = mapped_column(String(160), unique=True, nullable=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class StaffUser(Base):
    """Internal staff account (Recruiter or HiringManager)."""

    __tablename__ = "staff_users"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    workspace_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("workspaces.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
        default=DEFAULT_WORKSPACE_ID,
        server_default=DEFAULT_WORKSPACE_ID,
    )
    email: Mapped[str] = mapped_column(String(255), unique=True, nullable=False)
    full_name: Mapped[str] = mapped_column(String(255), nullable=False)
    role: Mapped[str] = mapped_column(String(32), nullable=False)
    password_hash: Mapped[str] = mapped_column(String(255), nullable=False)
    is_active: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    workspace: Mapped["Workspace"] = relationship()


class Job(Base):
    """Job requisition with lifecycle status and public slug."""

    __tablename__ = "jobs"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    workspace_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("workspaces.id", ondelete="RESTRICT"),
        nullable=False,
        index=True,
        default=DEFAULT_WORKSPACE_ID,
        server_default=DEFAULT_WORKSPACE_ID,
    )
    slug: Mapped[str] = mapped_column(String(160), unique=True, nullable=False)
    title: Mapped[str] = mapped_column(String(255), nullable=False)
    department: Mapped[str] = mapped_column(String(120), nullable=False)
    location: Mapped[str] = mapped_column(String(160), nullable=False)
    employment_type: Mapped[str] = mapped_column(String(64), nullable=False)
    description: Mapped[str] = mapped_column(Text, nullable=False)
    required_qualifications: Mapped[str | None] = mapped_column(Text, nullable=True)
    preferred_qualifications: Mapped[str | None] = mapped_column(Text, nullable=True)
    responsibilities: Mapped[str | None] = mapped_column(Text, nullable=True)
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="Draft")
    created_by_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("staff_users.id", ondelete="RESTRICT"), nullable=False
    )
    published_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    closed_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    active_rubric_id: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey(
            "rubrics.id",
            ondelete="SET NULL",
            use_alter=True,
            name="fk_jobs_active_rubric_id",
        ),
        nullable=True,
    )
    draft_rubric_id: Mapped[str | None] = mapped_column(
        String(64),
        ForeignKey(
            "rubrics.id",
            ondelete="SET NULL",
            use_alter=True,
            name="fk_jobs_draft_rubric_id",
        ),
        nullable=True,
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )
    updated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    screening_questions: Mapped[list["ScreeningQuestion"]] = relationship(
        back_populates="job",
        order_by="ScreeningQuestion.display_order",
        cascade="all, delete-orphan",
    )
    rubrics: Mapped[list["Rubric"]] = relationship(
        back_populates="job",
        foreign_keys="Rubric.job_id",
        order_by="Rubric.version_number",
        cascade="all, delete-orphan",
    )
    active_rubric: Mapped["Rubric | None"] = relationship(
        foreign_keys=[active_rubric_id],
        post_update=True,
    )
    draft_rubric: Mapped["Rubric | None"] = relationship(
        foreign_keys=[draft_rubric_id],
        post_update=True,
    )

    @property
    def rubric(self) -> "Rubric | None":
        """Return the active rubric when present, otherwise the edit draft or latest version."""
        if self.active_rubric is not None:
            return self.active_rubric
        if self.draft_rubric is not None:
            return self.draft_rubric
        approved = [r for r in self.rubrics if r.status == "Approved"]
        if approved:
            return approved[-1]
        return self.rubrics[-1] if self.rubrics else None


class JobAssignment(Base):
    """Assignment linking a HiringManager to a Job."""

    __tablename__ = "job_assignments"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    job_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("jobs.id", ondelete="CASCADE"), nullable=False
    )
    hiring_manager_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("staff_users.id", ondelete="CASCADE"), nullable=False
    )
    assigned_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )


class JobAssignmentChange(Base):
    """Snapshot of a Recruiter's change to a job's Hiring Managers."""

    __tablename__ = "job_assignment_changes"
    __table_args__ = (Index("ix_job_assignment_changes_job_id_id", "job_id", "id"),)

    id: Mapped[int] = mapped_column(BigInteger, primary_key=True)
    job_id: Mapped[str] = mapped_column(String(64), ForeignKey("jobs.id", ondelete="CASCADE"))
    changed_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    changed_by_id: Mapped[str] = mapped_column(String(64))
    changed_by_name: Mapped[str] = mapped_column(String(255))
    previous_managers: Mapped[list[dict[str, str]]] = mapped_column(JSONB)
    assigned_managers: Mapped[list[dict[str, str]]] = mapped_column(JSONB)


class Rubric(Base):
    """Versioned evaluation rubric belonging to a job."""

    __tablename__ = "rubrics"
    __table_args__ = (
        UniqueConstraint(
            "job_id", "version_number", name="uq_rubrics_job_id_version_number"
        ),
        Index(
            "uq_rubrics_job_id_draft",
            "job_id",
            unique=True,
            postgresql_where=text("status = 'Draft'"),
        ),
        CheckConstraint("version_number >= 1", name="ck_rubrics_version_number_positive"),
        CheckConstraint("revision >= 1", name="ck_rubrics_revision_positive"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    job_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("jobs.id", ondelete="CASCADE"), index=True, nullable=False
    )
    version_number: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    revision: Mapped[int] = mapped_column(
        Integer, nullable=False, default=1, server_default="1"
    )
    status: Mapped[str] = mapped_column(String(32), nullable=False, default="Draft")
    approved_by_id: Mapped[str | None] = mapped_column(
        String(64), ForeignKey("staff_users.id", ondelete="SET NULL"), nullable=True
    )
    approved_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False, server_default=func.now()
    )

    job: Mapped["Job"] = relationship(back_populates="rubrics", foreign_keys=[job_id])
    criteria: Mapped[list["RubricCriterion"]] = relationship(
        back_populates="rubric",
        order_by="RubricCriterion.display_order",
        cascade="all, delete-orphan",
    )


class RubricCriterion(Base):
    """Individual weighted criterion inside a rubric."""

    __tablename__ = "rubric_criteria"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    rubric_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("rubrics.id", ondelete="CASCADE"), nullable=False
    )
    name: Mapped[str] = mapped_column(String(255), nullable=False)
    criterion_type: Mapped[str] = mapped_column(String(32), nullable=False)
    weight: Mapped[Decimal] = mapped_column(Numeric(5, 2), nullable=False)
    min_months: Mapped[int | None] = mapped_column(Integer, nullable=True)
    aliases: Mapped[list[str]] = mapped_column(JSONB, default=list, server_default="[]")
    display_order: Mapped[int] = mapped_column(Integer, nullable=False, default=1)

    rubric: Mapped["Rubric"] = relationship(back_populates="criteria")


class ScreeningQuestion(Base):
    """Public screening question shown to candidates for a job."""

    __tablename__ = "screening_questions"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    job_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("jobs.id", ondelete="CASCADE"), nullable=False
    )
    prompt: Mapped[str] = mapped_column(Text, nullable=False)
    is_required: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True)
    display_order: Mapped[int] = mapped_column(Integer, nullable=False, default=1)

    job: Mapped["Job"] = relationship(back_populates="screening_questions")
