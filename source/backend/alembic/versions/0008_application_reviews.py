"""Store Recruiter notes and human scorecards."""
import sqlalchemy as sa
from alembic import op

revision = "0008_application_reviews"
down_revision = ("0007_status_changes", "0007_tracking_recovery")
branch_labels = None
depends_on = None


def _review_columns() -> tuple[sa.Column, ...]:
    return (
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column("application_id", sa.String(64), sa.ForeignKey("applications.id"), nullable=False),
        sa.Column("author_id", sa.String(64), sa.ForeignKey("staff_users.id"), nullable=False),
        sa.Column("created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False),
    )


def upgrade() -> None:
    op.create_table("application_notes", *_review_columns(), sa.Column("body", sa.Text, nullable=False))
    op.create_index("ix_application_notes_application_id", "application_notes", ["application_id"])
    op.create_table(
        "scorecards",
        *_review_columns(),
        sa.Column("communication", sa.Integer, nullable=False),
        sa.Column("craft", sa.Integer, nullable=False),
        sa.Column("collaboration", sa.Integer, nullable=False),
        sa.Column("ownership", sa.Integer, nullable=False),
        sa.Column("comments", sa.Text),
        sa.Column("recommendation", sa.String(32)),
        sa.Column("idempotency_key", sa.String(128)),
        sa.CheckConstraint(
            "communication BETWEEN 1 AND 5 AND craft BETWEEN 1 AND 5 "
            "AND collaboration BETWEEN 1 AND 5 AND ownership BETWEEN 1 AND 5",
            name="ck_scorecards_ratings",
        ),
        sa.CheckConstraint(
            "recommendation IN ('Recommend Hire', 'Do Not Hire', 'Need Discussion')",
            name="ck_scorecards_recommendation",
        ),
        sa.UniqueConstraint("application_id", "author_id", "idempotency_key", name="uq_scorecards_request"),
    )


def downgrade() -> None:
    op.drop_table("scorecards")
    op.drop_table("application_notes")
