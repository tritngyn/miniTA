from datetime import datetime, timezone
import uuid

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.auth.dependencies import (
    SESSION_COOKIE_NAME,
    SESSION_IDLE_TIMEOUT,
    AuthContext,
    get_auth_context,
    is_secure_cookie,
)
from app.auth.models import StaffSession
from app.auth.schemas import LoginRequest, SessionOut, StaffUserOut
from app.auth.security import generate_token, hash_token, verify_password
from app.db import get_db
from app.errors import AppError
from app.jobs.models import StaffUser

router = APIRouter(prefix="/api/auth", tags=["auth"])


@router.post("/login", response_model=SessionOut, status_code=status.HTTP_200_OK)
def login(
    payload: LoginRequest,
    response: Response,
    db: Session = Depends(get_db),
) -> SessionOut:
    """Authenticate a staff user and issue an HttpOnly session cookie + CSRF token."""
    normalized_email = payload.email.strip().lower()
    user = db.scalar(select(StaffUser).where(StaffUser.email == normalized_email))
    if user is None or not user.is_active or not verify_password(
        payload.password, user.password_hash
    ):
        raise AppError(
            status_code=status.HTTP_401_UNAUTHORIZED,
            code="INVALID_CREDENTIALS",
            message="Invalid email or password.",
        )

    raw_token = generate_token(32)
    csrf_token = generate_token(24)
    now = datetime.now(timezone.utc)

    session = StaffSession(
        id=f"sess_{uuid.uuid4().hex[:16]}",
        user_id=user.id,
        token_hash=hash_token(raw_token),
        csrf_token=csrf_token,
        last_activity_at=now,
        expires_at=now + SESSION_IDLE_TIMEOUT,
    )
    db.add(session)
    db.commit()

    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=raw_token,
        httponly=True,
        samesite="lax",
        secure=is_secure_cookie(),
        path="/",
    )

    return SessionOut(
        user=StaffUserOut(
            id=user.id,
            name=user.full_name,
            email=user.email,
            role=user.role,
        ),
        csrf_token=csrf_token,
    )


@router.get("/session", response_model=SessionOut, status_code=status.HTTP_200_OK)
def get_session(auth: AuthContext = Depends(get_auth_context)) -> SessionOut:
    """Return the current authenticated staff user and CSRF token."""
    return SessionOut(
        user=StaffUserOut(
            id=auth.user.id,
            name=auth.user.full_name,
            email=auth.user.email,
            role=auth.user.role,
        ),
        csrf_token=auth.session.csrf_token,
    )


@router.post("/logout", status_code=status.HTTP_200_OK)
def logout(
    response: Response,
    auth: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db),
) -> dict[str, bool]:
    """Revoke the active staff session and clear the session cookie."""
    auth.session.revoked_at = datetime.now(timezone.utc)
    db.commit()
    response.delete_cookie(key=SESSION_COOKIE_NAME, path="/")
    return {"ok": True}
