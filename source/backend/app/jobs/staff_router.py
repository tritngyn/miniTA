from datetime import datetime, timezone
from decimal import Decimal
import re
import uuid

from fastapi import APIRouter, Depends, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.auth.dependencies import AuthContext, get_auth_context, require_recruiter
from app.db import get_db
from app.errors import AppError
from app.jobs.models import (
    Job,
    JobAssignment,
    Rubric,
    RubricCriterion,
    ScreeningQuestion,
    StaffUser,
)
from app.jobs.staff_schemas import (
    AssignedManagerOut,
    JobAssignmentsIn,
    JobCreateIn,
    JobDetailOut,
    JobPublishOut,
    JobUpdateIn,
    RubricCriterionOut,
    RubricOut,
    RubricUpdateIn,
    ScreeningQuestionOut,
)

router = APIRouter(prefix="/api/jobs", tags=["jobs"])

EXPECTED_RUBRIC_TOTAL = Decimal("100.00")


def _slugify(value: str) -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "-", value.lower()).strip("-")
    return cleaned or "job"


def _unique_slug(db: Session, base_text: str) -> str:
    candidate = _slugify(base_text)[:140]
    existing = db.scalar(select(Job.id).where(Job.slug == candidate))
    if existing is None:
        return candidate
    return f"{candidate}-{uuid.uuid4().hex[:6]}"


def _load_job_or_404(db: Session, job_id: str) -> Job:
    stmt = (
        select(Job)
        .options(
            selectinload(Job.screening_questions),
            selectinload(Job.rubric).selectinload(Rubric.criteria),
        )
        .where(Job.id == job_id)
    )
    job = db.scalar(stmt)
    if job is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            code="JOB_NOT_FOUND",
            message="Job was not found.",
        )
    return job


def _require_draft_job(job: Job) -> None:
    if job.status != "Draft":
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            code="JOB_NOT_DRAFT",
            message="Only Draft jobs can be modified.",
        )


def _serialize_job(db: Session, job: Job) -> JobDetailOut:
    hm_rows = db.scalars(
        select(StaffUser)
        .join(JobAssignment, JobAssignment.hiring_manager_id == StaffUser.id)
        .where(JobAssignment.job_id == job.id)
        .order_by(StaffUser.full_name)
    ).all()

    rubric_out: RubricOut | None = None
    if job.rubric is not None:
        rubric_out = RubricOut(
            id=job.rubric.id,
            status=job.rubric.status,
            approved_at=job.rubric.approved_at,
            criteria=[
                RubricCriterionOut(
                    id=c.id,
                    name=c.name,
                    criterion_type=c.criterion_type,
                    weight=f"{Decimal(c.weight):.2f}",
                    min_months=c.min_months,
                    display_order=c.display_order,
                )
                for c in job.rubric.criteria
            ],
        )

    return JobDetailOut(
        id=job.id,
        slug=job.slug,
        title=job.title,
        department=job.department,
        location=job.location,
        employment_type=job.employment_type,
        description=job.description,
        status=job.status,
        published_at=job.published_at,
        assigned_managers=[
            AssignedManagerOut(id=hm.id, name=hm.full_name, email=hm.email)
            for hm in hm_rows
        ],
        screening_questions=[
            ScreeningQuestionOut(
                id=q.id,
                prompt=q.prompt,
                is_required=q.is_required,
                display_order=q.display_order,
            )
            for q in job.screening_questions
        ],
        rubric=rubric_out,
    )


@router.get("", response_model=list[JobDetailOut], status_code=status.HTTP_200_OK)
def list_jobs(
    auth: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db),
) -> list[JobDetailOut]:
    """List jobs (Recruiter sees all; HiringManager sees assigned jobs)."""
    stmt = (
        select(Job)
        .options(
            selectinload(Job.screening_questions),
            selectinload(Job.rubric).selectinload(Rubric.criteria),
        )
        .order_by(Job.created_at.desc())
    )
    if auth.user.role == "HiringManager":
        stmt = stmt.join(JobAssignment, JobAssignment.job_id == Job.id).where(
            JobAssignment.hiring_manager_id == auth.user.id
        )
    jobs = db.scalars(stmt).all()
    return [_serialize_job(db, job) for job in jobs]


