from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
import logging
import re
import smtplib
import uuid

from fastapi import APIRouter, Depends, Response, status
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.auth.dependencies import (
    SESSION_COOKIE_NAME,
    SESSION_IDLE_TIMEOUT,
    AuthContext,
    _ensure_utc,
    get_auth_context,
    is_secure_cookie,
    require_recruiter,
)
from app.auth.models import StaffSession, WorkspaceInvitation
from app.auth.schemas import (
    InvitationCreatedOut,
    InvitationCreateRequest,
    InvitationPreviewOut,
    InvitationStatus,
    InvitationSummaryOut,
    InviteSignupRequest,
    InviteValidateRequest,
    LoginRequest,
    SessionOut,
    SignupRequest,
    StaffUserOut,
)
from app.auth.security import generate_token, hash_password, hash_token, verify_password
from app.config import get_settings
from app.db import get_db
from app.errors import AppError
from app.jobs.models import StaffUser, Workspace
from app.tracking.worker import DeliveryUnknown, send_email

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/auth", tags=["auth"])


def _slugify_workspace(name: str) -> str:
    cleaned = re.sub(r"[^a-z0-9]+", "-", name.lower()).strip("-")
    return (cleaned or "workspace")[:120]


def _unique_workspace_slug(db: Session, name: str) -> str:
    candidate = _slugify_workspace(name)
    existing = db.scalar(select(Workspace.id).where(Workspace.slug == candidate))
    if existing is None:
        return candidate
    return f"{candidate}-{uuid.uuid4().hex[:6]}"


def _workspace_name_for(db: Session, user: StaffUser) -> str:
    workspace = db.get(Workspace, user.workspace_id)
    return workspace.name if workspace is not None else "miniTA Workspace"


def _issue_session(
    db: Session,
    response: Response,
    user: StaffUser,
    workspace_name: str,
) -> SessionOut:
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
    db.flush()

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
            workspace_id=user.workspace_id,
            workspace_name=workspace_name,
        ),
        csrf_token=csrf_token,
    )


def _invitation_status(invitation: WorkspaceInvitation, now: datetime) -> InvitationStatus:
    if invitation.revoked_at is not None:
        return "Revoked"
    if invitation.accepted_at is not None:
        return "Accepted"
    if _ensure_utc(invitation.expires_at) <= now:
        return "Expired"
    return "Pending"


def _validate_invitation_state(
    db: Session,
    invitation: WorkspaceInvitation | None,
    now: datetime,
) -> WorkspaceInvitation:
    if invitation is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            code="INVITE_TOKEN_INVALID",
            message="This invitation link is invalid.",
        )
    if invitation.revoked_at is not None:
        raise AppError(
            status_code=status.HTTP_410_GONE,
            code="INVITE_TOKEN_REVOKED",
            message="This invitation has been revoked. Ask your recruiter for a new invite.",
        )
    if invitation.accepted_at is not None:
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            code="INVITE_TOKEN_USED",
            message="This invitation has already been used. Sign in with your account instead.",
        )
    if _ensure_utc(invitation.expires_at) <= now:
        raise AppError(
            status_code=status.HTTP_410_GONE,
            code="INVITE_TOKEN_EXPIRED",
            message="This invitation link has expired. Ask your recruiter for a new invite.",
        )
    existing_user = db.scalar(
        select(StaffUser.id).where(StaffUser.email == invitation.email_normalized)
    )
    if existing_user is not None:
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            code="EMAIL_ALREADY_EXISTS",
            message="An account with this email already exists.",
            field_errors={"email": "An account with this email already exists."},
        )
    return invitation


def _send_invitation_email(
    recipient_email: str,
    workspace_name: str,
    role: str,
    invite_path: str,
) -> str:
    settings = get_settings()
    base = settings.cors_origins.split(",")[0].strip().rstrip("/") if settings.cors_origins else ""
    link = f"{base}{invite_path}" if base else invite_path
    message = EmailMessage()
    message["From"] = settings.smtp_from
    message["To"] = recipient_email
    message["Subject"] = f"You are invited to join {workspace_name} on miniTA"
    message.set_content(
        f"You have been invited to join {workspace_name} on miniTA as a {role}.\n\n"
        f"Accept your invitation here: {link}\n\n"
        "This invitation link is single-use and expires automatically.\n"
    )
    try:
        send_email(settings, message)
        return "Sent"
    except (OSError, smtplib.SMTPException, DeliveryUnknown, ValueError):
        logger.warning("Invitation email could not be delivered via SMTP.")
        return "Failed"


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

    workspace_name = _workspace_name_for(db, user)
    session_out = _issue_session(db, response, user, workspace_name)
    db.commit()
    return session_out


