"""Allow supplemental candidate tracking links without replacing existing links."""

import sqlalchemy as sa
from alembic import op

revision = "0013_tracking_link_recovery"
down_revision = "0012_matching_review"
branch_labels = None
depends_on = None

TABLE = "application_tracking_tokens"
ACTIVE_INDEX = "uq_application_tracking_token_active"
RECOVERY_INDEX = "ix_tracking_recovery_application_issued"


def upgrade() -> None:
    op.add_column(TABLE, sa.Column(
        "is_recovery", sa.Boolean(), nullable=False, server_default=sa.false(),
    ))
    op.drop_index(ACTIVE_INDEX, table_name=TABLE)
    op.create_index(
        ACTIVE_INDEX, TABLE, ["application_id"], unique=True,
        postgresql_where=sa.text("revoked_at IS NULL AND NOT is_recovery"),
    )
    op.create_index(
        RECOVERY_INDEX, TABLE, ["application_id", "issued_at"],
        postgresql_where=sa.text("is_recovery"),
    )
    op.create_index("ix_applications_email_normalized", "applications", ["email_normalized"])


def downgrade() -> None:
    op.drop_index("ix_applications_email_normalized", table_name="applications")
    op.drop_index(RECOVERY_INDEX, table_name=TABLE)
    op.drop_index(ACTIVE_INDEX, table_name=TABLE)
    op.execute(sa.text("DELETE FROM application_tracking_tokens WHERE is_recovery"))
    op.drop_column(TABLE, "is_recovery")
    op.create_index(
        ACTIVE_INDEX, TABLE, ["application_id"], unique=True,
        postgresql_where=sa.text("revoked_at IS NULL"),
    )