@router.post("", response_model=JobDetailOut, status_code=status.HTTP_201_CREATED)
def create_job(
    payload: JobCreateIn,
    auth: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> JobDetailOut:
    """Create a new Draft job with an empty Draft rubric and optional screening prompts."""
    job_id = f"job_{uuid.uuid4().hex[:12]}"
    slug = _unique_slug(db, payload.slug or payload.title)

    job = Job(
        id=job_id,
        slug=slug,
        title=payload.title.strip(),
        department=payload.department.strip(),
        location=payload.location.strip(),
        employment_type=payload.employment_type.strip(),
        description=payload.description.strip(),
        status="Draft",
        created_by_id=auth.user.id,
    )
    db.add(job)
    db.flush()

    db.add(
        Rubric(
            id=f"rubric_{uuid.uuid4().hex[:12]}",
            job_id=job.id,
            status="Draft",
        )
    )

    for idx, q in enumerate(payload.screening_questions, start=1):
        db.add(
            ScreeningQuestion(
                id=q.id or f"sq_{uuid.uuid4().hex[:12]}",
                job_id=job.id,
                prompt=q.prompt.strip(),
                is_required=q.is_required,
                display_order=q.display_order or idx,
            )
        )

    db.commit()
    return _serialize_job(db, _load_job_or_404(db, job.id))


@router.get("/{job_id}", response_model=JobDetailOut, status_code=status.HTTP_200_OK)
def get_job_detail(
    job_id: str,
    auth: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db),
) -> JobDetailOut:
    """Return full job detail for Recruiter or an assigned HiringManager."""
    job = _load_job_or_404(db, job_id)
    if auth.user.role == "HiringManager":
        assigned = db.scalar(
            select(JobAssignment.id).where(
                JobAssignment.job_id == job.id,
                JobAssignment.hiring_manager_id == auth.user.id,
            )
        )
        if assigned is None:
            raise AppError(
                status_code=status.HTTP_403_FORBIDDEN,
                code="FORBIDDEN",
                message="You are not assigned to this job.",
            )
    return _serialize_job(db, job)


