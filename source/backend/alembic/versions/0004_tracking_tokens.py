"""Store digests of candidate tracking tokens."""

import sqlalchemy as sa
from alembic import op

revision = "0004_tracking_tokens"
down_revision = "0003_applications"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "application_tracking_tokens",
        sa.Column("token_hash", sa.String(64), primary_key=True),
        sa.Column(
            "application_id", sa.String(64),
            sa.ForeignKey("applications.id", ondelete="CASCADE"), nullable=False,
        ),
        sa.Column("issued_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("revoked_at", sa.DateTime(timezone=True)),
    )
    op.create_index(
        "uq_application_tracking_token_active",
        "application_tracking_tokens",
        ["application_id"],
        unique=True,
        postgresql_where=sa.text("revoked_at IS NULL"),
    )


def downgrade() -> None:
    op.drop_table("application_tracking_tokens")
