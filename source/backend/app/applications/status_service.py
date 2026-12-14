from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.applications.models import Application, StatusChange
from app.applications.permissions import application_scope
from app.applications.staff_schemas import (
    ApplicationStatusUpdateIn,
    ApplicationStatusUpdateOut,
)
from app.applications.status_policy import is_transition_allowed
from app.auth.dependencies import AuthContext
from app.errors import AppError
from app.jobs.models import Job


def update_application_status(
    db: Session,
    auth: AuthContext,
    application_id: str,
    payload: ApplicationStatusUpdateIn,
) -> ApplicationStatusUpdateOut:
    """Update official status and append history atomically."""

    if auth.user.role != "Recruiter":
        raise AppError(
            status_code=403,
            code="FORBIDDEN",
            message="Recruiter role is required for this action.",
        )

    if not payload.confirmed:
        raise AppError(
            status_code=422,
            code="CONFIRMATION_REQUIRED",
            message="Status update requires explicit confirmation.",
        )

    try:
        application = db.scalar(
            select(Application)
            .where(
                Application.id == application_id,
                application_scope(auth),
            )
            .with_for_update()
            .execution_options(populate_existing=True)
        )

        if application is None:
            raise AppError(
                status_code=404,
                code="APPLICATION_NOT_FOUND",
                message="Application was not found.",
            )

        job = db.get(Job, application.job_id)

        if job is None:
            raise AppError(
                status_code=404,
                code="JOB_NOT_FOUND",
                message="The associated job was not found.",
            )

        if job.status not in ("Published", "Closed"):
            raise AppError(
                status_code=409,
                code="CONFLICT",
                message="The application status cannot be updated for this job.",
            )

        current_status = application.status

        if current_status != payload.expected_status:
            raise AppError(
                status_code=409,
                code="CONFLICT",
                message="Application status has changed. Refresh and try again.",
            )

        if not is_transition_allowed(
            current_status,
            payload.status,
        ):
            raise AppError(
                status_code=409,
                code="CONFLICT",
                message="The requested status transition is not allowed.",
            )

        history = StatusChange(
            id=str(uuid4()),
            application_id=application.id,
            changed_by=auth.user.id,
            from_status=current_status,
            to_status=payload.status,
        )

        application.status = payload.status
        db.add(history)

        response = ApplicationStatusUpdateOut(
            id=application.id,
            status=payload.status,
        )

        db.commit()

        return response

    except Exception:
        db.rollback()
        raise
