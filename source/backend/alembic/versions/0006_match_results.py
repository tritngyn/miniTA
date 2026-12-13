"""Store matching results and criterion evidence."""

import sqlalchemy as sa
from alembic import op

revision = "0006_match_results"
down_revision = "0005_job_assignment_history"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "match_results",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column(
            "application_id", sa.String(64), sa.ForeignKey("applications.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("rubric_id", sa.String(64), sa.ForeignKey("rubrics.id"), nullable=False),
        sa.Column("result_state", sa.String(16), nullable=False),
        sa.Column("score_percent", sa.Numeric(5, 2)),
        sa.Column("error_code", sa.String(64)),
        sa.Column(
            "calculated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.UniqueConstraint("application_id", name="uq_match_results_application_id"),
        sa.CheckConstraint(
            "(result_state = 'Completed' AND score_percent IS NOT NULL "
            "AND score_percent BETWEEN 0 AND 100) "
            "OR (result_state = 'Failed' AND score_percent IS NULL)",
            name="ck_match_results_state_score",
        ),
    )
    op.create_table(
        "criterion_matches",
        sa.Column("id", sa.String(64), primary_key=True),
        sa.Column(
            "match_result_id", sa.String(64), sa.ForeignKey("match_results.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column(
            "rubric_criterion_id", sa.String(64), sa.ForeignKey("rubric_criteria.id"), nullable=False
        ),
        sa.Column("criterion_label", sa.String(255), nullable=False),
        sa.Column("criterion_type_snapshot", sa.String(32), nullable=False),
        sa.Column("weight_percent_snapshot", sa.Numeric(5, 2), nullable=False),
        sa.Column("outcome", sa.String(16), nullable=False),
        sa.Column("evidence_excerpt", sa.Text()),
        sa.Column("evidence_not_found", sa.Boolean(), server_default=sa.false(), nullable=False),
        sa.Column("display_order", sa.Integer(), nullable=False),
        sa.UniqueConstraint(
            "match_result_id", "rubric_criterion_id", name="uq_criterion_matches_result_criterion"
        ),
        sa.CheckConstraint(
            "criterion_type_snapshot IN ('required_skill', 'preferred_skill', 'experience')",
            name="ck_criterion_matches_type",
        ),
        sa.CheckConstraint(
            "weight_percent_snapshot > 0 AND weight_percent_snapshot <= 100",
            name="ck_criterion_matches_weight",
        ),
        sa.CheckConstraint("outcome IN ('Matched', 'Missing')", name="ck_criterion_matches_outcome"),
        sa.CheckConstraint(
            "(evidence_excerpt IS NULL) = evidence_not_found",
            name="ck_criterion_matches_evidence",
        ),
        sa.CheckConstraint("display_order > 0", name="ck_criterion_matches_display_order"),
    )


def downgrade() -> None:
    op.drop_table("criterion_matches")
    op.drop_table("match_results")
