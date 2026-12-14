"""Store the terms that can satisfy each rubric criterion."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0009_rubric_criterion_aliases"
down_revision = "0008_application_reviews"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "rubric_criteria",
        sa.Column("aliases", JSONB(), nullable=False, server_default=sa.text("'[]'::jsonb")),
    )
    # Preserve the behavior of existing rubrics that used the previous built-in aliases.
    op.execute("""
        UPDATE rubric_criteria
        SET aliases = '["Material UI", "Material-UI", "MUI"]'::jsonb
        WHERE lower(trim(regexp_replace(name, '[[:space:]]+', ' ', 'g')))
              IN ('material ui', 'material-ui', 'mui')
    """)
    op.execute("""
        UPDATE rubric_criteria
        SET aliases = '["React", "React Development"]'::jsonb
        WHERE criterion_type = 'experience'
          AND lower(trim(regexp_replace(name, '[[:space:]]+', ' ', 'g')))
              IN ('react development', 'react')
    """)


def downgrade() -> None:
    op.drop_column("rubric_criteria", "aliases")
