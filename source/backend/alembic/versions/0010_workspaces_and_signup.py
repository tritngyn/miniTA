"""Add workspaces, workspace isolation columns, and workspace invitations.

Revision ID: 0010_workspaces_and_signup
Revises: 0009_rubric_criterion_aliases
"""

from alembic import op
import sqlalchemy as sa


revision = "0010_workspaces_and_signup"
down_revision = "0009_rubric_criterion_aliases"
branch_labels = None
depends_on = None

DEFAULT_WORKSPACE_ID = "ws_default_01"


def upgrade() -> None:
    op.create_table(
        "workspaces",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column("name", sa.String(length=160), nullable=False),
        sa.Column("slug", sa.String(length=160), nullable=False, unique=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
    )

    op.execute(
        f"""
        INSERT INTO workspaces (id, name, slug)
        VALUES ('{DEFAULT_WORKSPACE_ID}', 'miniTA Workspace', 'minita-default')
        ON CONFLICT (id) DO NOTHING
        """
    )

    op.add_column(
        "staff_users",
        sa.Column("workspace_id", sa.String(length=64), nullable=True),
    )
    op.execute(
        f"UPDATE staff_users SET workspace_id = '{DEFAULT_WORKSPACE_ID}' WHERE workspace_id IS NULL"
    )
    op.alter_column(
        "staff_users",
        "workspace_id",
        nullable=False,
        server_default=sa.text(f"'{DEFAULT_WORKSPACE_ID}'"),
    )
    op.create_foreign_key(
        "fk_staff_users_workspace_id",
        "staff_users",
        "workspaces",
        ["workspace_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.create_index("ix_staff_users_workspace_id", "staff_users", ["workspace_id"])

    op.add_column(
        "jobs",
        sa.Column("workspace_id", sa.String(length=64), nullable=True),
    )
    op.execute(
        f"""
        UPDATE jobs AS j
        SET workspace_id = COALESCE(
            (SELECT u.workspace_id FROM staff_users AS u WHERE u.id = j.created_by_id),
            '{DEFAULT_WORKSPACE_ID}'
        )
        WHERE j.workspace_id IS NULL
        """
    )
    op.alter_column(
        "jobs",
        "workspace_id",
        nullable=False,
        server_default=sa.text(f"'{DEFAULT_WORKSPACE_ID}'"),
    )
    op.create_foreign_key(
        "fk_jobs_workspace_id",
        "jobs",
        "workspaces",
        ["workspace_id"],
        ["id"],
        ondelete="RESTRICT",
    )
    op.create_index("ix_jobs_workspace_id", "jobs", ["workspace_id"])

    op.create_table(
        "workspace_invitations",
        sa.Column("id", sa.String(length=64), primary_key=True),
        sa.Column(
            "workspace_id",
            sa.String(length=64),
            sa.ForeignKey("workspaces.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("email", sa.String(length=255), nullable=False),
        sa.Column("email_normalized", sa.String(length=255), nullable=False),
        sa.Column("role", sa.String(length=32), nullable=False),
        sa.Column("token_hash", sa.String(length=128), nullable=False, unique=True),
        sa.Column(
            "invited_by_id",
            sa.String(length=64),
            sa.ForeignKey("staff_users.id", ondelete="SET NULL"),
            nullable=True,
        ),
        sa.Column("expires_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("accepted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("revoked_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column(
            "created_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.func.now(),
        ),
        sa.CheckConstraint(
            "role IN ('Recruiter', 'HiringManager')",
            name="ck_workspace_invitations_role",
        ),
    )
    op.create_index(
        "ix_workspace_invitations_workspace_id",
        "workspace_invitations",
        ["workspace_id"],
    )
    op.create_index(
        "ix_workspace_invitations_email_normalized",
        "workspace_invitations",
        ["email_normalized"],
    )


def downgrade() -> None:
    op.drop_index(
        "ix_workspace_invitations_email_normalized",
        table_name="workspace_invitations",
    )
    op.drop_index(
        "ix_workspace_invitations_workspace_id",
        table_name="workspace_invitations",
    )
    op.drop_table("workspace_invitations")

    op.drop_index("ix_jobs_workspace_id", table_name="jobs")
    op.drop_constraint("fk_jobs_workspace_id", "jobs", type_="foreignkey")
    op.drop_column("jobs", "workspace_id")

    op.drop_index("ix_staff_users_workspace_id", table_name="staff_users")
    op.drop_constraint("fk_staff_users_workspace_id", "staff_users", type_="foreignkey")
    op.drop_column("staff_users", "workspace_id")

    op.drop_table("workspaces")
