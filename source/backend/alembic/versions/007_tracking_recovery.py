"""Add application tracking recovery challenges.

Revision ID: 0007_tracking_recovery
Revises: 0006_match_results
"""

import sqlalchemy as sa
from alembic import op


revision = "0007_tracking_recovery"
down_revision = "0006_match_results"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "application_tracking_recovery_challenges",
        sa.Column("token_hash", sa.String(length=64), nullable=False),
        sa.Column("application_id", sa.String(length=64), nullable=False),
        sa.Column("issued_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("used_at", sa.DateTime(timezone=True), nullable=True),
        sa.ForeignKeyConstraint(
            ["application_id"], ["applications.id"], ondelete="CASCADE"
        ),
        sa.PrimaryKeyConstraint("token_hash"),
    )


def downgrade() -> None:
    op.drop_table("application_tracking_recovery_challenges")