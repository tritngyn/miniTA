from datetime import datetime, timezone
from secrets import token_urlsafe
from typing import Annotated

from fastapi import APIRouter, Depends, Response
from fastapi.responses import HTMLResponse, JSONResponse
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.applications.models import Application, ApplicationWorkItem
from app.auth.dependencies import AuthContext, require_recruiter
from app.auth.security import hash_token
from app.db import get_db
from app.errors import AppError, error_payload
from app.tracking.models import ApplicationTrackingToken

router = APIRouter(tags=["tracking"])
PRIVATE_HEADERS = {"Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}


class TrackingRequest(BaseModel):
    token: str = Field(min_length=1, max_length=128)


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
