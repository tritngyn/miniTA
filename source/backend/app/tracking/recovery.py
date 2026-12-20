"""Email fresh tracking links to the mailbox on the original application."""

import logging
import smtplib
from datetime import datetime, timedelta, timezone
from email.message import EmailMessage
from html import escape

from sqlalchemy import select, text
from sqlalchemy.exc import SQLAlchemyError

from app.applications.models import Application
from app.auth.security import generate_token, hash_token
from app.config import get_settings
from app.db import SessionLocal
from app.jobs.models import Job
from app.tracking.models import ApplicationTrackingToken
from app.tracking.worker import DeliveryUnknown, new_tracking_token, send_email

logger = logging.getLogger(__name__)
RECOVERY_COOLDOWN = timedelta(minutes=1)


def send_recovery_links(*, email: str | None = None, token: str | None = None) -> None:
    try:
        with SessionLocal.begin() as db:
            application_id = None
            if token is not None:
                expired_link = db.execute(
                    select(Application.id, Application.email_normalized)
                    .join(ApplicationTrackingToken)
                    .where(
                        ApplicationTrackingToken.token_hash == hash_token(token),
                        ApplicationTrackingToken.expires_at <= datetime.now(timezone.utc),
                        ApplicationTrackingToken.revoked_at.is_(None),
                    )
                ).one_or_none()
                if expired_link is None:
                    return
                application_id, email = expired_link

            # Both entry points share a mailbox cooldown across API processes.
            db.execute(
                text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
                {"key": f"minita:tracking-recovery:{email}"},
            )
            now = datetime.now(timezone.utc)
            recent = db.scalar(
                select(ApplicationTrackingToken.token_hash)
                .join(Application)
                .where(
                    Application.email_normalized == email,
                    ApplicationTrackingToken.is_recovery,
                    ApplicationTrackingToken.issued_at > now - RECOVERY_COOLDOWN,
                )
                .limit(1)
            )
            if recent is not None:
                return

            query = (
                select(Application, Job.title)
                .join(Job)
                .where(Application.email_normalized == email)
                .order_by(Application.created_at.desc(), Application.id)
            )
            if application_id is not None:
                query = query.where(Application.id == application_id)
            applications = db.execute(query).all()
            if not applications:
                return

            settings = get_settings()
            plain_links = []
            html_links = []
            for application, job_title in applications:
                raw = generate_token()
                db.add(new_tracking_token(application.id, hash_token(raw), now, is_recovery=True))
                title = (application.job_snapshot or {}).get("title") or job_title
                label = f"{title} (applied {application.created_at:%d %b %Y})"
                url = f"{settings.tracking_page_url}#token={raw}"
                plain_links.append(f"{label}\nView application: {url}")
                html_links.append(
                    f'<li>{escape(label)}<br><a href="{escape(url)}">View application</a></li>'
                )

            message = EmailMessage()
            message["From"] = settings.smtp_from
            message["To"] = applications[0][0].email
            message["Subject"] = "miniTA application tracking links"
            intro = "Open the link for the application you want to track."
            expiry = "These links expire after 72 hours."
            message.set_content("\n\n".join([intro, *plain_links, expiry]))
            message.add_alternative(
                f"<p>{intro}</p><ul>{''.join(html_links)}</ul><p>{expiry}</p>",
                subtype="html",
            )
            db.flush()
            try:
                send_email(settings, message)
            except DeliveryUnknown:
                # SMTP may already have accepted the links. Keep them usable.
                logger.warning("Tracking link recovery delivery could not be confirmed")
    except (OSError, smtplib.SMTPException, SQLAlchemyError, ValueError):
        logger.warning("Tracking link recovery could not send email")
