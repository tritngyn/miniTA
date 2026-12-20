from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
import re
from threading import Barrier, Event, Thread
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient

from app.applications.models import Application, ApplicationWorkItem
from app.auth.security import hash_token
from app.config import Settings
from app.db import SessionLocal
from app.jobs.models import Job
from app.tracking import recovery, router, worker
from app.tracking.models import (
    ApplicationTrackingRecoveryChallenge,
    ApplicationTrackingToken,
)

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
    body = response.json()
    assert set(body.keys()) == {
        "referenceCode",
        "fullName",
        "email",
        "phone",
        "officialStatus",
        "submittedAt",
        "linkExpiresAt",
        "job",
        "cv",
        "answers",
    }
    assert body["referenceCode"] == reference
    assert body["fullName"] == "Tracking Candidate"
    assert body["email"] == f"tracking-{reference}@example.com"
    assert body["phone"] == "0901234567"
    assert body["officialStatus"] == "Applied"
    assert body["job"]["title"] == "Backend Engineer (Python / FastAPI)"
    assert body["cv"] == {"filename": "cv.pdf", "sizeBytes": 1}
    assert body["answers"] == []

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

RECOVERY_REQUEST_URL = "/api/public/tracking/recovery/request"
RECOVERY_VERIFY_URL = "/api/public/tracking/recovery/verify"
TRACKING_VIEW_URL = "/api/public/tracking/view"
RECOVERY_SEND_URL = "/api/public/tracking/recovery/send"


def recovery_email_tokens(message):
    return re.findall(r"#token=([\w-]+)", message.get_body(preferencelist=("plain",)).get_content())


def test_expired_link_sends_only_its_application(client, monkeypatch, queued_application):
    messages = []
    monkeypatch.setattr(recovery, "send_email", lambda _, message: messages.append(message))
    now = datetime.now(timezone.utc)
    with SessionLocal.begin() as db:
        db.add(worker.new_tracking_token(
            queued_application, hash_token("expired-fixture"), now - timedelta(hours=73),
        ))
    response = client.post(RECOVERY_SEND_URL, json={"token": "expired-fixture"})
    assert response.status_code == 202
    assert response.headers["cache-control"] == "no-store"
    assert messages[0]["To"] == f"tracking-{queued_application}@example.com"
    token, = recovery_email_tokens(messages[0])
    assert client.post(TRACKING_VIEW_URL, json={"token": token}).json()["referenceCode"] == queued_application
    assert client.post(TRACKING_VIEW_URL, json={"token": "expired-fixture"}).status_code == 410
    for payload in [
        {"token": "expired-fixture"},
        {"token": "unknown-fixture"},
        {"token": token},
        {"email": str(messages[0]["To"])},
    ]:
        reply = client.post(RECOVERY_SEND_URL, json=payload)
        assert (reply.status_code, reply.json()) == (202, response.json())
    assert len(messages) == 1


def test_email_recovers_multiple_jobs_and_preserves_existing_links(client, monkeypatch, queued_application):
    messages = []
    monkeypatch.setattr(recovery, "send_email", lambda _, message: messages.append(message))
    other_id = uuid4().hex
    email = f"tracking-{queued_application}@example.com"
    now = datetime.now(timezone.utc)
    with SessionLocal.begin() as db:
        db.add(Application(
            id=other_id, reference_code=other_id, job_id="job_draft_01",
            rubric_id="rubric_draft_01", full_name="Tracking Candidate",
            email=email, email_normalized=email, phone="0901234567",
            answers=[], consented_at=now, cv_key=f"{other_id}.pdf",
            cv_filename="cv.pdf", cv_size=1, status="Rejected",
        ))
        db.add(worker.new_tracking_token(queued_application, hash_token("existing-fixture"), now))
    try:
        matched = client.post(RECOVERY_SEND_URL, json={"email": f" {email.upper()} "})
        unmatched = client.post(RECOVERY_SEND_URL, json={"email": "unmatched@example.com"})
        assert matched.status_code == unmatched.status_code == 202
        assert matched.json() == unmatched.json()
        message, = messages
        assert message["To"] == email
        tokens = recovery_email_tokens(message)
        assert len(tokens) == 2
        profiles = [client.post(TRACKING_VIEW_URL, json={"token": token}).json() for token in tokens]
        assert {profile["referenceCode"]: profile["officialStatus"] for profile in profiles} == {
            queued_application: "Applied", other_id: "Rejected",
        }
        html = message.get_body(preferencelist=("html",)).get_content()
        assert html.count(">View application</a>") == 2
        assert all(profile["job"]["title"] in html for profile in profiles)
        assert client.post(TRACKING_VIEW_URL, json={"token": "existing-fixture"}).status_code == 200
    finally:
        with SessionLocal.begin() as db:
            db.delete(db.get(Application, other_id))


