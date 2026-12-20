"""Send initial tracking emails from the application queue."""

import argparse
import smtplib
import ssl
import time
from contextlib import closing
from dataclasses import dataclass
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


@dataclass(frozen=True)
class TrackingRecipient:
    email: str
    reference_code: str


class DeliveryUnknown(Exception):
    """SMTP may have accepted the message without returning a reply."""


def send_email(settings: Settings, message: EmailMessage) -> None:
    with closing(smtplib.SMTP(settings.smtp_host, settings.smtp_port, timeout=10)) as smtp:
        if settings.smtp_starttls:
            smtp.starttls(context=ssl.create_default_context())
        if settings.smtp_username:
            smtp.login(settings.smtp_username, settings.smtp_password or "")
        try:
            smtp.send_message(message)
        except (
            smtplib.SMTPResponseException,
            smtplib.SMTPRecipientsRefused,
            smtplib.SMTPNotSupportedError,
        ):
            raise
        except OSError as exc:
            # The connection can break after the server accepted DATA.
            raise DeliveryUnknown from exc


def send_tracking_email(
    settings: Settings, application: TrackingRecipient, raw_token: str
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
    send_email(settings, message)


def send_recovery_challenge_email(
    settings: Settings,
    recipient: TrackingRecipient,
    challenge: str,
) -> None:
    message = EmailMessage()
    message["From"] = settings.smtp_from
    message["To"] = recipient.email
    message["Subject"] = "miniTA tracking recovery verification"
    message.set_content(
        f"Reference: {recipient.reference_code}\n\n"
        f"Verification challenge: {challenge}\n\n"
        "This challenge expires after 15 minutes."
    )
    send_email(settings, message)


def lock_tracking_application(db: Session, application_id: str) -> Application | None:
    return db.get(Application, application_id, with_for_update=True)


def active_tracking_token(db: Session, application_id: str) -> ApplicationTrackingToken | None:
    return db.scalar(
        select(ApplicationTrackingToken).where(
            ApplicationTrackingToken.application_id == application_id,
            ApplicationTrackingToken.revoked_at.is_(None),
            ~ApplicationTrackingToken.is_recovery,
        )
    )


def new_tracking_token(
    application_id: str, digest: str, issued_at: datetime, *, is_recovery: bool = False,
) -> ApplicationTrackingToken:
    return ApplicationTrackingToken(
        token_hash=digest,
        application_id=application_id,
        issued_at=issued_at,
        expires_at=issued_at + TRACKING_LIFETIME,
        is_recovery=is_recovery,
    )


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
        application_id = application.id
        lock_tracking_application(db, application_id)
        raw_token = generate_token()
        digest = hash_token(raw_token)
        initial_delivery = active_tracking_token(db, application_id) is None
        if initial_delivery:
            # An initial email has no existing link to preserve. Persist its
            # token so a lost SMTP reply cannot leave its recipient stranded.
            db.add(new_tracking_token(application_id, digest, datetime.now(timezone.utc)))

        # A crash after this commit leaves an ambiguous job out of the queue.
        work.status = "Unknown"
        work_key = (application_id, work.kind)
        recipient = TrackingRecipient(application.email, application.reference_code)

    with db.begin():
        work = db.get(ApplicationWorkItem, work_key, with_for_update=True)
        if work is None or work.status != "Unknown":
            return None

        # Recovery takes the same lock before replacing a token. Hold it
        # through SMTP and finalization so the token cannot change mid-send.
        if lock_tracking_application(db, application_id) is None:
            return None
        active_token = active_tracking_token(db, application_id)
        if initial_delivery and (
            active_token is None or active_token.token_hash != digest
        ):
            work.status = "Failed"
            return recipient.reference_code, "Failed"

        try:
            send_tracking_email(settings, recipient, raw_token)
        except DeliveryUnknown:
            return recipient.reference_code, "Unknown"
        except (OSError, smtplib.SMTPException, ValueError):
            work.status = "Failed"
            if initial_delivery:
                db.delete(active_token)
            return recipient.reference_code, "Failed"

        if not initial_delivery:
            now = datetime.now(timezone.utc)
            if active_token is not None:
                active_token.revoked_at = now
                db.flush()
            db.add(new_tracking_token(application_id, digest, now))
        work.status = "Sent"

    return recipient.reference_code, "Sent"


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--reference", help="Process only this application reference.")
    mode.add_argument("--watch", action="store_true", help="Keep processing queued emails.")
    args = parser.parse_args()
    settings = get_settings()

    while True:
        with SessionLocal() as db:
            result = process_initial_email(db, settings, args.reference)
        if result is not None:
            reference, status = result
            print(f"{reference}: {status}")
        elif not args.watch:
            print("No queued email.")
        if not args.watch:
            return
        if result is None:
            time.sleep(1)


if __name__ == "__main__":
    main()
