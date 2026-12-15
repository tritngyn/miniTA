"""Support multiple rubric versions per job with active and draft pointers.

Revision ID: 0010_rubric_versioning
Revises: 0009_rubric_criterion_aliases
"""

from alembic import op
import sqlalchemy as sa


revision = "0010_rubric_versioning"
down_revision = "0009_rubric_criterion_aliases"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.drop_constraint("rubrics_job_id_key", "rubrics", type_="unique")

    op.add_column(
        "rubrics",
        sa.Column("version_number", sa.Integer(), nullable=False, server_default="1"),
    )
    op.add_column(
        "rubrics",
        sa.Column("revision", sa.Integer(), nullable=False, server_default="1"),
    )
    op.create_check_constraint(
        "ck_rubrics_version_number_positive", "rubrics", "version_number >= 1"
    )
    op.create_check_constraint(
        "ck_rubrics_revision_positive", "rubrics", "revision >= 1"
    )
    op.create_unique_constraint(
        "uq_rubrics_job_id_version_number", "rubrics", ["job_id", "version_number"]
    )
    op.create_index("ix_rubrics_job_id", "rubrics", ["job_id"])
    op.create_index(
        "uq_rubrics_job_id_draft",
        "rubrics",
        ["job_id"],
        unique=True,
        postgresql_where=sa.text("status = 'Draft'"),
    )

    op.add_column(
        "jobs",
        sa.Column("active_rubric_id", sa.String(length=64), nullable=True),
    )
    op.add_column(
        "jobs",
        sa.Column("draft_rubric_id", sa.String(length=64), nullable=True),
    )
    op.create_foreign_key(
        "fk_jobs_active_rubric_id",
        "jobs",
        "rubrics",
        ["active_rubric_id"],
        ["id"],
        ondelete="SET NULL",
        deferrable=True,
        initially="DEFERRED",
    )
    op.create_foreign_key(
        "fk_jobs_draft_rubric_id",
        "jobs",
        "rubrics",
        ["draft_rubric_id"],
        ["id"],
        ondelete="SET NULL",
        deferrable=True,
        initially="DEFERRED",
    )

    op.execute(
        """
        UPDATE jobs AS j
        SET active_rubric_id = r.id
        FROM rubrics AS r
        WHERE r.job_id = j.id AND r.status = 'Approved'
        """
    )
    op.execute(
        """
        UPDATE jobs AS j
        SET draft_rubric_id = r.id
        FROM rubrics AS r
        WHERE r.job_id = j.id AND r.status = 'Draft'
        """
    )


def downgrade() -> None:
    op.drop_constraint("fk_jobs_draft_rubric_id", "jobs", type_="foreignkey")
    op.drop_constraint("fk_jobs_active_rubric_id", "jobs", type_="foreignkey")
    op.drop_column("jobs", "draft_rubric_id")
    op.drop_column("jobs", "active_rubric_id")

    op.drop_index("uq_rubrics_job_id_draft", table_name="rubrics")
    op.drop_index("ix_rubrics_job_id", table_name="rubrics")
    op.drop_constraint("uq_rubrics_job_id_version_number", "rubrics", type_="unique")
    op.drop_constraint("ck_rubrics_revision_positive", "rubrics", type_="check")
    op.drop_constraint("ck_rubrics_version_number_positive", "rubrics", type_="check")
    op.drop_column("rubrics", "revision")
    op.drop_column("rubrics", "version_number")

    op.create_unique_constraint("rubrics_job_id_key", "rubrics", ["job_id"])
