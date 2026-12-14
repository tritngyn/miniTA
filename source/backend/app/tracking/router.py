import logging
import smtplib
from datetime import datetime, timedelta, timezone
from secrets import token_urlsafe
from typing import Annotated

from fastapi import APIRouter, Depends, Response
from fastapi.responses import HTMLResponse, JSONResponse
from pydantic import BaseModel, Field, ValidationError
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.applications.models import Application, ApplicationWorkItem
from app.applications.router import email_address
from app.auth.dependencies import AuthContext, require_recruiter
from app.auth.security import generate_token, hash_token
from app.config import get_settings
from app.db import get_db
from app.errors import AppError, error_payload
from app.tracking.models import (
    ApplicationTrackingRecoveryChallenge,
    ApplicationTrackingToken,
)
from app.tracking.worker import (
    TRACKING_LIFETIME,
    DeliveryUnknown,
    TrackingRecipient,
    send_recovery_challenge_email,
    send_tracking_email,
)

logger = logging.getLogger(__name__)
router = APIRouter(tags=["tracking"])
PRIVATE_HEADERS = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}

RECOVERY_CHALLENGE_LIFETIME = timedelta(minutes=15)
RECOVERY_REQUEST_MESSAGE = (
    "If the details match an application, a verification email will be sent."
)


class TrackingRequest(BaseModel):
    token: str = Field(min_length=1, max_length=128)


class TrackingRecoveryRequest(BaseModel):
    referenceCode: str = Field(min_length=1, max_length=64)
    email: str = Field(min_length=1, max_length=255)

class TrackingRecoveryVerifyRequest(BaseModel):
    challenge: str = Field(min_length=1, max_length=128)

class TrackingOut(BaseModel):
    referenceCode: str
    fullName: str
    email: str
    phone: str
    officialStatus: str


class EmailDeliveryOut(BaseModel):
    emailDeliveryStatus: str


def utc_now() -> datetime:
    return datetime.now(timezone.utc)


@router.post("/api/public/tracking/view", response_model=TrackingOut)
def view_tracking(
    body: TrackingRequest,
    response: Response,
    db: Annotated[Session, Depends(get_db)],
) -> TrackingOut | JSONResponse:
    row = db.execute(
        select(ApplicationTrackingToken, Application)
        .join(Application, Application.id == ApplicationTrackingToken.application_id)
        .where(
            ApplicationTrackingToken.token_hash == hash_token(body.token),
            ApplicationTrackingToken.revoked_at.is_(None),
        )
    ).one_or_none()
    if row is None:
        return JSONResponse(
            status_code=404, headers=PRIVATE_HEADERS,
            content=error_payload("INVALID_TRACKING_LINK", "This tracking link is invalid."),
        )

    token, application = row
    if token.expires_at <= utc_now():
        return JSONResponse(
            status_code=410, headers=PRIVATE_HEADERS,
            content=error_payload("TRACKING_LINK_EXPIRED", "This tracking link has expired."),
        )

    response.headers.update(PRIVATE_HEADERS)
    return TrackingOut(
        referenceCode=application.reference_code,
        fullName=application.full_name,
        email=application.email,
        phone=application.phone,
        officialStatus=application.status,
    )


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

            application = db.get(
                Application,
                challenge.application_id,
                with_for_update=True,
            )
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
            active_token = db.scalar(
                select(ApplicationTrackingToken).where(
                    ApplicationTrackingToken.application_id == application.id,
                    ApplicationTrackingToken.revoked_at.is_(None),
                )
            )
            if active_token is not None:
                active_token.revoked_at = now
                db.flush()

            raw_token = generate_token()
            db.add(
                ApplicationTrackingToken(
                    token_hash=hash_token(raw_token),
                    application_id=application.id,
                    issued_at=now,
                    expires_at=now + TRACKING_LIFETIME,
                )
            )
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
    _: Annotated[AuthContext, Depends(require_recruiter)],
    db: Annotated[Session, Depends(get_db)],
) -> EmailDeliveryOut:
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
    _: Annotated[AuthContext, Depends(require_recruiter)],
    db: Annotated[Session, Depends(get_db)],
) -> EmailDeliveryOut:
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
      ? data.referenceCode + " · " + data.officialStatus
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
