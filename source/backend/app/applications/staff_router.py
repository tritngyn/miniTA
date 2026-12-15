from pathlib import Path

from fastapi.responses import FileResponse

from app.config import get_settings
from fastapi import APIRouter, Depends, Query
from sqlalchemy import func, or_, select
from sqlalchemy.orm import Session

from app.applications.models import (
    Application,
    MatchResult,
    StatusChange,
)
from app.applications.permissions import (
    application_scope,
    require_application_access,
)
from app.applications.staff_schemas import (
    ApplicantDetailOut,
    ApplicantListOut,
    ApplicantPermissionsOut,
    ApplicantSummaryOut,
    ApplicationSort,
    ApplicationStatus,
    ApplicationStatusUpdateIn,
    ApplicationStatusUpdateOut,
    CriterionEvidenceOut,
    CvMetadataOut,
    MatchState,
    ScreeningAnswerOut,
    StatusHistoryItemOut,
    StatusHistoryOut,
)
from app.auth.dependencies import (
    AuthContext,
    get_auth_context,
    require_recruiter,
)
from app.applications.status_policy import get_allowed_transitions
from app.applications.status_service import update_application_status
from app.db import get_db
from app.errors import AppError
from app.jobs.models import Job, Rubric, StaffUser


router = APIRouter(
    prefix="/api/applications",
    tags=["staff-applications"],
)


def _matching_summary(
    result: MatchResult | None,
) -> tuple[MatchState, float | None]:
    """Convert the persisted matching result to the API contract."""

    if result is None:
        return "Pending", None

    if result.result_state == "Completed":
        return "Completed", float(result.score_percent)

    if result.result_state == "Failed":
        return "Failed", None

    raise AppError(
        status_code=503,
        code="MATCHING_UNAVAILABLE",
        message="Matching information is not available.",
    )


@router.get(
    "",
    response_model=ApplicantListOut,
    status_code=200,
)
def list_applications(
    q: str | None = Query(default=None),
    job_id: str | None = Query(
        default=None,
        alias="jobId",
    ),
    status: ApplicationStatus | None = Query(default=None),
    sort: ApplicationSort = Query(default="newest"),
    page: int = Query(default=1, ge=1),
    page_size: int = Query(
        default=20,
        ge=1,
        le=100,
        alias="pageSize",
    ),
    auth: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db),
) -> ApplicantListOut:
    """Return applications within the current staff user's scope."""

    # Apply authorization before filtering or counting.
    conditions = [application_scope(auth)]

    # Search candidate name or email.
    if q and q.strip():
        search_term = q.strip()

        conditions.append(
            or_(
                Application.full_name.icontains(
                    search_term,
                    autoescape=True,
                ),
                Application.email.icontains(
                    search_term,
                    autoescape=True,
                ),
            )
        )

    # Filter by job.
    if job_id is not None:
        conditions.append(
            Application.job_id == job_id
        )

    # Filter by official application status.
    if status is not None:
        conditions.append(
            Application.status == status
        )

    # Count authorized and filtered applications before pagination.
    count_stmt = (
        select(func.count(Application.id))
        .select_from(Application)
        .where(*conditions)
    )

    total = db.scalar(count_stmt) or 0

    # Fetch applications with job and matching work-item information.
    # Fetch authorized applications with their current matching result.
    stmt = (
        select(
            Application,
            Job.title,
            MatchResult,
            Rubric.version_number,
        )
        .join(
            Job,
            Job.id == Application.job_id,
        )
        .outerjoin(
            MatchResult,
            MatchResult.application_id == Application.id,
        )
        .outerjoin(
            Rubric,
            Rubric.id == Application.rubric_id,
        )
        .where(*conditions)
    )

    # Stable ordering.
    if sort == "oldest":
        stmt = stmt.order_by(
            Application.created_at.asc(),
            Application.id.asc(),
        )
    elif sort == "match_score":
        stmt = stmt.order_by(
            MatchResult.score_percent.desc().nulls_last(),
            Application.created_at.desc(),
            Application.id.asc(),
        )
    else:
        stmt = stmt.order_by(
            Application.created_at.desc(),
            Application.id.asc(),
        )

    # Pagination.
    offset = (page - 1) * page_size

    stmt = stmt.offset(offset).limit(page_size)

    rows = db.execute(stmt).all()

    items = []

    for application, job_title, match_result, rubric_version in rows:
        match_state, match_score = _matching_summary(
            match_result
        )

        items.append(
            ApplicantSummaryOut(
                id=application.id,
                reference_code=application.reference_code,
                full_name=application.full_name,
                email=application.email,
                job_id=application.job_id,
                job_title=job_title,
                status=application.status,
                submitted_at=application.created_at,
                match_state=match_state,
                match_score=match_score,
                rubric_version=rubric_version or 1,
            )
        )

    return ApplicantListOut(
        items=items,
        total=total,
        page=page,
        page_size=page_size,
    )



def _build_permissions(
    auth: AuthContext,
    job: Job,
    application: Application,
) -> ApplicantPermissionsOut:
    """Return business permissions for an authorized application."""

    is_recruiter = auth.user.role == "Recruiter"

    allowed_transitions = (
        get_allowed_transitions(application.status)
        if is_recruiter and job.status in ("Published", "Closed")
        else []
    )

    return ApplicantPermissionsOut(
        can_view_cv=True,
        can_read_notes=is_recruiter,
        can_add_note=is_recruiter,
        can_submit_scorecard=True,
        can_update_status=bool(allowed_transitions),
        allowed_transitions=allowed_transitions,
    )



