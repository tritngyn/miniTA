import logging
from pathlib import Path
import smtplib
from datetime import datetime, timedelta, timezone
from secrets import token_urlsafe
from typing import Annotated

from fastapi import APIRouter, BackgroundTasks, Body, Depends, Header, Response
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse
from pydantic import BaseModel, ConfigDict, Field, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.applications.models import Application, ApplicationWorkItem
from app.applications.permissions import require_application_access
from app.applications.router import email_address
from app.auth.dependencies import AuthContext, _ensure_utc, require_recruiter
from app.auth.security import generate_token, hash_token
from app.config import get_settings
from app.db import get_db
from app.errors import AppError, error_payload
from app.jobs.models import Job
from app.tracking.models import (
    ApplicationTrackingRecoveryChallenge,
    ApplicationTrackingToken,
)
from app.tracking.recovery import send_recovery_links
from app.tracking.worker import (
    DeliveryUnknown,
    TrackingRecipient,
    active_tracking_token,
    lock_tracking_application,
    new_tracking_token,
    send_recovery_challenge_email,
    send_tracking_email,
)

logger = logging.getLogger(__name__)
router = APIRouter(tags=["tracking"])
PRIVATE_HEADERS = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}
CV_PRIVATE_HEADERS = {
    **PRIVATE_HEADERS,
    "X-Content-Type-Options": "nosniff",
}

RECOVERY_CHALLENGE_LIFETIME = timedelta(minutes=15)
RECOVERY_REQUEST_MESSAGE = (
    "If the details match an application, a verification email will be sent."
)


class TrackingRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    token: str = Field(min_length=1, max_length=128)


class TrackingRecoveryRequest(BaseModel):
    referenceCode: str = Field(min_length=1, max_length=64)
    email: str = Field(min_length=1, max_length=255)


class TrackingRecoveryEmailRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")

    email: str = Field(min_length=1, max_length=255)


class TrackingRecoveryVerifyRequest(BaseModel):
    challenge: str = Field(min_length=1, max_length=128)


class TrackingJobOut(BaseModel):
    """Allowlisted public job fields visible on a candidate's application profile."""

    model_config = ConfigDict(extra="forbid")

    title: str
    department: str
    location: str
    employmentType: str
    description: str
    status: str


class TrackingCvOut(BaseModel):
    """Allowlisted CV metadata visible to the candidate (no storage paths or keys)."""

    model_config = ConfigDict(extra="forbid")

    filename: str
    sizeBytes: int


class TrackingAnswerOut(BaseModel):
    """Read-only copy of one screening answer submitted by the candidate."""

    model_config = ConfigDict(extra="forbid")

    questionId: str
    prompt: str
    answer: str


class TrackingOut(BaseModel):
    """Allowlisted candidate application profile separated from all internal review data."""

    model_config = ConfigDict(extra="forbid")

    referenceCode: str
    fullName: str
    email: str
    phone: str
    officialStatus: str
    submittedAt: datetime
    linkExpiresAt: datetime
    job: TrackingJobOut
    cv: TrackingCvOut
    answers: list[TrackingAnswerOut]


class EmailDeliveryOut(BaseModel):
    emailDeliveryStatus: str


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


def _extract_tracking_token(
    body: TrackingRequest | None,
    x_tracking_token: str | None,
) -> str:
    raw = body.token if body is not None else (x_tracking_token or "")
    raw = raw.strip()
    if not raw or len(raw) > 128:
        raise AppError(
            status_code=422,
            code="VALIDATION_ERROR",
            message="Tracking token is required.",
            field_errors={"token": "Provide a valid tracking token."},
        )
    return raw


