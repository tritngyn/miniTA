from datetime import datetime, timezone
from decimal import Decimal
import re
import uuid

from fastapi import APIRouter, Body, Depends, Query, status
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
    RubricDraftApproveIn,
    RubricDraftUpdateIn,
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


def _load_job_or_404(
    db: Session,
    job_id: str,
    *,
    workspace_id: str,
    lock: bool = False,
) -> Job:
    stmt = (
        select(Job)
        .options(
            selectinload(Job.screening_questions),
            selectinload(Job.active_rubric).selectinload(Rubric.criteria),
            selectinload(Job.draft_rubric).selectinload(Rubric.criteria),
            selectinload(Job.rubrics).selectinload(Rubric.criteria),
        )
        .where(Job.id == job_id, Job.workspace_id == workspace_id)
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


def _require_published_job_for_rubric_draft(job: Job) -> None:
    if job.status == "Closed":
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            code="JOB_CLOSED",
            message="Closed jobs cannot edit their rubric.",
        )
    if job.status != "Published":
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            code="JOB_NOT_PUBLISHED",
            message="Rubric drafts are only available for Published jobs.",
        )


def _serialize_rubric(rubric: Rubric) -> RubricOut:
    return RubricOut(
        id=rubric.id,
        version_number=rubric.version_number,
        revision=rubric.revision,
        status=rubric.status,
        approved_at=rubric.approved_at,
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
            for c in rubric.criteria
        ],
    )


def _validate_rubric_for_approval(rubric: Rubric | None) -> None:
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


def _active_hiring_managers(workspace_id: str):
    return (
        select(StaffUser)
        .where(
            StaffUser.workspace_id == workspace_id,
            StaffUser.role == "HiringManager",
            StaffUser.is_active.is_(True),
        )
        .order_by(StaffUser.full_name, StaffUser.id)
    )


def _manager_out(user: StaffUser) -> AssignedManagerOut:
    return AssignedManagerOut(id=user.id, name=user.full_name, email=user.email)


def _serialize_job(
    db: Session, job: Job, *, include_rubric_history: bool = True
) -> JobDetailOut:
    hm_rows = db.scalars(
        select(StaffUser)
        .join(JobAssignment, JobAssignment.hiring_manager_id == StaffUser.id)
        .where(JobAssignment.job_id == job.id)
        .order_by(StaffUser.full_name, StaffUser.id)
    ).all()

    primary_rubric = (
        job.active_rubric or job.rubric
        if job.status in ("Published", "Closed")
        else job.active_rubric or job.draft_rubric or job.rubric
    )
    draft_rubric = job.draft_rubric if job.status == "Published" else None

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
        rubric=_serialize_rubric(primary_rubric) if primary_rubric is not None else None,
        draft_rubric=_serialize_rubric(draft_rubric) if draft_rubric is not None else None,
        rubric_history=[
            _serialize_rubric(rubric)
            for rubric in reversed(job.rubrics)
            if rubric.status == "Approved" and rubric is not primary_rubric
        ] if include_rubric_history else [],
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
            selectinload(Job.active_rubric).selectinload(Rubric.criteria),
            selectinload(Job.draft_rubric).selectinload(Rubric.criteria),
            selectinload(Job.rubrics).selectinload(Rubric.criteria),
        )
        .where(Job.workspace_id == auth.user.workspace_id)
        .order_by(Job.created_at.desc())
    )
    if auth.user.role == "HiringManager":
        stmt = stmt.join(JobAssignment, JobAssignment.job_id == Job.id).where(
            JobAssignment.hiring_manager_id == auth.user.id
        )
    jobs = db.scalars(stmt).all()
    return [_serialize_job(db, job, include_rubric_history=False) for job in jobs]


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
        workspace_id=auth.user.workspace_id,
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

    initial_rubric = Rubric(
        id=f"rubric_{uuid.uuid4().hex[:12]}",
        job_id=job.id,
        version_number=1,
        revision=1,
        status="Draft",
    )
    db.add(initial_rubric)
    db.flush()
    job.draft_rubric_id = initial_rubric.id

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
    return _serialize_job(db, _load_job_or_404(db, job.id, workspace_id=auth.user.workspace_id))


