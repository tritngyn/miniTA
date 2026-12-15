from datetime import UTC, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal
from itertools import pairwise
from typing import Annotated

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, ConfigDict
from pydantic.alias_generators import to_camel
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.applications.models import Application, MatchResult, Scorecard, StatusChange
from app.applications.staff_schemas import ApplicationStatus, JobStatus, MatchState
from app.auth.dependencies import AuthContext, get_auth_context, require_recruiter
from app.db import get_db
from app.errors import AppError
from app.jobs.models import Job, JobAssignment

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])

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


class HiringManagerJobSummary(DashboardSchema):
    job_id: str
    job_title: str
    department: str
    location: str
    job_status: JobStatus
    shortlisted_count: int
    pending_scorecard_count: int
    reviewed_by_me_count: int


class HiringManagerQueueItem(DashboardSchema):
    application_id: str
    reference_code: str
    full_name: str
    job_id: str
    job_title: str
    submitted_at: datetime
    match_state: MatchState
    match_score: float | None
    has_my_scorecard: bool
    my_recommendation: str | None


class HiringManagerSummary(DashboardSchema):
    assigned_job_count: int
    shortlisted_count: int
    pending_scorecard_count: int
    reviewed_by_me_count: int


class HiringManagerDashboard(DashboardSchema):
    summary: HiringManagerSummary
    assigned_jobs: list[HiringManagerJobSummary]
    review_queue: list[HiringManagerQueueItem]


def _reached(stage: str):
    return or_(
        Application.status == stage,
        select(StatusChange.id).where(
            StatusChange.application_id == Application.id,
            or_(StatusChange.from_status == stage, StatusChange.to_status == stage),
        ).exists(),
    )


@router.get("", response_model=Dashboard, dependencies=[Depends(require_recruiter)])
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


@router.get("/hiring-manager", response_model=HiringManagerDashboard)
def get_hiring_manager_dashboard(
    db: Annotated[Session, Depends(get_db)],
    auth: Annotated[AuthContext, Depends(get_auth_context)],
    job_id: Annotated[str | None, Query(alias="jobId")] = None,
) -> HiringManagerDashboard:
    """Return Hiring Manager dashboard scoped strictly to assigned jobs and Shortlisted candidates."""
    if auth.user.role != "HiringManager":
        raise AppError(
            status_code=403,
            code="FORBIDDEN",
            message="Hiring Manager role is required for this dashboard.",
        )

    assigned_jobs = list(
        db.scalars(
            select(Job)
            .join(JobAssignment, JobAssignment.job_id == Job.id)
            .where(
                JobAssignment.hiring_manager_id == auth.user.id,
                Job.workspace_id == auth.user.workspace_id,
            )
            .order_by(Job.title, Job.id)
        )
    )
    assigned_by_id = {job.id: job for job in assigned_jobs}

    if job_id is not None:
        if job_id not in assigned_by_id:
            workspace_job = db.scalar(
                select(Job.id).where(Job.id == job_id, Job.workspace_id == auth.user.workspace_id)
            )
            if workspace_job is None:
                raise AppError(404, "JOB_NOT_FOUND", "Job was not found.")
            raise AppError(403, "FORBIDDEN", "You are not assigned to this job.")
        scoped_jobs = [assigned_by_id[job_id]]
    else:
        scoped_jobs = assigned_jobs

    scoped_job_ids = [job.id for job in scoped_jobs]
    if not scoped_job_ids:
        return HiringManagerDashboard(
            summary=HiringManagerSummary(
                assigned_job_count=0,
                shortlisted_count=0,
                pending_scorecard_count=0,
                reviewed_by_me_count=0,
            ),
            assigned_jobs=[],
            review_queue=[],
        )

    app_rows = db.execute(
        select(Application, Job.title, MatchResult)
        .join(Job, Job.id == Application.job_id)
        .outerjoin(MatchResult, MatchResult.application_id == Application.id)
        .where(
            Application.job_id.in_(scoped_job_ids),
            Application.status == "Shortlisted",
        )
        .order_by(
            MatchResult.score_percent.desc().nulls_last(),
            Application.created_at.desc(),
            Application.id.asc(),
        )
    ).all()

    app_ids = [application.id for application, _, _ in app_rows]
    my_scorecards: dict[str, Scorecard] = {}
    if app_ids:
        scorecard_rows = db.scalars(
            select(Scorecard)
            .where(
                Scorecard.application_id.in_(app_ids),
                Scorecard.author_id == auth.user.id,
            )
            .order_by(Scorecard.created_at.desc(), Scorecard.id.desc())
        )
        for scorecard in scorecard_rows:
            my_scorecards.setdefault(scorecard.application_id, scorecard)

    counts_by_job: dict[str, list[int]] = {
        job.id: [0, 0, 0] for job in scoped_jobs
    }  # [shortlisted, pending, reviewed]
    queue: list[HiringManagerQueueItem] = []

    for application, job_title, match_result in app_rows:
        if match_result is None:
            match_state: MatchState = "Pending"
            match_score: float | None = None
        elif match_result.result_state == "Completed":
            match_state = "Completed"
            match_score = float(match_result.score_percent)
        else:
            match_state = "Failed"
            match_score = None

        my_card = my_scorecards.get(application.id)
        reviewed = my_card is not None
        bucket = counts_by_job[application.job_id]
        bucket[0] += 1
        if reviewed:
            bucket[2] += 1
        else:
            bucket[1] += 1

        queue.append(
            HiringManagerQueueItem(
                application_id=application.id,
                reference_code=application.reference_code,
                full_name=application.full_name,
                job_id=application.job_id,
                job_title=job_title,
                submitted_at=application.created_at,
                match_state=match_state,
                match_score=match_score,
                has_my_scorecard=reviewed,
                my_recommendation=my_card.recommendation if my_card else None,
            )
        )

    # Surface candidates awaiting this Hiring Manager's scorecard first.
    queue.sort(
        key=lambda item: (
            item.has_my_scorecard,
            -(item.match_score if item.match_score is not None else -1.0),
            -item.submitted_at.timestamp(),
            item.application_id,
        )
    )

    job_summaries = [
        HiringManagerJobSummary(
            job_id=job.id,
            job_title=job.title,
            department=job.department,
            location=job.location,
            job_status=job.status,
            shortlisted_count=counts_by_job[job.id][0],
            pending_scorecard_count=counts_by_job[job.id][1],
            reviewed_by_me_count=counts_by_job[job.id][2],
        )
        for job in scoped_jobs
    ]

    total_shortlisted = sum(item.shortlisted_count for item in job_summaries)
    total_pending = sum(item.pending_scorecard_count for item in job_summaries)
    total_reviewed = sum(item.reviewed_by_me_count for item in job_summaries)

    return HiringManagerDashboard(
        summary=HiringManagerSummary(
            assigned_job_count=len(job_summaries),
            shortlisted_count=total_shortlisted,
            pending_scorecard_count=total_pending,
            reviewed_by_me_count=total_reviewed,
        ),
        assigned_jobs=job_summaries,
        review_queue=queue,
    )