@pytest.fixture
def recovery_case(client, monkeypatch, queued_application):
    reference = queued_application
    email = f"tracking-{reference}@example.com"
    initial_tokens = []
    challenges = []

    def capture_initial_link(_, recipient, token):
        initial_tokens.append(token)

    def capture_challenge(_, recipient, challenge):
        assert recipient.email == email
        assert recipient.reference_code == reference
        challenges.append(challenge)

    monkeypatch.setattr(worker, "send_tracking_email", capture_initial_link)
    assert process(reference) == (reference, "Sent")
    assert len(initial_tokens) == 1

    monkeypatch.setattr(
        router, "send_recovery_challenge_email", capture_challenge
    )
    response = client.post(
        RECOVERY_REQUEST_URL,
        json={"referenceCode": reference, "email": email},
    )
    assert response.status_code == 202, response.text
    assert len(challenges) == 1

    old_token = initial_tokens[0]
    response = client.post(TRACKING_VIEW_URL, json={"token": old_token})
    assert response.status_code == 200, response.text

    return reference, old_token, challenges[0]


def test_recovery_replaces_tracking_link(client, monkeypatch, recovery_case):
    reference, old_token, challenge = recovery_case
    sent = []

    def capture_replacement(_, recipient, token):
        assert recipient.email == f"tracking-{reference}@example.com"
        assert recipient.reference_code == reference
        sent.append(token)

    monkeypatch.setattr(router, "send_tracking_email", capture_replacement)

    response = client.post(RECOVERY_VERIFY_URL, json={"challenge": challenge})
    assert response.status_code == 200, response.text
    assert len(sent) == 1

    new_link = client.post(TRACKING_VIEW_URL, json={"token": sent[0]})
    assert new_link.status_code == 200, new_link.text
    assert new_link.json()["referenceCode"] == reference
    assert new_link.json()["officialStatus"] == "Applied"

    old_link = client.post(TRACKING_VIEW_URL, json={"token": old_token})
    assert old_link.status_code == 404
    assert old_link.json()["code"] == "INVALID_TRACKING_LINK"


def test_recovery_challenge_cannot_be_reused(client, monkeypatch, recovery_case):
    _, _, challenge = recovery_case
    sent = []
    monkeypatch.setattr(
        router, "send_tracking_email", lambda _, recipient, token: sent.append(token)
    )

    first = client.post(RECOVERY_VERIFY_URL, json={"challenge": challenge})
    assert first.status_code == 200, first.text

    second = client.post(RECOVERY_VERIFY_URL, json={"challenge": challenge})
    assert second.status_code == 400
    assert second.json()["code"] == "INVALID_RECOVERY_CHALLENGE"
    assert len(sent) == 1


