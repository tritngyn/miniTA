from pathlib import Path

from fastapi.responses import FileResponse

from app.config import get_settings
from fastapi import APIRouter, Depends, Query
from sqlalchemy import and_, func, or_, select
from sqlalchemy.orm import Session

from app.applications.models import (
    Application,
    ApplicationWorkItem,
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
    CvMetadataOut,
    ScreeningAnswerOut,
)
from app.auth.dependencies import (
    AuthContext,
    get_auth_context,
)
from app.db import get_db
from app.errors import AppError
from app.jobs.models import Job


router = APIRouter(
    prefix="/api/applications",
    tags=["staff-applications"],
)


def _matching_summary(work_status: str | None):
    """Temporary matching adapter until the result model is integrated."""

    if work_status == "Queued":
        return "Pending", None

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

    # Matching-score sorting requires the actual matching result model.
    if sort == "match_score":
        raise AppError(
            status_code=503,
            code="MATCH_SORT_UNAVAILABLE",
            message="Matching score sorting is not available yet.",
        )

    # Count authorized and filtered applications before pagination.
    count_stmt = (
        select(func.count(Application.id))
        .select_from(Application)
        .where(*conditions)
    )

    total = db.scalar(count_stmt) or 0

    # Fetch applications with job and matching work-item information.
    stmt = (
        select(
            Application,
            Job.title,
            ApplicationWorkItem.status,
        )
        .join(
            Job,
            Job.id == Application.job_id,
        )
        .outerjoin(
            ApplicationWorkItem,
            and_(
                ApplicationWorkItem.application_id
                == Application.id,
                ApplicationWorkItem.kind == "Matching",
            ),
        )
        .where(*conditions)
    )

    # Stable ordering.
    if sort == "oldest":
        stmt = stmt.order_by(
            Application.created_at.asc(),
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

    for application, job_title, work_status in rows:
        match_state, match_score = _matching_summary(
            work_status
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
) -> ApplicantPermissionsOut:
    """Return business permissions for an authorized application."""

    is_recruiter = auth.user.role == "Recruiter"

    return ApplicantPermissionsOut(
        can_view_cv=True,
        can_read_notes=is_recruiter,
        can_add_note=is_recruiter,
        can_submit_scorecard=True,
        can_update_status=(
            is_recruiter
            and job.status == "Published"
        ),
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

    # Read the current matching work-item state.
    work_status = db.scalar(
        select(ApplicationWorkItem.status).where(
            ApplicationWorkItem.application_id
            == application.id,
            ApplicationWorkItem.kind == "Matching",
        )
    )

    match_state, match_score = _matching_summary(
        work_status
    )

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
        match_state=match_state,
        match_score=match_score,
        calculated_at=None,
        evidence=[],
        permissions=_build_permissions(auth, job),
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
