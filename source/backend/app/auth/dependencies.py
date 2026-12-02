from dataclasses import dataclass
from datetime import datetime, timedelta, timezone
import hmac

from fastapi import Cookie, Depends, Header, Request, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.models import StaffSession
from app.auth.security import hash_token
from app.config import get_settings
from app.db import get_db
from app.errors import AppError
from app.jobs.models import StaffUser

SESSION_IDLE_TIMEOUT = timedelta(minutes=30)
SESSION_COOKIE_NAME = "minita_session"


@dataclass
class AuthContext:
    """Authenticated staff context resolved from the server session."""

    user: StaffUser
    session: StaffSession


def _ensure_utc(dt: datetime) -> datetime:
    return dt if dt.tzinfo is not None else dt.replace(tzinfo=timezone.utc)


def get_auth_context(
    request: Request,
    db: Session = Depends(get_db),
    session_token: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
    x_csrf_token: str | None = Header(default=None, alias="X-CSRF-Token"),
) -> AuthContext:
    """Validate staff session cookie, 30-minute idle timeout, and CSRF on mutations."""
    if not session_token:
        raise AppError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            code="UNAUTHORIZED",
            message="Authentication is required.",
        )

    token_digest = hash_token(session_token)
    session = db.scalar(
        select(StaffSession).where(StaffSession.token_hash == token_digest)
    )
    now = datetime.now(timezone.utc)

    if (
        session is None
        or session.revoked_at is not None
        or _ensure_utc(session.expires_at) <= now
    ):
        raise AppError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            code="SESSION_EXPIRED",
            message="Session is invalid or expired.",
        )

    user = db.get(StaffUser, session.user_id)
    if user is None or not user.is_active:
        raise AppError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            code="UNAUTHORIZED",
            message="Staff account is inactive.",
        )

    if request.method in {"POST", "PUT", "PATCH", "DELETE"}:
        if not x_csrf_token or not hmac.compare_digest(
            x_csrf_token, session.csrf_token
        ):
            raise AppError(
                status_code=status.HTTP_403_FORBIDDEN,
                code="CSRF_INVALID",
                message="Invalid or missing CSRF token.",
            )

    # Slide 30-minute inactivity window on valid activity.
    session.last_activity_at = now
    session.expires_at = now + SESSION_IDLE_TIMEOUT
    db.commit()

    return AuthContext(user=user, session=session)


def require_recruiter(
    auth: AuthContext = Depends(get_auth_context),
) -> AuthContext:
    """Ensure the authenticated staff member has the Recruiter role."""
    if auth.user.role != "Recruiter":
        raise AppError(
            status_code=status.HTTP_403_FORBIDDEN,
            code="FORBIDDEN",
            message="Recruiter role is required for this action.",
        )
    return auth


def is_secure_cookie() -> bool:
    """Return True when cookies should carry the Secure flag."""
    return get_settings().app_env not in {"local", "test"}
