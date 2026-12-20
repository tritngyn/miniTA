from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    Boolean, CheckConstraint, DateTime, ForeignKey, Index, Numeric, String,
    Text, UniqueConstraint, false, func, text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column, relationship

from app.db import Base


ACTIVE_INDEX = "uq_applications_active_job_email"
ACTIVE_APPLICATION = "status IN ('Applied', 'Under Review', 'Shortlisted')"


class Application(Base):
    __tablename__ = "applications"
    __table_args__ = (
        CheckConstraint(
            "status IN ('Applied', 'Under Review', 'Shortlisted', 'Hired', 'Rejected')",
            name="ck_applications_status",
        ),
        CheckConstraint("cv_size BETWEEN 1 AND 5000000", name="ck_applications_cv_size"),
        Index(
            ACTIVE_INDEX, "job_id", "email_normalized",
            unique=True, postgresql_where=text(ACTIVE_APPLICATION),
        ),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    reference_code: Mapped[str] = mapped_column(String(64), unique=True)
    job_id: Mapped[str] = mapped_column(String(64), ForeignKey("jobs.id"), index=True)
    rubric_id: Mapped[str] = mapped_column(String(64), ForeignKey("rubrics.id"))
    full_name: Mapped[str] = mapped_column(String(255))
    email: Mapped[str] = mapped_column(String(255))
    email_normalized: Mapped[str] = mapped_column(String(255), index=True)
    phone: Mapped[str] = mapped_column(String(64))
    answers: Mapped[list[dict[str, str]]] = mapped_column(JSONB)
    job_snapshot: Mapped[dict[str, str] | None] = mapped_column(JSONB, nullable=True)
    consented_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    status: Mapped[str] = mapped_column(String(32), server_default="Applied")
    cv_key: Mapped[str] = mapped_column(String(64), unique=True)
    cv_filename: Mapped[str] = mapped_column(String(255))
    cv_size: Mapped[int]
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class ApplicationWorkItem(Base):
    __tablename__ = "application_work_items"
    __table_args__ = (
        CheckConstraint("kind IN ('Email', 'Matching')", name="ck_application_work_kind"),
    )

    application_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("applications.id", ondelete="CASCADE"), primary_key=True
    )
    kind: Mapped[str] = mapped_column(String(32), primary_key=True)
    matching_cache: Mapped[dict | None] = mapped_column(JSONB)
    matching_reviews: Mapped[list[dict] | None] = mapped_column(JSONB)
    status: Mapped[str] = mapped_column(String(32), server_default="Queued")
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class MatchResult(Base):
    """The latest completed or failed matching result for an application."""

    __tablename__ = "match_results"
    __table_args__ = (
        UniqueConstraint("application_id", name="uq_match_results_application_id"),
        CheckConstraint(
            "(result_state = 'Completed' AND score_percent IS NOT NULL "
            "AND score_percent BETWEEN 0 AND 100) "
            "OR (result_state = 'Failed' AND score_percent IS NULL)",
            name="ck_match_results_state_score",
        ),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    application_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("applications.id", ondelete="CASCADE")
    )
    rubric_id: Mapped[str] = mapped_column(String(64), ForeignKey("rubrics.id"))
    result_state: Mapped[str] = mapped_column(String(16))
    score_percent: Mapped[Decimal | None] = mapped_column(Numeric(5, 2))
    error_code: Mapped[str | None] = mapped_column(String(64))
    calculated_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )

    criterion_matches: Mapped[list["CriterionMatch"]] = relationship(
        order_by=lambda: (CriterionMatch.display_order, CriterionMatch.rubric_criterion_id),
        cascade="all, delete-orphan",
        passive_deletes=True,
    )


