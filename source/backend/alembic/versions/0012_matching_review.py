"""Keep the latest semantic evidence and the recruiter decision trail per application."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0012_matching_review"
down_revision = "0011_application_job_snapshot"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("application_work_items", sa.Column("matching_cache", JSONB()))
    op.add_column("application_work_items", sa.Column("matching_reviews", JSONB()))


def downgrade() -> None:
    op.drop_column("application_work_items", "matching_reviews")
    op.drop_column("application_work_items", "matching_cache")