@router.get(
    "/{application_id}",
    response_model=ApplicantDetailOut,
    status_code=200,
)
def get_application_detail(
    application_id: str,
    auth: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db),
) -> ApplicantDetailOut:
    """Return application details within the current staff scope."""

    # Check authorization before retrieving protected information.
    application = require_application_access(
        db=db,
        auth=auth,
        application_id=application_id,
    )

    # Retrieve the job associated with the application.
    job = db.get(Job, application.job_id)

    if job is None:
        raise AppError(
            status_code=404,
            code="JOB_NOT_FOUND",
            message="The associated job was not found.",
        )

    # Retrieve the current matching result.
    match_result = db.scalar(
        select(MatchResult).where(
            MatchResult.application_id == application.id,
        )
    )

    match_state, match_score = _matching_summary(
        match_result
    )

    calculated_at = None
    evidence: list[CriterionEvidenceOut] = []

    if match_result is not None:
        calculated_at = match_result.calculated_at

        if match_state == "Completed":
            evidence = [
                CriterionEvidenceOut(
                    criterion_id=item.rubric_criterion_id,
                    criterion_label=item.criterion_label,
                    criterion_type=item.criterion_type_snapshot,
                    weight_percent=float(
                        item.weight_percent_snapshot
                    ),
                    outcome=item.outcome,
                    evidence_excerpt=item.evidence_excerpt,
                    evidence_not_found=item.evidence_not_found,
                )
                for item in match_result.criterion_matches
            ]

    # Retrieve submitted screening-answer snapshots.
    answers = [
        ScreeningAnswerOut(
            question_id=answer["questionId"],
            prompt=answer["prompt"],
            answer=answer["answer"],
        )
        for answer in application.answers
    ]

    # Return metadata and a protected CV endpoint.
    cv = CvMetadataOut(
        filename=application.cv_filename,
        size_bytes=application.cv_size,
        url=f"/api/applications/{application.id}/cv",
    )

    rubric_id = match_result.rubric_id if match_result is not None else application.rubric_id
    applied_rubric = db.get(Rubric, rubric_id)
    rubric_version = applied_rubric.version_number if applied_rubric is not None else 1

    return ApplicantDetailOut(
        id=application.id,
        reference_code=application.reference_code,
        full_name=application.full_name,
        email=application.email,
        phone=application.phone,
        job_id=application.job_id,
        job_title=job.title,
        job_status=job.status,
        status=application.status,
        submitted_at=application.created_at,
        answers=answers,
        cv=cv,
        rubric_id=application.rubric_id,
        rubric_version=rubric_version,
        match_state=match_state,
        match_score=match_score,
        calculated_at=calculated_at,
        evidence=evidence,
        permissions=_build_permissions(auth, job, application),
    )


@router.get(
    "/{application_id}/cv",
    response_class=FileResponse,
    status_code=200,
)
def get_application_cv(
    application_id: str,
    download: bool = Query(default=False),
    auth: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db),
) -> FileResponse:
    """View or download a private CV within the current staff scope."""

    # Verify authorization before accessing the private file.
    application = require_application_access(
        db=db,
        auth=auth,
        application_id=application_id,
    )

    # Resolve the file using the server-stored CV key.
    try:
        storage_dir = Path(
            get_settings().cv_storage_dir
        ).resolve()

        cv_path = (
            storage_dir / application.cv_key
        ).resolve()

        # Prevent access outside the private storage directory.
        if cv_path.parent != storage_dir or not cv_path.is_file():
            raise AppError(
                status_code=404,
                code="CV_NOT_FOUND",
                message="The CV file was not found.",
            )

    except (OSError, RuntimeError) as exc:
        raise AppError(
            status_code=404,
            code="CV_NOT_FOUND",
            message="The CV file was not found.",
        ) from exc

    # Sanitize the original filename for the response header.
    filename = (
        application.cv_filename
        .replace("\\", "/")
        .rsplit("/", 1)[-1]
        .replace("\r", "")
        .replace("\n", "")
        .replace("\x00", "")
        .strip()
        or "cv.pdf"
    )

    return FileResponse(
        path=cv_path,
        media_type="application/pdf",
        filename=filename,
        content_disposition_type=(
            "attachment" if download else "inline"
        ),
        headers={
            "Cache-Control": "private, no-store",
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.patch(
    "/{application_id}/status",
    response_model=ApplicationStatusUpdateOut,
    status_code=200,
)
def patch_application_status(
    application_id: str,
    payload: ApplicationStatusUpdateIn,
    auth: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> ApplicationStatusUpdateOut:
    """Update the official status of an application."""

    return update_application_status(
        db=db,
        auth=auth,
        application_id=application_id,
        payload=payload,
    )



@router.get(
    "/{application_id}/status-history",
    response_model=StatusHistoryOut,
    status_code=200,
)
def get_application_status_history(
    application_id: str,
    auth: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db),
) -> StatusHistoryOut:
    """Return persisted status history within the current staff scope."""

    application = require_application_access(
        db=db,
        auth=auth,
        application_id=application_id,
    )

    stmt = (
        select(StatusChange, StaffUser.full_name)
        .join(
            StaffUser,
            StaffUser.id == StatusChange.changed_by,
        )
        .where(
            StatusChange.application_id == application.id,
            application_scope(auth),
        )
        .join(
            Application,
            Application.id == StatusChange.application_id,
        )
        .order_by(
            StatusChange.changed_at.desc(),
            StatusChange.id.desc(),
        )
    )

    rows = db.execute(stmt).all()

    return StatusHistoryOut(
        items=[
            StatusHistoryItemOut(
                id=history.id,
                from_status=history.from_status,
                to_status=history.to_status,
                changed_by=history.changed_by,
                changed_by_name=actor_name,
                changed_at=history.changed_at,
            )
            for history, actor_name in rows
        ]
    )