def _resolve_tracking_token(
    db: Session,
    raw_token: str,
) -> tuple[ApplicationTrackingToken, Application, Job] | JSONResponse:
    """Validate an active, non-revoked, unexpired tracking token and return its bound application and job."""
    row = db.execute(
        select(ApplicationTrackingToken, Application, Job)
        .join(Application, Application.id == ApplicationTrackingToken.application_id)
        .join(Job, Job.id == Application.job_id)
        .where(
            ApplicationTrackingToken.token_hash == hash_token(raw_token),
            ApplicationTrackingToken.revoked_at.is_(None),
        )
    ).one_or_none()
    if row is None:
        return JSONResponse(
            status_code=404,
            headers=PRIVATE_HEADERS,
            content=error_payload("INVALID_TRACKING_LINK", "This tracking link is invalid."),
        )

    token, application, job = row
    if _ensure_utc(token.expires_at) <= utc_now():
        return JSONResponse(
            status_code=410,
            headers=PRIVATE_HEADERS,
            content=error_payload("TRACKING_LINK_EXPIRED", "This tracking link has expired."),
        )

    return token, application, job


def _safe_download_filename(raw_filename: str | None) -> str:
    cleaned = (
        (raw_filename or "cv.pdf")
        .replace("\\", "/")
        .rsplit("/", 1)[-1]
        .replace("\r", "")
        .replace("\n", "")
        .replace("\x00", "")
        .strip()
    )
    return cleaned or "cv.pdf"


def _candidate_job_payload(application: Application, job: Job) -> TrackingJobOut:
    """Prefer immutable submission-time snapshot; fall back to linked Job for legacy applications."""
    snapshot = application.job_snapshot if isinstance(application.job_snapshot, dict) else {}
    return TrackingJobOut(
        title=str(snapshot.get("title") or job.title),
        department=str(snapshot.get("department") or job.department),
        location=str(snapshot.get("location") or job.location),
        employmentType=str(snapshot.get("employmentType") or job.employment_type),
        description=str(snapshot.get("description") or job.description),
        status=job.status,
    )


@router.post("/api/public/tracking/view", response_model=TrackingOut)
def view_tracking(
    response: Response,
    db: Annotated[Session, Depends(get_db)],
    body: TrackingRequest | None = Body(default=None),
    x_tracking_token: Annotated[str | None, Header(alias="X-Tracking-Token")] = None,
) -> TrackingOut | JSONResponse:
    raw_token = _extract_tracking_token(body, x_tracking_token)
    resolved = _resolve_tracking_token(db, raw_token)
    if isinstance(resolved, JSONResponse):
        return resolved

    token, application, job = resolved
    answers = [
        TrackingAnswerOut(
            questionId=str(item.get("questionId", "")),
            prompt=str(item.get("prompt", "")),
            answer=str(item.get("answer", "")),
        )
        for item in (application.answers or [])
        if isinstance(item, dict)
    ]

    response.headers.update(PRIVATE_HEADERS)
    return TrackingOut(
        referenceCode=application.reference_code,
        fullName=application.full_name,
        email=application.email,
        phone=application.phone,
        officialStatus=application.status,
        submittedAt=application.created_at,
        linkExpiresAt=token.expires_at,
        job=_candidate_job_payload(application, job),
        cv=TrackingCvOut(
            filename=_safe_download_filename(application.cv_filename),
            sizeBytes=application.cv_size,
        ),
        answers=answers,
    )


@router.post("/api/public/tracking/cv", response_model=None)
def download_tracking_cv(
    db: Annotated[Session, Depends(get_db)],
    body: TrackingRequest | None = Body(default=None),
    x_tracking_token: Annotated[str | None, Header(alias="X-Tracking-Token")] = None,
) -> FileResponse | JSONResponse:
    """Download the PDF CV belonging exclusively to the application bound to the tracking token."""
    raw_token = _extract_tracking_token(body, x_tracking_token)
    resolved = _resolve_tracking_token(db, raw_token)
    if isinstance(resolved, JSONResponse):
        return resolved

    _, application, _ = resolved
    try:
        storage_dir = Path(get_settings().cv_storage_dir).resolve()
        cv_path = (storage_dir / application.cv_key).resolve()
        if cv_path.parent != storage_dir or not cv_path.is_file():
            return JSONResponse(
                status_code=404,
                headers=PRIVATE_HEADERS,
                content=error_payload(
                    "CV_NOT_FOUND",
                    "The submitted CV file is currently unavailable.",
                ),
            )
    except (OSError, RuntimeError):
        return JSONResponse(
            status_code=404,
            headers=PRIVATE_HEADERS,
            content=error_payload(
                "CV_NOT_FOUND",
                "The submitted CV file is currently unavailable.",
            ),
        )

    return FileResponse(
        path=cv_path,
        media_type="application/pdf",
        filename=_safe_download_filename(application.cv_filename),
        content_disposition_type="attachment",
        headers=CV_PRIVATE_HEADERS,
    )


