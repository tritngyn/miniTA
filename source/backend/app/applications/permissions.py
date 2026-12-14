
import logging

from sqlalchemy import select, true
from sqlalchemy.orm import Session

from app.applications.models import Application
from app.auth.dependencies import AuthContext
from app.errors import AppError
from app.jobs.models import JobAssignment


logger = logging.getLogger(__name__)


def application_scope(auth: AuthContext):
    """Build the application visibility condition for the current staff user."""

    if auth.user.role == "Recruiter":
        return true()

    if auth.user.role == "HiringManager":
        assigned_job = (
            select(JobAssignment.id)
            .where(
                JobAssignment.job_id == Application.job_id,
                JobAssignment.hiring_manager_id == auth.user.id,
            )
            .exists()
        )

        return (
            (Application.status == "Shortlisted")
            & assigned_job
        )

    logger.warning(
        "Application access denied: unsupported staff role."
    )

    raise AppError(
        status_code=403,
        code="FORBIDDEN",
        message="You do not have permission to access applications.",
    )


def require_application_access(
    db: Session,
    auth: AuthContext,
    application_id: str,
    *,
    lock: bool = False,
) -> Application:
    """Return an application only when it is within the current staff scope."""

    scope = application_scope(auth)

    statement = select(Application).where(Application.id == application_id, scope)
    if lock:
        statement = statement.with_for_update(of=Application).execution_options(populate_existing=True)
    application = db.scalar(statement)

    if application is not None:
        return application

    exists = db.scalar(
        select(Application.id).where(
            Application.id == application_id
        )
    )

    if exists is None:
        raise AppError(
            status_code=404,
            code="APPLICATION_NOT_FOUND",
            message="Application was not found.",
        )

    logger.warning(
        "Application access denied: outside authorized scope."
    )

    raise AppError(
        status_code=403,
        code="FORBIDDEN",
        message="You do not have permission to access this application.",
    )
