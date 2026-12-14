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

        # Candidate recovery locks the same application before rotating tokens.
        db.get(Application, application.id, with_for_update=True)

        now = datetime.now(timezone.utc)
        previous_token = db.scalar(
            select(ApplicationTrackingToken).where(
                ApplicationTrackingToken.application_id == application.id,
                ApplicationTrackingToken.revoked_at.is_(None),
            )
        )
        previous_digest = None
        if previous_token is not None:
            previous_digest = previous_token.token_hash
            previous_token.revoked_at = now
            db.flush()

        raw_token = generate_token()
        digest = hash_token(raw_token)
        digest = hash_token(raw_token)
        token = ApplicationTrackingToken(
            token_hash=digest,
            application_id=application.id,
            issued_at=now,
            expires_at=now + TRACKING_LIFETIME,
        )
        db.add(token)
        # Commit the usable token and claim together before contacting SMTP.
        # If this process stops before recording the result, Unknown remains
        # visible for reconciliation and is never automatically sent again.
        work.status = "Unknown"
        work_key = (work.application_id, work.kind)
        recipient = TrackingRecipient(application.email, application.reference_code)

    try:
        send_tracking_email(settings, recipient, raw_token)
    except DeliveryUnknown:
        return recipient.reference_code, "Unknown"
    except (OSError, smtplib.SMTPException, ValueError):
        delivery_status = "Failed"
    else:
        delivery_status = "Sent"

    with db.begin():
        work = db.get(ApplicationWorkItem, work_key, with_for_update=True)
        if work is None:
            return recipient.reference_code, delivery_status

        work.status = delivery_status
        if delivery_status == "Failed":
            db.get(Application, work.application_id, with_for_update=True)
            replacement = db.get(ApplicationTrackingToken, digest)

            if replacement is not None and replacement.revoked_at is None:
                db.delete(replacement)
                db.flush()

                if previous_digest is not None:
                    previous_token = db.get(
                        ApplicationTrackingToken, previous_digest
                    )
                    if previous_token is not None:
                        previous_token.revoked_at = None

    return recipient.reference_code, delivery_status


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