@router.get("/hiring-managers", response_model=list[AssignedManagerOut])
def list_hiring_managers(
    auth: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> list[AssignedManagerOut]:
    return [
        _manager_out(manager)
        for manager in db.scalars(_active_hiring_managers(auth.user.workspace_id))
    ]


@router.get("/{job_id}", response_model=JobDetailOut, status_code=status.HTTP_200_OK)
def get_job_detail(
    job_id: str,
    auth: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db),
) -> JobDetailOut:
    """Return full job detail for Recruiter or an assigned HiringManager in the same workspace."""
    job = _load_job_or_404(db, job_id, workspace_id=auth.user.workspace_id)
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
    auth: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> JobDetailOut:
    """Update fields or screening prompts of a Draft job."""
    job = _load_job_or_404(db, job_id, workspace_id=auth.user.workspace_id, lock=True)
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
    return _serialize_job(db, _load_job_or_404(db, job.id, workspace_id=auth.user.workspace_id))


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
    job = _load_job_or_404(db, job_id, workspace_id=auth.user.workspace_id, lock=True)
    requested_ids = set(payload.hiring_manager_ids)
    managers = db.scalars(
        _active_hiring_managers(auth.user.workspace_id).where(StaffUser.id.in_(requested_ids))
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
    auth: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> list[JobAssignmentChangeOut]:
    job = db.scalar(
        select(Job.id).where(Job.id == job_id, Job.workspace_id == auth.user.workspace_id)
    )
    if job is None:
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


def _require_ai_rubric_editable(job: Job) -> None:
    if job.status == "Published" and job.draft_rubric is not None:
        return
    _require_draft_job(job)


def _load_ai_scoring_context(
    job_id: str,
    payload: AiRubricDraftIn | None = Body(default=None),
    auth: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> JdScoringContext:
    job = _load_job_or_404(db, job_id, workspace_id=auth.user.workspace_id)
    _require_ai_rubric_editable(job)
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
    auth: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> AiRubricContextOut:
    """Return saved or auto-extracted scoring sections for Recruiter confirmation."""
    job = _load_job_or_404(db, job_id, workspace_id=auth.user.workspace_id)
    _require_ai_rubric_editable(job)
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
    auth: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> JobDetailOut:
    """Update rubric criteria on a Draft job; resets Approved rubric back to Draft."""
    job = _load_job_or_404(db, job_id, workspace_id=auth.user.workspace_id, lock=True)
    _require_draft_job(job)

    rubric = job.draft_rubric or job.active_rubric or job.rubric
    if rubric is None:
        rubric = Rubric(
            id=f"rubric_{uuid.uuid4().hex[:12]}",
            job_id=job.id,
            version_number=1,
            revision=1,
            status="Draft",
        )
        db.add(rubric)
        db.flush()
    elif payload.expected_revision is not None and rubric.revision != payload.expected_revision:
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            code="RUBRIC_REVISION_CONFLICT",
            message="This rubric was updated by another request. Reload and try again.",
        )

    # PA5 rule: editing an approved rubric on a Draft job resets it to Draft.
    rubric.status = "Draft"
    rubric.approved_by_id = None
    rubric.approved_at = None
    rubric.revision += 1
    job.draft_rubric_id = rubric.id
    job.active_rubric_id = None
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
    return _serialize_job(db, _load_job_or_404(db, job.id, workspace_id=auth.user.workspace_id))


@router.post(
    "/{job_id}/rubric/approve",
    response_model=JobDetailOut,
    status_code=status.HTTP_200_OK,
)
def approve_rubric(
    job_id: str,
    payload: RubricDraftApproveIn | None = Body(default=None),
    auth: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> JobDetailOut:
    """Approve a Draft job's rubric when criteria weights sum to exactly 100.00."""
    job = _load_job_or_404(db, job_id, workspace_id=auth.user.workspace_id, lock=True)
    _require_draft_job(job)

    rubric = job.draft_rubric or job.active_rubric or job.rubric
    if payload is not None and (
        rubric is None
        or rubric.revision != payload.expected_revision
        or (payload.expected_rubric_id is not None and rubric.id != payload.expected_rubric_id)
    ):
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            code="RUBRIC_REVISION_CONFLICT",
            message="This rubric changed after you opened it. Reload the latest version before approving.",
        )
    _validate_rubric_for_approval(rubric)
    if rubric.status == "Approved":
        return _serialize_job(db, job)

    rubric.status = "Approved"
    rubric.approved_by_id = auth.user.id
    rubric.approved_at = datetime.now(timezone.utc)
    rubric.revision += 1
    job.active_rubric_id = rubric.id
    job.draft_rubric_id = None
    db.commit()
    return _serialize_job(db, _load_job_or_404(db, job.id, workspace_id=auth.user.workspace_id))


@router.post(
    "/{job_id}/rubric/draft",
    response_model=JobDetailOut,
    status_code=status.HTTP_200_OK,
)
def start_published_rubric_draft(
    job_id: str,
    auth: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> JobDetailOut:
    """Create (or return existing) edit draft cloned from the active rubric on a Published job."""
    job = _load_job_or_404(db, job_id, workspace_id=auth.user.workspace_id, lock=True)
    _require_published_job_for_rubric_draft(job)

    if job.draft_rubric is not None:
        return _serialize_job(db, job)

    active_rubric = job.active_rubric or job.rubric
    if active_rubric is None or active_rubric.status != "Approved":
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            code="RUBRIC_NOT_FOUND",
            message="Published job does not have an approved active rubric to clone.",
        )

    next_version = max((r.version_number for r in job.rubrics), default=0) + 1
    draft = Rubric(
        id=f"rubric_{uuid.uuid4().hex[:12]}",
        job_id=job.id,
        version_number=next_version,
        revision=1,
        status="Draft",
    )
    db.add(draft)
    db.flush()

    for idx, criterion in enumerate(active_rubric.criteria, start=1):
        draft.criteria.append(
            RubricCriterion(
                id=f"crit_{uuid.uuid4().hex[:12]}",
                rubric_id=draft.id,
                name=criterion.name,
                criterion_type=criterion.criterion_type,
                weight=Decimal(criterion.weight).quantize(Decimal("0.01")),
                min_months=criterion.min_months,
                aliases=list(criterion.aliases or []),
                display_order=criterion.display_order or idx,
            )
        )

    job.draft_rubric_id = draft.id
    db.commit()
    return _serialize_job(db, _load_job_or_404(db, job.id, workspace_id=auth.user.workspace_id))


@router.put(
    "/{job_id}/rubric/draft",
    response_model=JobDetailOut,
    status_code=status.HTTP_200_OK,
)
def update_published_rubric_draft(
    job_id: str,
    payload: RubricDraftUpdateIn,
    auth: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> JobDetailOut:
    """Save edits to a Published job's rubric draft while keeping the active rubric immutable."""
    job = _load_job_or_404(db, job_id, workspace_id=auth.user.workspace_id, lock=True)
    _require_published_job_for_rubric_draft(job)

    draft = job.draft_rubric
    if (
        draft is None
        or draft.revision != payload.expected_revision
        or (payload.expected_rubric_id is not None and draft.id != payload.expected_rubric_id)
    ):
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            code="RUBRIC_REVISION_CONFLICT",
            message=(
                "This rubric draft was modified, discarded, or applied by another request. "
                "Reload the latest rubric before saving."
            ),
        )

    previous_aliases = {(c.id, c.name, c.criterion_type): c.aliases for c in draft.criteria}
    existing_draft_ids = {c.id for c in draft.criteria}
    draft.criteria.clear()
    db.flush()

    for idx, item in enumerate(payload.criteria, start=1):
        name = item.name.strip()
        aliases = (
            item.aliases
            if "aliases" in item.model_fields_set
            else previous_aliases.get((item.id, name, item.criterion_type), [])
        )
        # Never reuse a criterion ID belonging to another (active/historical) rubric version.
        criterion_id = item.id if item.id in existing_draft_ids else f"crit_{uuid.uuid4().hex[:12]}"
        draft.criteria.append(
            RubricCriterion(
                id=criterion_id,
                rubric_id=draft.id,
                name=name,
                aliases=aliases,
                criterion_type=item.criterion_type,
                weight=item.weight.quantize(Decimal("0.01")),
                min_months=item.min_months,
                display_order=item.display_order or idx,
            )
        )

    draft.revision += 1
    db.commit()
    return _serialize_job(db, _load_job_or_404(db, job.id, workspace_id=auth.user.workspace_id))


@router.delete(
    "/{job_id}/rubric/draft",
    response_model=JobDetailOut,
    status_code=status.HTTP_200_OK,
)
def discard_published_rubric_draft(
    job_id: str,
    expected_revision: int | None = Query(default=None, ge=1, alias="expectedRevision"),
    expected_rubric_id: str | None = Query(default=None, min_length=1, max_length=64, alias="expectedRubricId"),
    auth: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> JobDetailOut:
    """Discard a Published job's unapproved rubric draft without affecting the active rubric."""
    job = _load_job_or_404(db, job_id, workspace_id=auth.user.workspace_id, lock=True)
    _require_published_job_for_rubric_draft(job)

    draft = job.draft_rubric
    if draft is None:
        if expected_revision is not None or expected_rubric_id is not None:
            raise AppError(
                status_code=status.HTTP_409_CONFLICT,
                code="RUBRIC_REVISION_CONFLICT",
                message="This rubric draft was already discarded or applied.",
            )
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            code="RUBRIC_DRAFT_NOT_FOUND",
            message="No edit draft exists for this job.",
        )

    if (
        (expected_revision is not None and draft.revision != expected_revision)
        or (expected_rubric_id is not None and draft.id != expected_rubric_id)
    ):
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            code="RUBRIC_REVISION_CONFLICT",
            message="This rubric draft was modified by another request. Reload before discarding.",
        )

    job.draft_rubric = None
    job.draft_rubric_id = None
    db.flush()
    db.delete(draft)
    db.commit()
    return _serialize_job(db, _load_job_or_404(db, job.id, workspace_id=auth.user.workspace_id))