def test_recovery_challenge_expires_at_deadline(client, monkeypatch, recovery_case):
    _, old_token, challenge = recovery_case
    sent = []
    monkeypatch.setattr(
        router, "send_tracking_email", lambda _, recipient, token: sent.append(token)
    )

    with SessionLocal() as db:
        saved = db.get(ApplicationTrackingRecoveryChallenge, hash_token(challenge))
        assert saved is not None
        expires_at = saved.expires_at

    # Move the test clock to the exact expiry time without waiting.
    monkeypatch.setattr(router, "utc_now", lambda: expires_at)

    response = client.post(RECOVERY_VERIFY_URL, json={"challenge": challenge})
    assert response.status_code == 400
    assert response.json()["code"] == "INVALID_RECOVERY_CHALLENGE"
    assert sent == []

    old_link = client.post(TRACKING_VIEW_URL, json={"token": old_token})
    assert old_link.status_code == 200, old_link.text


def test_recovery_smtp_failure_preserves_link_and_allows_retry(
    client, monkeypatch, recovery_case
):
    reference, old_token, challenge = recovery_case

    def fail_smtp(_, recipient, token):
        raise ConnectionRefusedError("test: SMTP unavailable")

    monkeypatch.setattr(router, "send_tracking_email", fail_smtp)

    failed = client.post(RECOVERY_VERIFY_URL, json={"challenge": challenge})
    assert failed.status_code == 503, failed.text
    assert failed.json()["code"] == "TRACKING_EMAIL_UNAVAILABLE"

    old_link = client.post(TRACKING_VIEW_URL, json={"token": old_token})
    assert old_link.status_code == 200, old_link.text

    with SessionLocal() as db:
        saved = db.get(ApplicationTrackingRecoveryChallenge, hash_token(challenge))
        assert saved is not None
        assert saved.used_at is None

    sent = []
    monkeypatch.setattr(
        router, "send_tracking_email", lambda _, recipient, token: sent.append(token)
    )

    retried = client.post(RECOVERY_VERIFY_URL, json={"challenge": challenge})
    assert retried.status_code == 200, retried.text
    assert len(sent) == 1

    new_link = client.post(TRACKING_VIEW_URL, json={"token": sent[0]})
    assert new_link.status_code == 200, new_link.text
    assert new_link.json()["referenceCode"] == reference

    old_link = client.post(TRACKING_VIEW_URL, json={"token": old_token})
    assert old_link.status_code == 404


def test_recruiter_can_retry_failed_tracking_email(
    client, monkeypatch, queued_application
):
    reference = queued_application
    delivery_url = f"/api/applications/{reference}/email-delivery"
    resend_url = f"{delivery_url}/resend"

    def fail_smtp(_, recipient, token):
        raise ConnectionRefusedError("test: SMTP unavailable")

    monkeypatch.setattr(worker, "send_tracking_email", fail_smtp)
    assert process(reference) == (reference, "Failed")

    assert client.post(resend_url).status_code == 401

    login = client.post(
        "/api/auth/login",
        json={
            "email": "recruiter@minita.local",
            "password": "Password123!",
        },
    )
    assert login.status_code == 200, login.text
    headers = {"X-CSRF-Token": login.json()["csrfToken"]}

    assert client.post(resend_url).status_code == 403

    queued = client.post(resend_url, headers=headers)
    assert queued.status_code == 202, queued.text
    assert queued.json() == {"emailDeliveryStatus": "Queued"}
    assert client.get(delivery_url).json() == {"emailDeliveryStatus": "Queued"}

    duplicate = client.post(resend_url, headers=headers)
    assert duplicate.status_code == 409
    assert duplicate.json()["code"] == "EMAIL_RESEND_NOT_ALLOWED"

    sent = []

    def capture_email(_, recipient, token):
        assert recipient.email == f"tracking-{reference}@example.com"
        sent.append(token)

    monkeypatch.setattr(worker, "send_tracking_email", capture_email)
    assert process(reference) == (reference, "Sent")
    assert process(reference) is None
    assert len(sent) == 1
    assert client.get(delivery_url).json() == {"emailDeliveryStatus": "Sent"}

    tracking = client.post(
        "/api/public/tracking/view",
        json={"token": sent[0]},
    )
    assert tracking.status_code == 200, tracking.text
    assert tracking.json()["referenceCode"] == reference
    assert tracking.json()["officialStatus"] == "Applied"

