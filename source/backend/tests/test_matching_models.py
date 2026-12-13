from datetime import datetime, timezone
from decimal import Decimal
from uuid import uuid4

import pytest
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError

from app.applications.models import Application, CriterionMatch, MatchResult
from app.db import SessionLocal


def _application() -> Application:
    identifier = uuid4().hex
    email = f"{identifier}@minita.local"
    return Application(
        id=identifier,
        reference_code=identifier,
        job_id="job_published_01",
        rubric_id="rubric_published_01",
        full_name="Matching test candidate",
        email=email,
        email_normalized=email,
        phone="0000000000",
        answers=[],
        consented_at=datetime.now(timezone.utc),
        cv_key=identifier,
        cv_filename="cv.pdf",
        cv_size=123,
    )


def test_matching_sort_distinguishes_zero_failed_and_pending() -> None:
    with SessionLocal() as db:
        scored, zero, failed, pending = [_application() for _ in range(4)]
        db.add_all([scored, zero, failed, pending])
        db.flush()

        result = MatchResult(
            id=scored.id, application_id=scored.id, rubric_id=scored.rubric_id,
            result_state="Completed", score_percent=Decimal("40.00"),
            criterion_matches=[
                CriterionMatch(
                    id="missing", rubric_criterion_id="crit_02", display_order=2,
                    criterion_label="PostgreSQL & SQL Modeling",
                    criterion_type_snapshot="required_skill", weight_percent_snapshot=Decimal("35"),
                    outcome="Missing", evidence_not_found=True,
                ),
                CriterionMatch(
                    id="matched", rubric_criterion_id="crit_01", display_order=1,
                    criterion_label="Python & FastAPI",
                    criterion_type_snapshot="required_skill", weight_percent_snapshot=Decimal("40"),
                    outcome="Matched", evidence_excerpt="Built an API using FastAPI",
                ),
            ],
        )
        db.add_all([
            result,
            MatchResult(
                id=zero.id, application_id=zero.id, rubric_id=zero.rubric_id,
                result_state="Completed", score_percent=Decimal("0"),
            ),
            MatchResult(
                id=failed.id, application_id=failed.id, rubric_id=failed.rubric_id,
                result_state="Failed", error_code="EXTRACTION_FAILED",
            ),
        ])
        db.flush()
        db.expire_all()

        rows = db.execute(
            select(Application.id, MatchResult.result_state, MatchResult.score_percent)
            .outerjoin(MatchResult, MatchResult.application_id == Application.id)
            .where(Application.id.in_([scored.id, zero.id, failed.id, pending.id]))
            .order_by(MatchResult.score_percent.desc().nulls_last(), Application.id)
        ).all()
        assert rows[:2] == [
            (scored.id, "Completed", Decimal("40")),
            (zero.id, "Completed", Decimal("0")),
        ]
        assert set(rows[2:]) == {(failed.id, "Failed", None), (pending.id, None, None)}
        assert [(item.rubric_criterion_id, item.evidence_not_found) for item in result.criterion_matches] == [
            ("crit_01", False), ("crit_02", True),
        ]


@pytest.mark.parametrize(
    ("state", "score"),
    [("Completed", None), ("Completed", Decimal("100.01")), ("Failed", Decimal("0")), ("Pending", None)],
)
def test_matching_rejects_invalid_state_and_score(state: str, score: Decimal | None) -> None:
    with SessionLocal() as db:
        application = _application()
        db.add(application)
        db.flush()
        db.add(MatchResult(
            id=application.id, application_id=application.id, rubric_id=application.rubric_id,
            result_state=state, score_percent=score,
        ))
        with pytest.raises(IntegrityError, match="ck_match_results_state_score"):
            db.flush()
