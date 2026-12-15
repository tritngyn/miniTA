from datetime import UTC, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from itertools import pairwise
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.applications.models import Application, MatchResult, StatusChange
from app.applications.staff_schemas import ApplicationStatus
from app.auth.dependencies import AuthContext, require_recruiter
from app.db import get_db
from app.errors import AppError
from app.jobs.models import Job

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"], dependencies=[Depends(require_recruiter)])

PIPELINE = ("Applied", "Under Review", "Shortlisted", "Hired")
STATUSES = (*PIPELINE, "Rejected")
SCORE_BANDS = ((0, 25), (25, 50), (50, 75), (75, 100))
COHORT_DAYS = 30


class DashboardSchema(BaseModel):
    model_config = ConfigDict(alias_generator=to_camel, populate_by_name=True)


class JobCounts(DashboardSchema):
    job_id: str
    job_title: str
    total: int
    counts: dict[ApplicationStatus, int]


class ScoreBand(DashboardSchema):
    min_score: int
    max_score: int
    max_inclusive: bool
    count: int


class Distribution(DashboardSchema):
    bands: list[ScoreBand]
    pending: int
    failed: int


class StageSummary(DashboardSchema):
    status: ApplicationStatus
    reached: int


class ConversionStep(DashboardSchema):
    from_status: ApplicationStatus
    to_status: ApplicationStatus
    percent: float | None


class Conversion(DashboardSchema):
    cohort_days: int
    stages: list[StageSummary]
    steps: list[ConversionStep]


class Dashboard(DashboardSchema):
    by_job: list[JobCounts]
    score_distribution: Distribution
    conversion: Conversion


def _reached(stage: str):
    return or_(
        Application.status == stage,
        select(StatusChange.id).where(
            StatusChange.application_id == Application.id,
            or_(StatusChange.from_status == stage, StatusChange.to_status == stage),
        ).exists(),
    )


@router.get("", response_model=Dashboard)
def get_dashboard(
    db: Annotated[Session, Depends(get_db)],
    auth: Annotated[AuthContext, Depends(require_recruiter)],
    job_id: Annotated[str | None, Query(alias="jobId")] = None,
) -> Dashboard:
    """Return workspace-scoped job counts, matching bands and 30-day cohort conversion."""
    now = datetime.now(UTC)
    in_cohort = Application.created_at.between(now - timedelta(days=COHORT_DAYS), now)
    count = func.count(Application.id)
    score = MatchResult.score_percent
    statement = (
        select(
            Job.id, Job.title,
            *(count.filter(Application.status == item) for item in STATUSES),
            *(count.filter(
                MatchResult.result_state == "Completed", score >= low,
                score <= high if high == 100 else score < high,
            ) for low, high in SCORE_BANDS),
            count.filter(MatchResult.id.is_(None)),
            count.filter(MatchResult.result_state == "Failed"),
            count.filter(in_cohort),
            *(count.filter(in_cohort, _reached(item)) for item in PIPELINE[1:]),
        )
        .outerjoin(Application, Application.job_id == Job.id)
        .outerjoin(MatchResult, MatchResult.application_id == Application.id)
        .where(Job.workspace_id == auth.user.workspace_id)
        .group_by(Job.id, Job.title)
        .order_by(Job.title, Job.id)
    )
    if job_id is not None:
        statement = statement.where(Job.id == job_id)

    jobs = []
    distribution = [0] * (len(SCORE_BANDS) + 2)
    reached = [0] * len(PIPELINE)
    for current_id, title, *counts in db.execute(statement):
        statuses = counts[:len(STATUSES)]
        jobs.append(JobCounts(
            job_id=current_id, job_title=title, total=sum(statuses),
            counts=dict(zip(STATUSES, statuses, strict=True)),
        ))
        for index, value in enumerate(counts[len(STATUSES):-len(PIPELINE)]):
            distribution[index] += value
        for index, value in enumerate(counts[-len(PIPELINE):]):
            reached[index] += value

    if job_id is not None and not jobs:
        raise AppError(404, "JOB_NOT_FOUND", "Job was not found.")

    stages = [StageSummary(status=stage, reached=total) for stage, total in zip(PIPELINE, reached, strict=True)]
    steps = [
        ConversionStep(
            from_status=previous.status,
            to_status=current.status,
            percent=float((Decimal(100) * current.reached / previous.reached).quantize(
                Decimal("0.1"), rounding=ROUND_HALF_UP
            )) if previous.reached else None,
        )
        for previous, current in pairwise(stages)
    ]
    return Dashboard(
        by_job=jobs,
        score_distribution=Distribution(
            bands=[ScoreBand(min_score=low, max_score=high, max_inclusive=high == 100, count=total)
                   for (low, high), total in zip(SCORE_BANDS, distribution[:-2], strict=True)],
            pending=distribution[-2],
            failed=distribution[-1],
        ),
        conversion=Conversion(cohort_days=COHORT_DAYS, stages=stages, steps=steps),
    )
