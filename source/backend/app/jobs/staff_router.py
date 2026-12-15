from datetime import datetime, timezone
from decimal import Decimal
import re
import uuid

from fastapi import APIRouter, Body, Depends, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.auth.dependencies import AuthContext, get_auth_context, require_recruiter
from app.config import get_settings
from app.db import get_db
from app.errors import AppError
from app.jobs.ai_rubric import generate_rubric_draft
from app.jobs.jd_sections import JdScoringContext, extract_jd_scoring_context
from app.jobs.models import (
    Job,
    JobAssignment,
    JobAssignmentChange,
    Rubric,
    RubricCriterion,
    ScreeningQuestion,
    StaffUser,
)
from app.jobs.staff_schemas import (
    AiRubricContextOut,
    AiRubricDraftIn,
    AiRubricDraftOut,
    AssignedManagerOut,
    AssignmentActorOut,
    JobAssignmentChangeOut,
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


def _load_job_or_404(db: Session, job_id: str, *, lock: bool = False) -> Job:
    stmt = (
        select(Job)
        .options(
            selectinload(Job.screening_questions),
            selectinload(Job.rubric).selectinload(Rubric.criteria),
        )
        .where(Job.id == job_id)
    )
    if lock:
        stmt = stmt.with_for_update(of=Job).execution_options(populate_existing=True)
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


def _active_hiring_managers():
    return (
        select(StaffUser)
        .where(StaffUser.role == "HiringManager", StaffUser.is_active.is_(True))
        .order_by(StaffUser.full_name, StaffUser.id)
    )


def _manager_out(user: StaffUser) -> AssignedManagerOut:
    return AssignedManagerOut(id=user.id, name=user.full_name, email=user.email)


def _serialize_job(db: Session, job: Job) -> JobDetailOut:
    hm_rows = db.scalars(
        select(StaffUser)
        .join(JobAssignment, JobAssignment.hiring_manager_id == StaffUser.id)
        .where(JobAssignment.job_id == job.id)
        .order_by(StaffUser.full_name, StaffUser.id)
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
                    aliases=c.aliases,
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
        required_qualifications=job.required_qualifications,
        preferred_qualifications=job.preferred_qualifications,
        responsibilities=job.responsibilities,
        status=job.status,
        published_at=job.published_at,
        assigned_managers=[_manager_out(hm) for hm in hm_rows],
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
        required_qualifications=(payload.required_qualifications or "").strip() or None,
        preferred_qualifications=(payload.preferred_qualifications or "").strip() or None,
        responsibilities=(payload.responsibilities or "").strip() or None,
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


@router.get("/hiring-managers", response_model=list[AssignedManagerOut])
def list_hiring_managers(
    _: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> list[AssignedManagerOut]:
    return [_manager_out(manager) for manager in db.scalars(_active_hiring_managers())]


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
    job = _load_job_or_404(db, job_id, lock=True)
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
    if "required_qualifications" in payload.model_fields_set:
        job.required_qualifications = (payload.required_qualifications or "").strip() or None
    if "preferred_qualifications" in payload.model_fields_set:
        job.preferred_qualifications = (payload.preferred_qualifications or "").strip() or None
    if "responsibilities" in payload.model_fields_set:
        job.responsibilities = (payload.responsibilities or "").strip() or None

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
    auth: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> JobDetailOut:
    """Replace Hiring Manager assignments and record the change atomically."""
    # Serialize replacements so each history entry starts from the previous committed set.
    job = _load_job_or_404(db, job_id, lock=True)
    requested_ids = set(payload.hiring_manager_ids)
    managers = db.scalars(
        _active_hiring_managers().where(StaffUser.id.in_(requested_ids))
    ).all() if requested_ids else []
    if len(managers) != len(requested_ids):
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_ENTITY,
            code="INVALID_HIRING_MANAGER",
            message="One or more hiringManagerIds are invalid.",
            field_errors={
                "hiringManagerIds": "All IDs must belong to active HiringManager accounts."
            },
        )

    existing = db.execute(
        select(JobAssignment, StaffUser)
        .join(StaffUser, StaffUser.id == JobAssignment.hiring_manager_id)
        .where(JobAssignment.job_id == job.id)
        .order_by(StaffUser.full_name, StaffUser.id)
    ).all()
    existing_ids = {manager.id for _, manager in existing}
    if existing_ids != requested_ids:
        for assignment, manager in existing:
            if manager.id not in requested_ids:
                db.delete(assignment)
        for manager in managers:
            if manager.id not in existing_ids:
                db.add(JobAssignment(
                    id=f"assign_{uuid.uuid4().hex[:12]}",
                    job_id=job.id,
                    hiring_manager_id=manager.id,
                ))
        db.add(JobAssignmentChange(
            job_id=job.id,
            changed_at=datetime.now(timezone.utc),
            changed_by_id=auth.user.id,
            changed_by_name=auth.user.full_name,
            previous_managers=[_manager_out(manager).model_dump() for _, manager in existing],
            assigned_managers=[_manager_out(manager).model_dump() for manager in managers],
        ))
        db.flush()

    result = _serialize_job(db, job)
    db.commit()
    return result


@router.get("/{job_id}/assignment-history", response_model=list[JobAssignmentChangeOut])
def list_assignment_history(
    job_id: str,
    _: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> list[JobAssignmentChangeOut]:
    if db.get(Job, job_id) is None:
        raise AppError(status_code=404, code="JOB_NOT_FOUND", message="Job was not found.")
    changes = db.scalars(
        select(JobAssignmentChange)
        .where(JobAssignmentChange.job_id == job_id)
        .order_by(JobAssignmentChange.id)
    )
    return [
        JobAssignmentChangeOut(
            id=change.id,
            changed_at=change.changed_at,
            changed_by=AssignmentActorOut(id=change.changed_by_id, name=change.changed_by_name),
            previous_managers=change.previous_managers,
            assigned_managers=change.assigned_managers,
        )
        for change in changes
    ]


def _load_ai_scoring_context(
    job_id: str,
    payload: AiRubricDraftIn | None = Body(default=None),
    _: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> JdScoringContext:
    job = _load_job_or_404(db, job_id)
    _require_draft_job(job)
    description = job.description.strip()
    saved_req = job.required_qualifications
    saved_pref = job.preferred_qualifications
    saved_resp = job.responsibilities
    db.rollback()

    has_override = payload is not None and bool(
        (payload.required_qualifications or "").strip()
        or (payload.preferred_qualifications or "").strip()
    )
    if has_override and payload is not None:
        context = extract_jd_scoring_context(
            description,
            required_qualifications=payload.required_qualifications,
            preferred_qualifications=payload.preferred_qualifications,
            responsibilities=payload.responsibilities,
        )
    else:
        context = extract_jd_scoring_context(
            description,
            required_qualifications=saved_req,
            preferred_qualifications=saved_pref,
            responsibilities=saved_resp,
        )

    prompt_text = context.prompt_text().strip()
    if not prompt_text or len(prompt_text) > 15_000:
        raise AppError(
            status.HTTP_422_UNPROCESSABLE_CONTENT,
            "AI_JOB_DESCRIPTION_INVALID",
            "The scoring requirements must contain 1 to 15,000 characters. Edit them in the job details or scoring preview.",
        )
    return context


@router.get("/{job_id}/rubric/ai-context", response_model=AiRubricContextOut)
def get_ai_rubric_context(
    job_id: str,
    _: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> AiRubricContextOut:
    """Return saved or auto-extracted scoring sections for Recruiter confirmation."""
    job = _load_job_or_404(db, job_id)
    _require_draft_job(job)
    context = extract_jd_scoring_context(
        job.description,
        required_qualifications=job.required_qualifications,
        preferred_qualifications=job.preferred_qualifications,
        responsibilities=job.responsibilities,
    )
    return AiRubricContextOut(
        source_mode=context.source_mode,
        required_qualifications=context.required_qualifications,
        preferred_qualifications=context.preferred_qualifications,
        responsibilities=context.responsibilities,
        excluded_headings=context.excluded_headings,
        warnings=context.warnings,
    )


@router.post("/{job_id}/rubric/ai-draft", response_model=AiRubricDraftOut)
async def preview_ai_rubric(
    context: JdScoringContext = Depends(_load_ai_scoring_context),
) -> AiRubricDraftOut:
    """Generate a grounded preview from structured/confirmed scoring requirements."""
    return await generate_rubric_draft(context, get_settings())


@router.put("/{job_id}/rubric", response_model=JobDetailOut, status_code=status.HTTP_200_OK)
def update_rubric(
    job_id: str,
    payload: RubricUpdateIn,
    _: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> JobDetailOut:
    """Update rubric criteria on a Draft job; resets Approved rubric back to Draft."""
    job = _load_job_or_404(db, job_id, lock=True)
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
    previous_aliases = {(c.id, c.name, c.criterion_type): c.aliases for c in rubric.criteria}
    rubric.criteria.clear()
    db.flush()

    for idx, item in enumerate(payload.criteria, start=1):
        name = item.name.strip()
        aliases = item.aliases if "aliases" in item.model_fields_set else previous_aliases.get(
            (item.id, name, item.criterion_type), []
        )
        rubric.criteria.append(
            RubricCriterion(
                id=item.id or f"crit_{uuid.uuid4().hex[:12]}",
                rubric_id=rubric.id,
                name=name,
                aliases=aliases,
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
    job = _load_job_or_404(db, job_id, lock=True)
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
    job = _load_job_or_404(db, job_id, lock=True)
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


@router.post("/{job_id}/close", response_model=JobDetailOut)
def close_job(
    job_id: str,
    _: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> JobDetailOut:
    """Close a published job while preserving its public link and applications."""
    job = _load_job_or_404(db, job_id, lock=True)
    if job.status == "Closed":
        raise AppError(409, "JOB_ALREADY_CLOSED", "This job is already closed.")
    if job.status != "Published":
        raise AppError(409, "JOB_NOT_CLOSABLE", "Only published jobs can be closed.")

    job.status = "Closed"
    job.closed_at = job.updated_at = datetime.now(timezone.utc)
    result = _serialize_job(db, job)
    db.commit()
    return result