@router.post("/signup", response_model=SessionOut, status_code=status.HTTP_201_CREATED)
def signup(
    payload: SignupRequest,
    response: Response,
    db: Session = Depends(get_db),
) -> SessionOut:
    """Self-signup for a Recruiter: creates a new empty workspace, Recruiter user, and session."""
    full_name = payload.full_name.strip()
    workspace_name = payload.workspace_name.strip()
    normalized_email = str(payload.email).strip().lower()

    field_errors: dict[str, str] = {}
    if not full_name:
        field_errors["fullName"] = "Enter your full name."
    if not workspace_name:
        field_errors["workspaceName"] = "Enter a workspace name."
    if len(payload.password) < 8:
        field_errors["password"] = "Password must be at least 8 characters."
    if field_errors:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            code="VALIDATION_ERROR",
            message="Check the highlighted fields and try again.",
            field_errors=field_errors,
        )

    existing = db.scalar(select(StaffUser.id).where(StaffUser.email == normalized_email))
    if existing is not None:
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            code="EMAIL_ALREADY_EXISTS",
            message="An account with this email already exists.",
            field_errors={"email": "An account with this email already exists."},
        )

    workspace = Workspace(
        id=f"ws_{uuid.uuid4().hex[:12]}",
        name=workspace_name,
        slug=_unique_workspace_slug(db, workspace_name),
    )
    db.add(workspace)
    db.flush()

    user = StaffUser(
        id=f"usr_{uuid.uuid4().hex[:12]}",
        workspace_id=workspace.id,
        email=normalized_email,
        full_name=full_name,
        role="Recruiter",
        password_hash=hash_password(payload.password),
        is_active=True,
    )
    db.add(user)

    try:
        db.flush()
        session_out = _issue_session(db, response, user, workspace.name)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            code="EMAIL_ALREADY_EXISTS",
            message="An account with this email already exists.",
            field_errors={"email": "An account with this email already exists."},
        ) from exc

    return session_out


@router.post(
    "/invitations",
    response_model=InvitationCreatedOut,
    status_code=status.HTTP_201_CREATED,
)
def create_invitation(
    payload: InvitationCreateRequest,
    auth: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> InvitationCreatedOut:
    """Create a one-time expiring invitation to add a Recruiter or HiringManager to this workspace."""
    email = str(payload.email).strip()
    normalized_email = email.lower()

    existing_user = db.scalar(
        select(StaffUser.id).where(StaffUser.email == normalized_email)
    )
    if existing_user is not None:
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            code="EMAIL_ALREADY_EXISTS",
            message="An account with this email already exists.",
            field_errors={"email": "An account with this email already exists."},
        )

    now = datetime.now(timezone.utc)
    raw_token = generate_token(32)
    invitation = WorkspaceInvitation(
        id=f"inv_{uuid.uuid4().hex[:12]}",
        workspace_id=auth.user.workspace_id,
        email=email,
        email_normalized=normalized_email,
        role=payload.role,
        token_hash=hash_token(raw_token),
        invited_by_id=auth.user.id,
        expires_at=now + timedelta(hours=payload.expires_in_hours),
    )
    db.add(invitation)
    db.flush()
    workspace_name = _workspace_name_for(db, auth.user)
    created_at = invitation.created_at or now
    db.commit()

    invite_path = f"/signup?invite={raw_token}"
    delivery_status: str = "Skipped"
    if payload.send_email:
        delivery_status = _send_invitation_email(
            email, workspace_name, payload.role, invite_path
        )

    return InvitationCreatedOut(
        id=invitation.id,
        email=invitation.email,
        role=invitation.role,
        status=_invitation_status(invitation, now),
        expires_at=invitation.expires_at,
        accepted_at=invitation.accepted_at,
        revoked_at=invitation.revoked_at,
        created_at=created_at,
        invite_token=raw_token,
        invite_path=invite_path,
        email_delivery_status=delivery_status,
    )


