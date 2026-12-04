"""Add applications and background work."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0003_applications"
down_revision = "0002_staff_sessions"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "applications",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("reference_code", sa.String(64), nullable=False, unique=True),
        sa.Column("job_id", sa.String(64), sa.ForeignKey("jobs.id"), nullable=False),
        sa.Column("rubric_id", sa.String(64), sa.ForeignKey("rubrics.id"), nullable=False),
        sa.Column("full_name", sa.String(255), nullable=False),
        sa.Column("email", sa.String(255), nullable=False),
        sa.Column("email_normalized", sa.String(255), nullable=False),
        sa.Column("phone", sa.String(64), nullable=False),
        sa.Column("answers", JSONB(), nullable=False),
        sa.Column("consented_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("status", sa.String(32), server_default="Applied", nullable=False),
        sa.Column("cv_key", sa.String(64), nullable=False, unique=True),
        sa.Column("cv_filename", sa.String(255), nullable=False),
        sa.Column("cv_size", sa.Integer(), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("status IN ('Applied', 'Under Review', 'Shortlisted', 'Hired', 'Rejected')",
                           name="ck_applications_status"),
        sa.CheckConstraint("cv_size BETWEEN 1 AND 5000000", name="ck_applications_cv_size"),
    )
    op.create_index("ix_applications_job_id", "applications", ["job_id"])
    op.create_index(
        "uq_applications_active_job_email", "applications", ["job_id", "email_normalized"],
        unique=True, postgresql_where=sa.text("status IN ('Applied', 'Under Review', 'Shortlisted')"),
    )
    op.create_table(
        "application_work_items",
        sa.Column("application_id", sa.String(64),
                  sa.ForeignKey("applications.id", ondelete="CASCADE"), primary_key=True),
        sa.Column("kind", sa.String(32), primary_key=True),
        sa.Column("status", sa.String(32), server_default="Queued", nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
        sa.CheckConstraint("kind IN ('Email', 'Matching')", name="ck_application_work_kind"),
    )


def downgrade() -> None:
    op.drop_table("application_work_items")
    op.drop_table("applications")
