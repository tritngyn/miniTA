"""Record official application status changes."""
import sqlalchemy as sa
from alembic import op

revision = "0007_status_changes"
down_revision = "0006_match_results"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "status_changes",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column(
            "application_id",
            sa.String(64),
            sa.ForeignKey("applications.id"),
            nullable=False,
        ),
        sa.Column(
            "changed_by",
            sa.String(64),
            sa.ForeignKey("staff_users.id"),
            nullable=False,
        ),
        sa.Column("from_status", sa.String(32), nullable=False),
        sa.Column("to_status", sa.String(32), nullable=False),
        sa.Column(
            "changed_at",
            sa.DateTime(timezone=True),
            server_default=sa.func.now(),
            nullable=False,
        ),
        sa.CheckConstraint(
            "from_status IN ('Applied', 'Under Review', 'Shortlisted', 'Hired', 'Rejected')",
            name="ck_status_changes_from_status",
        ),
        sa.CheckConstraint(
            "to_status IN ('Applied', 'Under Review', 'Shortlisted', 'Hired', 'Rejected')",
            name="ck_status_changes_to_status",
        ),
        sa.CheckConstraint(
            "from_status <> to_status",
            name="ck_status_changes_distinct_status",
        ),
    )
    op.create_index(
        "ix_status_changes_application_id_changed_at",
        "status_changes",
        ["application_id", sa.text("changed_at DESC")],
    )


def downgrade() -> None:
    op.drop_table("status_changes")
