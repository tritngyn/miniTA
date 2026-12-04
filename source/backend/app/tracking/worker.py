"""Send one initial tracking email from the F04 queue."""

import argparse
import smtplib
import ssl
from contextlib import closing
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.applications.models import Application, ApplicationWorkItem
from app.auth.security import generate_token, hash_token
from app.config import Settings, get_settings
from app.db import SessionLocal
from app.tracking.models import ApplicationTrackingToken

TRACKING_LIFETIME = timedelta(hours=72)


def send_tracking_email(
    settings: Settings, application: Application, raw_token: str
) -> None:
    link = f"{settings.tracking_page_url}#token={raw_token}"
    message = EmailMessage()
    message["From"] = settings.smtp_from
    message["To"] = application.email
    message["Subject"] = "miniTA application tracking"
    message.set_content(
        f"Reference: {application.reference_code}\n\n"
        f"Track your application here: {link}\n\n"
        "This link expires after 72 hours.\n"
    )
    with closing(smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10)) as smtp:
        if settings.smtp_starttls:
            smtp.starttls(context=ssl.create_default_context())
        if settings.smtp_username:
            smtp.login(settings.smtp_username, settings.smtp_password or "")
        smtp.send_message(message)


def process_initial_email(
    db: Session, settings: Settings, reference_code: str | None = None
) -> tuple[str, str] | None:
    query = (
        select(ApplicationWorkItem, Application)
        .join(Application, Application.id == ApplicationWorkItem.application_id)
        .where(ApplicationWorkItem.kind == "Email", ApplicationWorkItem.status == "Queued")
        .order_by(ApplicationWorkItem.created_at, ApplicationWorkItem.application_id)
        .limit(1)
        .with_for_update(of=ApplicationWorkItem, skip_locked=True)
    )
    if reference_code:
        query = query.where(Application.reference_code == reference_code)

    with db.begin():
        row = db.execute(query).one_or_none()
        if row is None:
            return None
        work, application = row
        raw_token = generate_token()
        now = datetime.now(timezone.utc)
        token = ApplicationTrackingToken(
            token_hash=hash_token(raw_token),
            application_id=application.id,
            issued_at=now,
            expires_at=now + TRACKING_LIFETIME,
        )
        db.add(token)
        db.flush()
        try:
            send_tracking_email(settings, application, raw_token)
        except (OSError, smtplib.SMTPException, ValueError):
            db.delete(token)
            work.status = "Failed"
        else:
            work.status = "Sent"
        return application.reference_code, work.status


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--reference", help="Process only this application reference.")
    args = parser.parse_args()
    with SessionLocal() as db:
        result = process_initial_email(db, get_settings(), args.reference)
    if result is None:
        print("No queued email.")
    else:
        reference, status = result
        print(f"{reference}: {status}")


if __name__ == "__main__":
    main()