@router.get(
    "/invitations",
    response_model=list[InvitationSummaryOut],
    status_code=status.HTTP_200_OK,
)
def list_invitations(
    auth: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> list[InvitationSummaryOut]:
    """List workspace invitations belonging to the current Recruiter's workspace."""
    now = datetime.now(timezone.utc)
    rows = db.scalars(
        select(WorkspaceInvitation)
        .where(WorkspaceInvitation.workspace_id == auth.user.workspace_id)
        .order_by(WorkspaceInvitation.created_at.desc(), WorkspaceInvitation.id.desc())
    ).all()
    return [
        InvitationSummaryOut(
            id=row.id,
            email=row.email,
            role=row.role,
            status=_invitation_status(row, now),
            expires_at=row.expires_at,
            accepted_at=row.accepted_at,
            revoked_at=row.revoked_at,
            created_at=row.created_at,
        )
        for row in rows
    ]


@router.delete(
    "/invitations/{invitation_id}",
    response_model=InvitationSummaryOut,
    status_code=status.HTTP_200_OK,
)
def revoke_invitation(
    invitation_id: str,
    auth: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> InvitationSummaryOut:
    """Revoke an unused invitation belonging to the current Recruiter's workspace."""
    invitation = db.scalar(
        select(WorkspaceInvitation)
        .where(
            WorkspaceInvitation.id == invitation_id,
            WorkspaceInvitation.workspace_id == auth.user.workspace_id,
        )
        .with_for_update()
    )
    if invitation is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            code="INVITATION_NOT_FOUND",
            message="Invitation was not found.",
        )
    if invitation.accepted_at is not None:
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            code="INVITE_TOKEN_USED",
            message="Accepted invitations cannot be revoked.",
        )

    now = datetime.now(timezone.utc)
    if invitation.revoked_at is None:
        invitation.revoked_at = now
    db.commit()

    return InvitationSummaryOut(
        id=invitation.id,
        email=invitation.email,
        role=invitation.role,
        status=_invitation_status(invitation, now),
        expires_at=invitation.expires_at,
        accepted_at=invitation.accepted_at,
        revoked_at=invitation.revoked_at,
        created_at=invitation.created_at,
    )


@router.post(
    "/invitations/validate",
    response_model=InvitationPreviewOut,
    status_code=status.HTTP_200_OK,
)
def validate_invitation(
    payload: InviteValidateRequest,
    db: Session = Depends(get_db),
) -> InvitationPreviewOut:
    """Validate an invitation token and return its bound email, role, and workspace."""
    raw_token = payload.token.strip()
    if not raw_token:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            code="INVITE_TOKEN_MISSING",
            message="An invitation token is required.",
            field_errors={"token": "Enter or open a valid invitation link."},
        )

    now = datetime.now(timezone.utc)
    invitation = db.scalar(
        select(WorkspaceInvitation).where(
            WorkspaceInvitation.token_hash == hash_token(raw_token)
        )
    )
    valid = _validate_invitation_state(db, invitation, now)
    workspace = db.get(Workspace, valid.workspace_id)
    return InvitationPreviewOut(
        email=valid.email,
        role=valid.role,
        workspace_name=workspace.name if workspace is not None else "miniTA Workspace",
        expires_at=valid.expires_at,
    )


@router.post(
    "/signup/invite",
    response_model=SessionOut,
    status_code=status.HTTP_201_CREATED,
)
def accept_invitation(
    payload: InviteSignupRequest,
    response: Response,
    db: Session = Depends(get_db),
) -> SessionOut:
    """Accept a one-time invitation atomically: create account with invite role and consume token."""
    raw_token = payload.token.strip()
    full_name = payload.full_name.strip()

    field_errors: dict[str, str] = {}
    if not raw_token:
        field_errors["token"] = "An invitation token is required."
    if not full_name:
        field_errors["fullName"] = "Enter your full name."
    if len(payload.password) < 8:
        field_errors["password"] = "Password must be at least 8 characters."
    if field_errors:
        raise AppError(
            status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
            code="VALIDATION_ERROR",
            message="Check the highlighted fields and try again.",
            field_errors=field_errors,
        )

    now = datetime.now(timezone.utc)
    # Lock the invitation row so concurrent accept attempts serialize cleanly.
    invitation = db.scalar(
        select(WorkspaceInvitation)
        .where(WorkspaceInvitation.token_hash == hash_token(raw_token))
        .with_for_update()
    )
    valid = _validate_invitation_state(db, invitation, now)

    user = StaffUser(
        id=f"usr_{uuid.uuid4().hex[:12]}",
        workspace_id=valid.workspace_id,
        email=valid.email_normalized,
        full_name=full_name,
        role=valid.role,
        password_hash=hash_password(payload.password),
        is_active=True,
    )
    valid.accepted_at = now
    db.add(user)

    try:
        db.flush()
        workspace_name = _workspace_name_for(db, user)
        session_out = _issue_session(db, response, user, workspace_name)
        db.commit()
    except IntegrityError as exc:
        db.rollback()
        raise AppError(
            status_code=status.HTTP_409_CONFLICT,
            code="EMAIL_ALREADY_EXISTS",
            message="An account with this email already exists.",
            field_errors={"email": "An account with this email already exists."},
        ) from exc

    return session_out


@router.get("/session", response_model=SessionOut, status_code=status.HTTP_200_OK)
def get_session(
    auth: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db),
) -> SessionOut:
    """Return the current authenticated staff user and CSRF token."""
    return SessionOut(
        user=StaffUserOut(
            id=auth.user.id,
            name=auth.user.full_name,
            email=auth.user.email,
            role=auth.user.role,
            workspace_id=auth.user.workspace_id,
            workspace_name=_workspace_name_for(db, auth.user),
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
