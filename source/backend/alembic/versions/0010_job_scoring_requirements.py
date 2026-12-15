"""Add structured scoring requirement fields to jobs for noise-free AI rubric generation.

Revision ID: 0010_job_scoring_requirements
Revises: 0010_rubric_versioning
"""

from alembic import op
import sqlalchemy as sa


revision = "0010_job_scoring_requirements"
down_revision = "0010_rubric_versioning"
branch_labels = None
depends_on = None


def upgrade() -> None:
    # Flush deferred checks from the rubric backfill before changing the jobs table.
    op.execute("SET CONSTRAINTS fk_jobs_active_rubric_id, fk_jobs_draft_rubric_id IMMEDIATE")
    op.add_column("jobs", sa.Column("required_qualifications", sa.Text(), nullable=True))
    op.add_column("jobs", sa.Column("preferred_qualifications", sa.Text(), nullable=True))
    op.add_column("jobs", sa.Column("responsibilities", sa.Text(), nullable=True))


def downgrade() -> None:
    op.drop_column("jobs", "responsibilities")
    op.drop_column("jobs", "preferred_qualifications")
    op.drop_column("jobs", "required_qualifications")