@pytest.mark.parametrize("smtp_fails_first", [False, True])
def test_recruiter_resend_replaces_existing_recovery_link(
    client, monkeypatch, queued_application, smtp_fails_first
):
    reference = queued_application
    email = f"tracking-{reference}@example.com"
    resend_url = f"/api/applications/{reference}/email-delivery/resend"
    challenges = []
    recovery_tokens = []
    resend_tokens = []

    def fail_smtp(_, recipient, token):
        raise ConnectionRefusedError("test: initial SMTP failure")

    monkeypatch.setattr(worker, "send_tracking_email", fail_smtp)
    assert process(reference) == (reference, "Failed")

    monkeypatch.setattr(
        router,
        "send_recovery_challenge_email",
        lambda _, recipient, challenge: challenges.append(challenge),
    )
    requested = client.post(
        RECOVERY_REQUEST_URL,
        json={"referenceCode": reference, "email": email},
    )
    assert requested.status_code == 202, requested.text
    assert len(challenges) == 1

    monkeypatch.setattr(
        router,
        "send_tracking_email",
        lambda _, recipient, token: recovery_tokens.append(token),
    )
    verified = client.post(
        RECOVERY_VERIFY_URL, json={"challenge": challenges[0]}
    )
    assert verified.status_code == 200, verified.text
    assert len(recovery_tokens) == 1
    recovery_token = recovery_tokens[0]

    before = client.post(TRACKING_VIEW_URL, json={"token": recovery_token})
    assert before.status_code == 200, before.text

    login = client.post(
        "/api/auth/login",
        json={"email": "recruiter@minita.local", "password": "Password123!"},
    )
    assert login.status_code == 200, login.text
    queued = client.post(
        resend_url, headers={"X-CSRF-Token": login.json()["csrfToken"]}
    )
    assert queued.status_code == 202, queued.text
    assert queued.json() == {"emailDeliveryStatus": "Queued"}

    with SessionLocal() as db:
        work = db.get(ApplicationWorkItem, (reference, "Email"))
        assert work is not None
        assert work.status == "Queued"

    if smtp_fails_first:
        monkeypatch.setattr(worker, "send_tracking_email", fail_smtp)
        assert process(reference) == (reference, "Failed")

        delivery = client.get(f"/api/applications/{reference}/email-delivery")
        assert delivery.status_code == 200, delivery.text
        assert delivery.json() == {"emailDeliveryStatus": "Failed"}

        still_valid = client.post(
            TRACKING_VIEW_URL, json={"token": recovery_token}
        )
        assert still_valid.status_code == 200, still_valid.text
        assert still_valid.json()["referenceCode"] == reference
        assert still_valid.json()["officialStatus"] == "Applied"

        retry = client.post(
            resend_url, headers={"X-CSRF-Token": login.json()["csrfToken"]}
        )
        assert retry.status_code == 202, retry.text
        assert retry.json() == {"emailDeliveryStatus": "Queued"}

    monkeypatch.setattr(
        worker,
        "send_tracking_email",
        lambda _, recipient, token: resend_tokens.append(token),
    )
    assert process(reference) == (reference, "Sent")
    assert len(resend_tokens) == 1

    old_link = client.post(TRACKING_VIEW_URL, json={"token": recovery_token})
    assert old_link.status_code == 404
    assert old_link.json()["code"] == "INVALID_TRACKING_LINK"

    new_link = client.post(TRACKING_VIEW_URL, json={"token": resend_tokens[0]})
    assert new_link.status_code == 200, new_link.text
    assert new_link.json()["referenceCode"] == reference
    assert new_link.json()["officialStatus"] == "Applied"