@router.post("/api/public/tracking/recovery/send", status_code=202)
def send_tracking_recovery(
    body: TrackingRequest | TrackingRecoveryEmailRequest,
    response: Response,
    background_tasks: BackgroundTasks,
) -> dict[str, str]:
    response.headers.update(PRIVATE_HEADERS)
    if isinstance(body, TrackingRequest):
        background_tasks.add_task(send_recovery_links, token=body.token.strip())
    else:
        try:
            email = email_address.validate_python(body.email.strip()).casefold()
        except ValidationError:
            email = None
        if email:
            background_tasks.add_task(send_recovery_links, email=email)
    return {"message": "If we find a matching application, we'll send tracking links to its email address."}


@router.post("/api/public/tracking/recovery/request", status_code=202)
def request_tracking_recovery(
    body: TrackingRecoveryRequest,
    response: Response,
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, str]:
    response.headers.update(PRIVATE_HEADERS)
    result = {"message": RECOVERY_REQUEST_MESSAGE}

    try:
        normalized_email = email_address.validate_python(body.email.strip()).casefold()
    except ValidationError:
        return result

    with db.begin():
        application = db.scalar(
            select(Application).where(
                Application.reference_code == body.referenceCode.strip(),
                Application.email_normalized == normalized_email,
            )
        )
        if application is None:
            return result

        challenge = generate_token()
        now = utc_now()
        db.add(
            ApplicationTrackingRecoveryChallenge(
                token_hash=hash_token(challenge),
                application_id=application.id,
                issued_at=now,
                expires_at=now + RECOVERY_CHALLENGE_LIFETIME,
            )
        )
        recipient = TrackingRecipient(
            email=application.email,
            reference_code=application.reference_code,
        )

    try:
        send_recovery_challenge_email(get_settings(), recipient, challenge)
    except DeliveryUnknown:
        logger.warning("Tracking recovery email delivery is unknown")
    except (OSError, smtplib.SMTPException, ValueError):
        logger.warning("Tracking recovery email could not be sent")

    return result


@router.post("/api/public/tracking/recovery/verify", response_model=None)
def verify_tracking_recovery(
    body: TrackingRecoveryVerifyRequest,
    response: Response,
    db: Annotated[Session, Depends(get_db)],
) -> dict[str, str] | JSONResponse:
    response.headers.update(PRIVATE_HEADERS)
    challenge_hash = hash_token(body.challenge.strip())
    delivery_unknown = False

    try:
        with db.begin():
            challenge = db.get(
                ApplicationTrackingRecoveryChallenge,
                challenge_hash,
                with_for_update=True,
            )
            if (
                challenge is None
                or challenge.used_at is not None
                or challenge.expires_at <= utc_now()
            ):
                return JSONResponse(
                    status_code=400,
                    headers=PRIVATE_HEADERS,
                    content=error_payload(
                        "INVALID_RECOVERY_CHALLENGE",
                        "This verification challenge is invalid, expired, or already used.",
                    ),
                )

            application = lock_tracking_application(db, challenge.application_id)
            if application is None or challenge.expires_at <= utc_now():
                return JSONResponse(
                    status_code=400,
                    headers=PRIVATE_HEADERS,
                    content=error_payload(
                        "INVALID_RECOVERY_CHALLENGE",
                        "This verification challenge is invalid, expired, or already used.",
                    ),
                )

            now = utc_now()
            active_token = active_tracking_token(db, application.id)
            if active_token is not None:
                active_token.revoked_at = now
                db.flush()

            raw_token = generate_token()
            db.add(new_tracking_token(application.id, hash_token(raw_token), now))
            challenge.used_at = now
            db.flush()

            recipient = TrackingRecipient(
                email=application.email,
                reference_code=application.reference_code,
            )
            try:
                send_tracking_email(get_settings(), recipient, raw_token)
            except DeliveryUnknown:
                delivery_unknown = True

    except (OSError, smtplib.SMTPException, ValueError):
        logger.warning("Replacement tracking email could not be sent")
        return JSONResponse(
            status_code=503,
            headers=PRIVATE_HEADERS,
            content=error_payload(
                "TRACKING_EMAIL_UNAVAILABLE",
                "The tracking email could not be sent. Please try again.",
            ),
        )

    if delivery_unknown:
        return JSONResponse(
            status_code=202,
            headers=PRIVATE_HEADERS,
            content={
                "message": (
                    "Your new link was issued, but email delivery could not be "
                    "confirmed. Please check your inbox."
                ),
            },
        )

    return {"message": "Your new tracking link has been sent."}


