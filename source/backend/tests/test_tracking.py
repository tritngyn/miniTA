from datetime import datetime, timedelta, timezone
from threading import Event, Thread
from uuid import uuid4

import pytest

from app.applications.models import Application, ApplicationWorkItem
from app.auth.security import hash_token
from app.config import Settings
from app.db import SessionLocal
from app.jobs.models import Job
from app.tracking import router, worker
from app.tracking.models import ApplicationTrackingToken


@pytest.fixture
def queued_application():
    application_id = uuid4().hex
    email = f"tracking-{application_id}@example.com"
    with SessionLocal.begin() as db:
        job = db.get(Job, "job_published_01")
        db.add(Application(
            id=application_id, reference_code=application_id, job_id=job.id,
            rubric_id=job.rubric.id, full_name="Tracking Candidate",
            email=email, email_normalized=email, phone="0901234567",
            answers=[], consented_at=datetime.now(timezone.utc),
            cv_key=f"{application_id}.pdf", cv_filename="cv.pdf", cv_size=1,
        ))
        db.flush()
        db.add(ApplicationWorkItem(application_id=application_id, kind="Email"))
    yield application_id
    with SessionLocal.begin() as db:
        db.delete(db.get(Application, application_id))


def process(reference, settings=None):
    with SessionLocal() as db:
        return worker.process_initial_email(db, settings or Settings(), reference)


def test_tracking_link_and_expiry(client, monkeypatch, queued_application):
    reference = queued_application
    sent = []
    monkeypatch.setattr(worker, "send_tracking_email", lambda _, app, raw: sent.append(raw))
    assert process(reference) == (reference, "Sent")
    assert process(reference) is None
    raw = sent[0]

    with SessionLocal.begin() as db:
        token = db.get(ApplicationTrackingToken, hash_token(raw))
        assert token.expires_at - token.issued_at == timedelta(hours=72)
        expires = token.expires_at

    monkeypatch.setattr(router, "utc_now", lambda: expires - timedelta(seconds=1))
    url = "/api/public/tracking/view"
    response = client.post(url, json={"token": raw})
    assert response.status_code == 200
    assert response.headers["cache-control"] == "no-store"
    assert response.json() == {
        "referenceCode": reference,
        "fullName": "Tracking Candidate",
        "email": f"tracking-{reference}@example.com",
        "phone": "0901234567",
        "officialStatus": "Applied",
    }

    with SessionLocal.begin() as db:
        db.get(Application, reference).status = "Under Review"
    assert client.post(url, json={"token": raw}).json()["officialStatus"] == "Under Review"
    assert client.post(url, json={"token": "invalid"}).status_code == 404
    monkeypatch.setattr(router, "utc_now", lambda: expires)
    assert client.post(url, json={"token": raw}).status_code == 410


def test_smtp_failure_and_staff_permissions(client, monkeypatch, queued_application):
    reference = queued_application

    def fail_smtp(_, application, raw):
        raise ConnectionRefusedError

    monkeypatch.setattr(worker, "send_tracking_email", fail_smtp)
    assert process(reference) == (reference, "Failed")
    with SessionLocal() as db:
        assert db.get(Application, reference).status == "Applied"
        assert db.query(ApplicationTrackingToken).filter_by(application_id=reference).count() == 0

    url = f"/api/applications/{reference}/email-delivery"
    assert client.get(url).status_code == 401
    for email, expected in [
        ("hm.backend@minita.local", 403),
        ("recruiter@minita.local", 200),
    ]:
        assert client.post("/api/auth/login", json={
            "email": email, "password": "Password123!",
        }).status_code == 200
        response = client.get(url)
        assert response.status_code == expected
    assert response.json() == {"emailDeliveryStatus": "Failed"}


def test_workers_do_not_send_the_same_job(monkeypatch, queued_application):
    reference = queued_application
    started = Event()
    release = Event()
    results = []

    def send(_, application, raw):
        started.set()
        assert release.wait(timeout=5)

    monkeypatch.setattr(worker, "send_tracking_email", send)
    background = Thread(target=lambda: results.append(process(reference)))
    background.start()
    try:
        assert started.wait(timeout=5)
        assert process(reference) is None
    finally:
        release.set()
        background.join(timeout=5)
    assert results == [(reference, "Sent")]


def test_smtp_disconnect_preserves_delivered_link(client, monkeypatch, queued_application):
    reference = queued_application
    sent = []

    class DisconnectAfterData:
        def __init__(self, *args, **kwargs):
            pass

        def send_message(self, message):
            token = message.get_content().split("#token=", 1)[1].splitlines()[0]
            # A separate session must see the token while SMTP is in progress.
            with SessionLocal() as db:
                assert db.get(ApplicationTrackingToken, hash_token(token)) is not None
            sent.append(token)
            raise worker.smtplib.SMTPServerDisconnected("reply lost after DATA")

        def close(self):
            pass

    monkeypatch.setattr(worker.smtplib, "SMTP", DisconnectAfterData)
    assert process(reference) == (reference, "Unknown")
    assert process(reference) is None
    response = client.post("/api/public/tracking/view", json={"token": sent[0]})
    assert response.status_code == 200
    assert response.json()["referenceCode"] == reference


def test_commit_failure_after_smtp_preserves_token(client, monkeypatch, queued_application):
    from sqlalchemy import event

    reference = queued_application
    sent = []
    monkeypatch.setattr(worker, "send_tracking_email", lambda _, app, raw: sent.append(raw))
    with SessionLocal() as db:
        @event.listens_for(db, "before_commit")
        def fail_final_commit(session):
            if sent:
                raise RuntimeError("test: status commit interrupted")

        with pytest.raises(RuntimeError, match="status commit interrupted"):
            worker.process_initial_email(db, Settings(), reference)

    with SessionLocal() as db:
        assert db.get(ApplicationWorkItem, (reference, "Email")).status == "Unknown"
    assert process(reference) is None
    response = client.post("/api/public/tracking/view", json={"token": sent[0]})
    assert response.status_code == 200


def test_candidate_tracking_token_cannot_authorize_staff_api(
    client, monkeypatch, queued_application
):
    reference = queued_application
    sent = []

    monkeypatch.setattr(
        worker,
        "send_tracking_email",
        lambda _, app, raw: sent.append(raw),
    )

    assert process(reference) == (reference, "Sent")
    raw = sent[0]

    response = client.post(
        "/api/public/tracking/view",
        json={"token": raw},
    )

    assert response.status_code == 200
    assert response.json()["referenceCode"] == reference
    assert response.json()["officialStatus"] == "Applied"

    base = "/api/applications"
    paths = [
        base,
        f"{base}/{reference}",
        f"{base}/{reference}/cv",
        f"{base}/{reference}/status-history",
    ]

    # A tracking token is not a staff session.
    client.cookies.clear()
    client.cookies.set("minita_session", raw)

    for path in paths:
        response = client.get(path)
        assert response.status_code == 401

    response = client.patch(
        f"{base}/{reference}/status",
        headers={"X-CSRF-Token": raw},
        json={
            "expectedStatus": "Applied",
            "status": "Under Review",
            "confirmed": True,
        },
    )

    assert response.status_code == 401

    client.cookies.clear()

    with SessionLocal() as db:
        assert db.get(Application, reference).status == "Applied"

    response = client.post(
        "/api/public/tracking/view",
        json={"token": raw},
    )

    assert response.status_code == 200
    assert response.json()["officialStatus"] == "Applied"