def test_recruiter_cannot_resend_in_other_workspace(client, queued_application):
    from sqlalchemy import delete, select

    from app.auth.models import StaffSession
    from app.jobs.models import StaffUser, Workspace

    application_id = queued_application
    work_key = (application_id, "Email")
    resend_url = f"/api/applications/{application_id}/email-delivery/resend"
    tag = uuid4().hex[:8]
    email = f"resend-{tag}@acme.test"
    password = "Password123!"
    recruiter_id = None
    workspace_id = None

    with SessionLocal.begin() as db:
        application = db.get(Application, application_id)
        assert application is not None
        job = db.get(Job, application.job_id)
        assert job is not None
        application_workspace_id = job.workspace_id
        assert application_workspace_id is not None

        work = db.get(ApplicationWorkItem, work_key)
        assert work is not None
        work.status = "Failed"

    try:
        with TestClient(client.app) as other_client:
            signed = other_client.post(
                "/api/auth/signup",
                json={
                    "fullName": "Resend Test Recruiter",
                    "email": email,
                    "password": password,
                    "workspaceName": f"Resend Test {tag}",
                },
            )
            assert signed.status_code == 201, signed.text

            with SessionLocal() as db:
                recruiter = db.scalar(select(StaffUser).where(StaffUser.email == email))
                assert recruiter is not None
                recruiter_id = recruiter.id
                workspace_id = recruiter.workspace_id

            assert signed.json()["user"]["role"] == "Recruiter"
            assert workspace_id is not None
            assert workspace_id != application_workspace_id

            login = other_client.post(
                "/api/auth/login",
                json={"email": email, "password": password},
            )
            assert login.status_code == 200, login.text

            response = other_client.post(
                resend_url,
                headers={"X-CSRF-Token": login.json()["csrfToken"]},
            )
            assert response.status_code == 404, response.text

        with SessionLocal() as db:
            work = db.get(ApplicationWorkItem, work_key)
            assert work is not None
            assert work.status == "Failed"
    finally:
        if recruiter_id is not None and workspace_id is not None:
            with SessionLocal.begin() as db:
                db.execute(delete(StaffSession).where(StaffSession.user_id == recruiter_id))
                db.execute(delete(StaffUser).where(StaffUser.id == recruiter_id))
                db.execute(delete(Workspace).where(Workspace.id == workspace_id))

def test_concurrent_recruiter_resend_queues_only_once(
    client, monkeypatch, queued_application
):
    reference = queued_application
    delivery_url = f"/api/applications/{reference}/email-delivery"
    resend_url = f"{delivery_url}/resend"

    def fail_smtp(_, recipient, token):
        raise ConnectionRefusedError("test: initial SMTP unavailable")

    monkeypatch.setattr(worker, "send_tracking_email", fail_smtp)
    assert process(reference) == (reference, "Failed")

    def login_as_recruiter(recruiter_client):
        response = recruiter_client.post(
            "/api/auth/login",
            json={
                "email": "recruiter@minita.local",
                "password": "Password123!",
            },
        )
        assert response.status_code == 200, response.text
        return {"X-CSRF-Token": response.json()["csrfToken"]}

    first_client = client
    second_client = TestClient(client.app)
    try:
        first_headers = login_as_recruiter(first_client)
        second_headers = login_as_recruiter(second_client)
        start = Barrier(2, timeout=5)

        def request_resend(recruiter_client, headers):
            start.wait()
            return recruiter_client.post(resend_url, headers=headers)

        with ThreadPoolExecutor(max_workers=2) as executor:
            first = executor.submit(request_resend, first_client, first_headers)
            second = executor.submit(request_resend, second_client, second_headers)
            responses = [first.result(timeout=15), second.result(timeout=15)]

        assert sorted(response.status_code for response in responses) == [202, 409]

        accepted = next(response for response in responses if response.status_code == 202)
        rejected = next(response for response in responses if response.status_code == 409)
        assert accepted.json() == {"emailDeliveryStatus": "Queued"}
        assert rejected.json()["code"] == "EMAIL_RESEND_NOT_ALLOWED"
        assert first_client.get(delivery_url).json() == {"emailDeliveryStatus": "Queued"}

        sent_tokens = []

        def capture_email(_, recipient, token):
            assert recipient.email == f"tracking-{reference}@example.com"
            sent_tokens.append(token)

        monkeypatch.setattr(worker, "send_tracking_email", capture_email)
        assert process(reference) == (reference, "Sent")
        assert process(reference) is None
        assert len(sent_tokens) == 1
        assert first_client.get(delivery_url).json() == {"emailDeliveryStatus": "Sent"}

        tracking = first_client.post(TRACKING_VIEW_URL, json={"token": sent_tokens[0]})
        assert tracking.status_code == 200, tracking.text
        assert tracking.json()["referenceCode"] == reference
        assert tracking.json()["officialStatus"] == "Applied"
    finally:
        second_client.close()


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