@router.patch("/{job_id}", response_model=JobDetailOut, status_code=status.HTTP_200_OK)
def update_draft_job(
    job_id: str,
    payload: JobUpdateIn,
    _: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> JobDetailOut:
    """Update fields or screening prompts of a Draft job."""
    job = _load_job_or_404(db, job_id)
    _require_draft_job(job)

    if payload.title is not None:
        job.title = payload.title.strip()
    if payload.department is not None:
        job.department = payload.department.strip()
    if payload.location is not None:
        job.location = payload.location.strip()
    if payload.employment_type is not None:
        job.employment_type = payload.employment_type.strip()
    if payload.description is not None:
        job.description = payload.description.strip()

    if payload.screening_questions is not None:
        job.screening_questions.clear()
        db.flush()
        for idx, q in enumerate(payload.screening_questions, start=1):
            job.screening_questions.append(
                ScreeningQuestion(
                    id=q.id or f"sq_{uuid.uuid4().hex[:12]}",
                    job_id=job.id,
                    prompt=q.prompt.strip(),
                    is_required=q.is_required,
                    display_order=q.display_order or idx,
                )
            )

    job.updated_at = datetime.now(timezone.utc)
    db.commit()
    return _serialize_job(db, _load_job_or_404(db, job.id))


@router.put(
    "/{job_id}/assignments",
    response_model=JobDetailOut,
    status_code=status.HTTP_200_OK,
)
def set_job_assignments(
    job_id: str,
    payload: JobAssignmentsIn,
    _: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> JobDetailOut:
    """Replace Hiring Manager assignments on a Draft job."""
    job = _load_job_or_404(db, job_id)
    _require_draft_job(job)

    unique_ids = list(dict.fromkeys(payload.hiring_manager_ids))
    if unique_ids:
        managers = db.scalars(
            select(StaffUser).where(
                StaffUser.id.in_(unique_ids),
                StaffUser.role == "HiringManager",
                StaffUser.is_active.is_(True),
            )
        ).all()
        if len(managers) != len(unique_ids):
            raise AppError(
                status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
                code="INVALID_HIRING_MANAGER",
                message="One or more hiringManagerIds are invalid.",
                field_errors={
                    "hiringManagerIds": "All IDs must belong to active HiringManager accounts."
                },
            )

    existing = db.scalars(
        select(JobAssignment).where(JobAssignment.job_id == job.id)
    ).all()
    for row in existing:
        db.delete(row)
    db.flush()

    for hm_id in unique_ids:
        db.add(
            JobAssignment(
                id=f"assign_{uuid.uuid4().hex[:12]}",
                job_id=job.id,
                hiring_manager_id=hm_id,
            )
        )

    db.commit()
    return _serialize_job(db, _load_job_or_404(db, job.id))


@router.put("/{job_id}/rubric", response_model=JobDetailOut, status_code=status.HTTP_200_OK)
def update_rubric(
    job_id: str,
    payload: RubricUpdateIn,
    _: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> JobDetailOut:
    """Update rubric criteria on a Draft job; resets Approved rubric back to Draft."""
    job = _load_job_or_404(db, job_id)
    _require_draft_job(job)

    rubric = job.rubric
    if rubric is None:
        rubric = Rubric(
            id=f"rubric_{uuid.uuid4().hex[:12]}",
            job_id=job.id,
            status="Draft",
        )
        db.add(rubric)
        db.flush()

    # PA5 rule: editing an approved rubric on a Draft job resets it to Draft.
    rubric.status = "Draft"
    rubric.approved_by_id = None
    rubric.approved_at = None
    rubric.criteria.clear()
    db.flush()

    for idx, item in enumerate(payload.criteria, start=1):
        rubric.criteria.append(
            RubricCriterion(
                id=item.id or f"crit_{uuid.uuid4().hex[:12]}",
                rubric_id=rubric.id,
                name=item.name.strip(),
                criterion_type=item.criterion_type,
                weight=item.weight.quantize(Decimal("0.01")),
                min_months=item.min_months,
                display_order=item.display_order or idx,
            )
        )

    db.commit()
    return _serialize_job(db, _load_job_or_404(db, job.id))


@router.post(
    "/{job_id}/rubric/approve",
    response_model=JobDetailOut,
    status_code=status.HTTP_200_OK,
)
def approve_rubric(
    job_id: str,
    auth: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> JobDetailOut:
    """Approve a Draft job's rubric when criteria weights sum to exactly 100.00."""
    job = _load_job_or_404(db, job_id)
    _require_draft_job(job)

    rubric = job.rubric
    if rubric is None or not rubric.criteria:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            code="RUBRIC_INCOMPLETE",
            message="Rubric must have at least one criterion before approval.",
            field_errors={"criteria": "At least one criterion is required."},
        )

    total_weight = sum((Decimal(c.weight) for c in rubric.criteria), Decimal("0.00"))
    if any(Decimal(c.weight) <= Decimal("0.00") for c in rubric.criteria):
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            code="RUBRIC_WEIGHT_INVALID",
            message="All criterion weights must be positive.",
            field_errors={"criteria": "Each criterion weight must be greater than 0."},
        )

    if total_weight != EXPECTED_RUBRIC_TOTAL:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            code="RUBRIC_WEIGHT_SUM_INVALID",
            message="Criterion weights must sum to exactly 100.00.",
            field_errors={
                "criteria": f"Total weight is {total_weight:.2f}, expected 100.00."
            },
        )

    rubric.status = "Approved"
    rubric.approved_by_id = auth.user.id
    rubric.approved_at = datetime.now(timezone.utc)
    db.commit()
    return _serialize_job(db, _load_job_or_404(db, job.id))


@router.post(
    "/{job_id}/publish",
    response_model=JobPublishOut,
    status_code=status.HTTP_200_OK,
)
def publish_job(
    job_id: str,
    _: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> JobPublishOut:
    """Publish a Draft job after verifying title, JD, and an Approved 100.00 rubric."""
    job = _load_job_or_404(db, job_id)
    _require_draft_job(job)

    rubric = job.rubric
    total_weight = (
        sum((Decimal(c.weight) for c in rubric.criteria), Decimal("0.00"))
        if rubric is not None
        else Decimal("0.00")
    )

    if (
        not job.title.strip()
        or not job.description.strip()
        or rubric is None
        or rubric.status != "Approved"
        or total_weight != EXPECTED_RUBRIC_TOTAL
    ):
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            code="JOB_NOT_READY_TO_PUBLISH",
            message=(
                "Job requires title, description, and an Approved rubric "
                "with weights summing to 100.00 before publishing."
            ),
        )

    now = datetime.now(timezone.utc)
    job.status = "Published"
    job.published_at = now
    job.updated_at = now
    db.commit()

    return JobPublishOut(
        id=job.id,
        slug=job.slug,
        status=job.status,
        public_url=f"/jobs/{job.slug}",
        published_at=now,
    )
