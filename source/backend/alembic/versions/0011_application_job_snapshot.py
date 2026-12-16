"""Store public job snapshot on applications for candidate application profiles.

Revision ID: 0011_application_job_snapshot
Revises: 0010_job_scoring_requirements
"""

from alembic import op
import sqlalchemy as sa
from sqlalchemy.dialects.postgresql import JSONB


revision = "0011_application_job_snapshot"
down_revision = "0010_job_scoring_requirements"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("applications", sa.Column("job_snapshot", JSONB(), nullable=True))


def downgrade() -> None:
    op.drop_column("applications", "job_snapshot")
