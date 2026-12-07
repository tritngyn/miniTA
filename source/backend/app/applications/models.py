from datetime import datetime
from decimal import Decimal

from sqlalchemy import (
    CheckConstraint, DateTime, ForeignKey, Index, Numeric, String,
    UniqueConstraint, func, text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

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
    email_normalized: Mapped[str] = mapped_column(String(255))
    phone: Mapped[str] = mapped_column(String(64))
    answers: Mapped[list[dict[str, str]]] = mapped_column(JSONB)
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