@router.post(
    "/{job_id}/rubric/draft/approve",
    response_model=JobDetailOut,
    status_code=status.HTTP_200_OK,
)
def approve_published_rubric_draft(
    job_id: str,
    payload: RubricDraftApproveIn,
    auth: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> JobDetailOut:
    """Approve and activate a Published job's draft rubric atomically for future applications."""
    job = _load_job_or_404(db, job_id, workspace_id=auth.user.workspace_id, lock=True)
    _require_published_job_for_rubric_draft(job)

    draft = job.draft_rubric
    if (
        draft is None
        or draft.revision != payload.expected_revision
        or (payload.expected_rubric_id is not None and draft.id != payload.expected_rubric_id)
    ):
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            code="RUBRIC_REVISION_CONFLICT",
            message=(
                "This rubric draft was modified, discarded, or applied by another request. "
                "Reload the latest rubric before approving."
            ),
        )

    _validate_rubric_for_approval(draft)

    now = datetime.now(timezone.utc)
    draft.status = "Approved"
    draft.approved_by_id = auth.user.id
    draft.approved_at = now
    draft.revision += 1
    job.active_rubric_id = draft.id
    job.draft_rubric_id = None
    job.updated_at = now
    db.commit()
    return _serialize_job(db, _load_job_or_404(db, job.id, workspace_id=auth.user.workspace_id))