@pytest.fixture
def resend_with_existing_link(client, monkeypatch, queued_application):
    reference = queued_application
    challenges = []
    recovery_tokens = []

    def fail_initial_email(*args):
        raise ConnectionRefusedError("test: initial SMTP unavailable")

    monkeypatch.setattr(worker, "send_tracking_email", fail_initial_email)
    assert process(reference) == (reference, "Failed")
    monkeypatch.setattr(
        router,
        "send_recovery_challenge_email",
        lambda _, recipient, challenge: challenges.append(challenge),
    )
    monkeypatch.setattr(
        router,
        "send_tracking_email",
        lambda _, recipient, token: recovery_tokens.append(token),
    )

    def request_challenge():
        response = client.post(
            RECOVERY_REQUEST_URL,
            json={"referenceCode": reference, "email": f"tracking-{reference}@example.com"},
        )
        assert response.status_code == 202, response.text
        return challenges.pop()

    verified = client.post(RECOVERY_VERIFY_URL, json={"challenge": request_challenge()})
    assert verified.status_code == 200, verified.text
    old_token, = recovery_tokens
    assert client.post(TRACKING_VIEW_URL, json={"token": old_token}).status_code == 200

    login = client.post(
        "/api/auth/login",
        json={"email": "recruiter@minita.local", "password": "Password123!"},
    )
    assert login.status_code == 200, login.text
    headers = {"X-CSRF-Token": login.json()["csrfToken"]}
    delivery_url = f"/api/applications/{reference}/email-delivery"
    response = client.post(f"{delivery_url}/resend", headers=headers)
    assert response.status_code == 202, response.text
    return reference, old_token, delivery_url, headers, request_challenge


@pytest.mark.parametrize("interruption", [SystemExit, worker.DeliveryUnknown])
def test_uncertain_resend_keeps_existing_link_and_does_not_retry(
    client, monkeypatch, resend_with_existing_link, interruption
):
    reference, old_token, delivery_url, headers, _ = resend_with_existing_link
    attempts = []

    def interrupt(_, recipient, token):
        attempts.append(token)
        raise interruption("test: resend did not confirm SMTP delivery")

    monkeypatch.setattr(worker, "send_tracking_email", interrupt)
    if interruption is SystemExit:
        with pytest.raises(SystemExit):
            process(reference)
    else:
        assert process(reference) == (reference, "Unknown")

    assert client.get(delivery_url).json() == {"emailDeliveryStatus": "Unknown"}
    assert client.post(TRACKING_VIEW_URL, json={"token": old_token}).status_code == 200
    rejected = client.post(f"{delivery_url}/resend", headers=headers)
    assert rejected.status_code == 409, rejected.text
    assert rejected.json()["code"] == "EMAIL_RESEND_NOT_ALLOWED"
    assert process(reference) is None
    assert len(attempts) == 1


