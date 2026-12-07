"""Record Hiring Manager assignment changes."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0005_job_assignment_history"
down_revision = "0004_tracking_tokens"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "job_assignment_changes",
        sa.Column("id", sa.BigInteger(), primary_key=True),
        sa.Column("job_id", sa.String(64), sa.ForeignKey("jobs.id", ondelete="CASCADE"), nullable=False),
        sa.Column("changed_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("changed_by_id", sa.String(64), nullable=False),
        sa.Column("changed_by_name", sa.String(255), nullable=False),
        sa.Column("previous_managers", JSONB(), nullable=False),
        sa.Column("assigned_managers", JSONB(), nullable=False),
    )
    op.create_index(
        "ix_job_assignment_changes_job_id_id", "job_assignment_changes", ["job_id", "id"]
    )


def downgrade() -> None:
    op.drop_table("job_assignment_changes")