@router.post(
    "/{job_id}/publish",
    response_model=JobPublishOut,
    status_code=status.HTTP_200_OK,
)
def publish_job(
    job_id: str,
    auth: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> JobPublishOut:
    """Publish a Draft job after verifying title, JD, and an Approved 100.00 rubric."""
    job = _load_job_or_404(db, job_id, workspace_id=auth.user.workspace_id, lock=True)
    _require_draft_job(job)

    rubric = job.active_rubric or (
        job.rubric if job.rubric is not None and job.rubric.status == "Approved" else None
    )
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
        or not rubric.criteria
        or any(Decimal(criterion.weight) <= 0 for criterion in rubric.criteria)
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
    job.active_rubric_id = rubric.id
    job.draft_rubric_id = None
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
    auth: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> JobDetailOut:
    """Close a published job while preserving its public link, active rubric, and applications."""
    job = _load_job_or_404(db, job_id, workspace_id=auth.user.workspace_id, lock=True)
    if job.status == "Closed":
        raise AppError(409, "JOB_ALREADY_CLOSED", "This job is already closed.")
    if job.status != "Published":
        raise AppError(409, "JOB_NOT_CLOSABLE", "Only published jobs can be closed.")

    if job.draft_rubric is not None:
        draft = job.draft_rubric
        job.draft_rubric = None
        job.draft_rubric_id = None
        db.flush()
        db.delete(draft)

    job.status = "Closed"
    job.closed_at = job.updated_at = datetime.now(timezone.utc)
    result = _serialize_job(db, job)
    db.commit()
    return result