class CriterionMatch(Base):
    """The outcome and evidence for one criterion, as evaluated at matching time."""

    __tablename__ = "criterion_matches"
    __table_args__ = (
        UniqueConstraint(
            "match_result_id", "rubric_criterion_id", name="uq_criterion_matches_result_criterion"
        ),
        CheckConstraint(
            "criterion_type_snapshot IN ('required_skill', 'preferred_skill', 'experience')",
            name="ck_criterion_matches_type",
        ),
        CheckConstraint(
            "weight_percent_snapshot > 0 AND weight_percent_snapshot <= 100",
            name="ck_criterion_matches_weight",
        ),
        CheckConstraint("outcome IN ('Matched', 'Missing')", name="ck_criterion_matches_outcome"),
        CheckConstraint(
            "(evidence_excerpt IS NULL) = evidence_not_found",
            name="ck_criterion_matches_evidence",
        ),
        CheckConstraint("display_order > 0", name="ck_criterion_matches_display_order"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    match_result_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("match_results.id", ondelete="CASCADE")
    )
    rubric_criterion_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("rubric_criteria.id")
    )
    criterion_label: Mapped[str] = mapped_column(String(255))
    criterion_type_snapshot: Mapped[str] = mapped_column(String(32))
    weight_percent_snapshot: Mapped[Decimal] = mapped_column(Numeric(5, 2))
    outcome: Mapped[str] = mapped_column(String(16))
    evidence_excerpt: Mapped[str | None] = mapped_column(Text)
    evidence_not_found: Mapped[bool] = mapped_column(Boolean, server_default=false())
    display_order: Mapped[int]


class StatusChange(Base):
    """An official application status transition performed by a Recruiter."""

    __tablename__ = "status_changes"
    __table_args__ = (
        CheckConstraint(
            "from_status IN ('Applied', 'Under Review', 'Shortlisted', 'Hired', 'Rejected')",
            name="ck_status_changes_from_status",
        ),
        CheckConstraint(
            "to_status IN ('Applied', 'Under Review', 'Shortlisted', 'Hired', 'Rejected')",
            name="ck_status_changes_to_status",
        ),
        CheckConstraint(
            "from_status <> to_status",
            name="ck_status_changes_distinct_status",
        ),
        Index(
            "ix_status_changes_application_id_changed_at",
            "application_id",
            text("changed_at DESC"),
        ),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    application_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("applications.id")
    )
    changed_by: Mapped[str] = mapped_column(
        String(64), ForeignKey("staff_users.id")
    )
    from_status: Mapped[str] = mapped_column(String(32))
    to_status: Mapped[str] = mapped_column(String(32))
    changed_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), server_default=func.now()
    )


class ApplicationNote(Base):
    __tablename__ = "application_notes"

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    application_id: Mapped[str] = mapped_column(ForeignKey("applications.id"), index=True)
    author_id: Mapped[str] = mapped_column(ForeignKey("staff_users.id"))
    body: Mapped[str] = mapped_column(Text)
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())


class Scorecard(Base):
    __tablename__ = "scorecards"
    __table_args__ = (
        CheckConstraint(
            "communication BETWEEN 1 AND 5 AND craft BETWEEN 1 AND 5 "
            "AND collaboration BETWEEN 1 AND 5 AND ownership BETWEEN 1 AND 5",
            name="ck_scorecards_ratings",
        ),
        CheckConstraint(
            "recommendation IN ('Recommend Hire', 'Do Not Hire', 'Need Discussion')",
            name="ck_scorecards_recommendation",
        ),
        UniqueConstraint("application_id", "author_id", "idempotency_key", name="uq_scorecards_request"),
    )

    id: Mapped[str] = mapped_column(String(64), primary_key=True)
    application_id: Mapped[str] = mapped_column(ForeignKey("applications.id"))
    author_id: Mapped[str] = mapped_column(ForeignKey("staff_users.id"))
    communication: Mapped[int]
    craft: Mapped[int]
    collaboration: Mapped[int]
    ownership: Mapped[int]
    comments: Mapped[str | None] = mapped_column(Text)
    recommendation: Mapped[str | None] = mapped_column(String(32))
    idempotency_key: Mapped[str | None] = mapped_column(String(128))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())

    @property
    def ratings(self) -> dict[str, int]:
        return {
            "communication": self.communication,
            "craft": self.craft,
            "collaboration": self.collaboration,
            "ownership": self.ownership,
        }