@router.get(
    "/api/applications/{application_id}/email-delivery",
    response_model=EmailDeliveryOut,
)
def get_email_delivery(
    application_id: str,
    auth: Annotated[AuthContext, Depends(require_recruiter)],
    db: Annotated[Session, Depends(get_db)],
) -> EmailDeliveryOut:
    require_application_access(db, auth, application_id)
    work = db.get(ApplicationWorkItem, (application_id, "Email"))
    if work is None:
        raise AppError(404, "APPLICATION_NOT_FOUND", "Application email work was not found.")
    return EmailDeliveryOut(emailDeliveryStatus=work.status)

@router.post(
    "/api/applications/{application_id}/email-delivery/resend",
    response_model=EmailDeliveryOut,
    status_code=202,
)
def resend_tracking_email(
    application_id: str,
    auth: Annotated[AuthContext, Depends(require_recruiter)],
    db: Annotated[Session, Depends(get_db)],
) -> EmailDeliveryOut:
    require_application_access(db, auth, application_id)
    work = db.get(
        ApplicationWorkItem,
        (application_id, "Email"),
        with_for_update=True,
    )
    if work is None:
        raise AppError(
            404,
            "APPLICATION_NOT_FOUND",
            "Application email work was not found.",
        )

    if work.status == "Unknown":
        raise AppError(
            409,
            "EMAIL_RESEND_NOT_ALLOWED",
            "Delivery could not be confirmed. Ask the candidate to use tracking recovery.",
        )

    if work.status != "Failed":
        raise AppError(
            409,
            "EMAIL_RESEND_NOT_ALLOWED",
            "Only failed tracking emails can be queued again.",
        )

    work.status = "Queued"
    db.commit()
    return EmailDeliveryOut(emailDeliveryStatus="Queued")

@router.get("/api/public/tracking", response_class=HTMLResponse, include_in_schema=False)
def tracking_page() -> HTMLResponse:
    """Provide a local landing page until the Candidate frontend is connected."""
    nonce = token_urlsafe(16)
    return HTMLResponse(
        f"""<!doctype html>
<html lang="en">
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>miniTA application tracking</title>
<main>
  <h1>Application tracking</h1>
  <p id="status" role="status">Loading application status…</p>
</main>
<script nonce="{nonce}">
const status = document.getElementById("status");
const token = new URLSearchParams(location.hash.slice(1)).get("token");
if (token) {{
  fetch("/api/public/tracking/view", {{
    method: "POST",
    headers: {{ "Content-Type": "application/json" }},
    body: JSON.stringify({{ token }})
  }}).then(async response => {{
    const data = await response.json();
    status.textContent = response.ok
      ? (data.job ? data.job.title + " · " : "") + data.referenceCode + " · " + data.officialStatus
      : data.message;
  }}).catch(() => {{ status.textContent = "Application tracking is unavailable."; }});
}} else {{
  status.textContent = "Open the tracking link from your email.";
}}
</script>
</html>""",
        headers={
            **PRIVATE_HEADERS,
            "Content-Security-Policy": (
                f"default-src 'none'; script-src 'nonce-{nonce}'; connect-src 'self'; "
                "base-uri 'none'; frame-ancestors 'none'"
            ),
        },
    )