def test_resend_commit_failure_preserves_old_link_and_allows_recovery(
    client, monkeypatch, resend_with_existing_link
):
    from sqlalchemy import event

    reference, old_token, delivery_url, _, request_challenge = resend_with_existing_link
    resend_tokens = []
    recovered_tokens = []
    monkeypatch.setattr(
        worker,
        "send_tracking_email",
        lambda _, recipient, token: resend_tokens.append(token),
    )

    with SessionLocal() as db:
        @event.listens_for(db, "before_commit")
        def fail_commit_after_send(session):
            if resend_tokens:
                session.flush()
                raise RuntimeError("test: resend commit interrupted")

        with pytest.raises(RuntimeError, match="test: resend commit interrupted"):
            worker.process_initial_email(db, Settings(), reference)

    resend_token, = resend_tokens
    assert client.post(TRACKING_VIEW_URL, json={"token": old_token}).status_code == 200
    assert client.post(TRACKING_VIEW_URL, json={"token": resend_token}).status_code == 404
    assert client.get(delivery_url).json() == {"emailDeliveryStatus": "Unknown"}

    monkeypatch.setattr(
        router,
        "send_tracking_email",
        lambda _, recipient, token: recovered_tokens.append(token),
    )
    verified = client.post(RECOVERY_VERIFY_URL, json={"challenge": request_challenge()})
    assert verified.status_code == 200, verified.text
    recovered_token, = recovered_tokens
    recovered = client.post(TRACKING_VIEW_URL, json={"token": recovered_token})
    assert recovered.status_code == 200, recovered.text
    assert recovered.json()["referenceCode"] == reference
    assert client.post(TRACKING_VIEW_URL, json={"token": old_token}).status_code == 404
    assert client.get(delivery_url).json() == {"emailDeliveryStatus": "Unknown"}


def test_recovery_waits_for_resend_to_finish(
    client, monkeypatch, resend_with_existing_link
):
    from sqlalchemy import select
    from sqlalchemy.exc import OperationalError

    reference, old_token, delivery_url, _, request_challenge = resend_with_existing_link
    challenge = request_challenge()
    worker_sending = Event()
    release_worker = Event()
    recovery_lock_requested = Event()
    resend_tokens = []
    recovered_tokens = []

    def send_resend(_, recipient, token):
        resend_tokens.append(token)
        worker_sending.set()
        assert release_worker.wait(timeout=10)

    def observe_recovery_lock(db, application_id):
        recovery_lock_requested.set()
        return worker.lock_tracking_application(db, application_id)

    def send_recovery(_, recipient, token):
        # Recovery's replacement is uncommitted here. A separate session
        # must see the link that the resend worker successfully committed.
        with SessionLocal() as db:
            assert worker.active_tracking_token(db, reference).token_hash == hash_token(
                resend_tokens[0]
            )
            assert db.get(ApplicationWorkItem, (reference, "Email")).status == "Sent"
        recovered_tokens.append(token)

    monkeypatch.setattr(worker, "send_tracking_email", send_resend)
    monkeypatch.setattr(router, "lock_tracking_application", observe_recovery_lock)
    monkeypatch.setattr(router, "send_tracking_email", send_recovery)

    with TestClient(client.app) as recovery_client, ThreadPoolExecutor(max_workers=2) as pool:
        resend = pool.submit(process, reference)
        try:
            assert worker_sending.wait(timeout=5)
            assert client.post(TRACKING_VIEW_URL, json={"token": old_token}).status_code == 200
            with SessionLocal() as db, pytest.raises(OperationalError) as locked:
                db.execute(
                    select(Application.id)
                    .where(Application.id == reference)
                    .with_for_update(nowait=True)
                )
            assert locked.value.orig.sqlstate == "55P03"

            recovery = pool.submit(
                recovery_client.post, RECOVERY_VERIFY_URL, json={"challenge": challenge}
            )
            assert recovery_lock_requested.wait(timeout=5)
        finally:
            release_worker.set()
        assert resend.result(timeout=10) == (reference, "Sent")
        verified = recovery.result(timeout=10)

    assert verified.status_code == 200, verified.text
    assert client.get(delivery_url).json() == {"emailDeliveryStatus": "Sent"}
    assert len(resend_tokens) == len(recovered_tokens) == 1
    assert client.post(TRACKING_VIEW_URL, json={"token": resend_tokens[0]}).status_code == 404
    assert client.post(TRACKING_VIEW_URL, json={"token": recovered_tokens[0]}).status_code == 200
