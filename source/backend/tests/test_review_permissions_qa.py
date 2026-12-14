from datetime import datetime, timedelta, timezone

import pytest
from sqlalchemy import select

from app.applications.models import ApplicationNote, Scorecard
from app.auth.models import StaffSession
from app.auth.security import hash_token
from app.db import SessionLocal

from tests.test_staff_applications import assert_error, login
from tests.test_staff_applications import review_data as review_data
from tests.test_pa5_backend import RATINGS

RECRUITER = "recruiter@minita.local"
MANAGER = "hm.backend@minita.local"

VALID_SCORECARD = {
    "ratings": RATINGS,
    "comments": "QA review evidence",
    "recommendation": "Need Discussion",
}


def assert_no_review_records(app_ids):
    with SessionLocal() as db:
        assert db.scalar(
            select(ApplicationNote.id).where(
                ApplicationNote.application_id.in_(app_ids)
            )
        ) is None

        assert db.scalar(
            select(Scorecard.id).where(
                Scorecard.application_id.in_(app_ids)
            )
        ) is None


@pytest.mark.parametrize("session_state", ["anonymous", "expired"])
def test_review_endpoints_require_valid_session(
    client, review_data, session_state
):
    headers = {}
    expected_code = "UNAUTHORIZED"

    if session_state == "expired":
        headers = login(client, RECRUITER)
        token = client.cookies.get("minita_session")

        with SessionLocal.begin() as db:
            session = db.scalar(
                select(StaffSession).where(
                    StaffSession.token_hash == hash_token(token)
                )
            )
            session.expires_at = (
                datetime.now(timezone.utc) - timedelta(minutes=1)
            )

        expected_code = "SESSION_EXPIRED"

    app_id = review_data.app_ids[1]
    base = f"/api/applications/{app_id}"

    for endpoint, payload in [
        ("notes", {"body": "Unauthorized note"}),
        ("scorecards", VALID_SCORECARD),
    ]:
        url = f"{base}/{endpoint}"

        assert_error(client.get(url), 401, expected_code)

        assert_error(
            client.post(url, headers=headers, json=payload),
            401,
            expected_code,
        )

    assert_no_review_records(review_data.app_ids)


@pytest.mark.parametrize("app_index", [0, 3])
def test_hm_cannot_read_scorecards_outside_scope(
    client, review_data, app_index
):
    login(client, MANAGER)

    app_id = review_data.app_ids[app_index]
    url = f"/api/applications/{app_id}/scorecards"

    assert_error(client.get(url), 403, "FORBIDDEN")


@pytest.mark.parametrize("csrf_state", ["missing", "invalid"])
def test_review_writes_require_valid_csrf(
    client, review_data, csrf_state
):
    login(client, RECRUITER)

    headers = (
        {} if csrf_state == "missing"
        else {"X-CSRF-Token": "invalid-token"}
    )

    app_id = review_data.app_ids[1]
    base = f"/api/applications/{app_id}"

    for endpoint, payload in [
        ("notes", {"body": "Invalid CSRF note"}),
        ("scorecards", VALID_SCORECARD),
    ]:
        assert_error(
            client.post(
                f"{base}/{endpoint}",
                headers=headers,
                json=payload,
            ),
            403,
            "CSRF_INVALID",
        )

    assert_no_review_records(review_data.app_ids)


def test_scorecard_access_revoked_after_reassignment(
    client, review_data
):
    from fastapi.testclient import TestClient
    from app.main import app

    d = review_data
    recruiter_headers = login(client, RECRUITER)
    url = f"/api/applications/{d.app_ids[1]}/scorecards"

    with TestClient(app) as old_hm, TestClient(app) as new_hm:
        old_headers = login(old_hm, MANAGER)
        new_headers = login(new_hm, d.hm2_email)

        assert old_hm.get(url).status_code == 200
        assert_error(new_hm.get(url), 403, "FORBIDDEN")

        res = client.put(
            f"/api/jobs/{d.job_a}/assignments",
            headers=recruiter_headers,
            json={"hiringManagerIds": ["usr_hm_02"]},
        )
        assert res.status_code == 200, res.text

        assert_error(old_hm.get(url), 403, "FORBIDDEN")
        assert_error(
            old_hm.post(
                url,
                headers=old_headers,
                json=VALID_SCORECARD,
            ),
            403,
            "FORBIDDEN",
        )

        assert new_hm.get(url).status_code == 200
        assert client.get(url).status_code == 200

        assert_no_review_records(d.app_ids)

        from sqlalchemy import delete

        try:
            res = new_hm.post(
                url,
                headers=new_headers,
                json=VALID_SCORECARD,
            )
            assert res.status_code == 201, res.text
            assert len(new_hm.get(url).json()) == 1
            assert len(client.get(url).json()) == 1
        finally:
            with SessionLocal.begin() as db:
                db.execute(
                    delete(Scorecard).where(
                        Scorecard.application_id.in_(d.app_ids)
                    )
                )


@pytest.mark.parametrize("target_status", ["Hired", "Rejected"])
def test_scorecard_access_revoked_after_status_update(
    client, review_data, target_status
):
    from fastapi.testclient import TestClient
    from app.main import app

    d = review_data
    base = f"/api/applications/{d.app_ids[1]}"
    url = base + "/scorecards"

    recruiter_headers = login(client, RECRUITER)

    with TestClient(app) as hm:
        hm_headers = login(hm, MANAGER)

        assert hm.get(url).status_code == 200

        res = client.patch(
            base + "/status",
            headers=recruiter_headers,
            json={
                "expectedStatus": "Shortlisted",
                "status": target_status,
                "confirmed": True,
            },
        )
        assert res.status_code == 200, res.text

        assert_error(hm.get(url), 403, "FORBIDDEN")
        assert_error(
            hm.post(
                url,
                headers=hm_headers,
                json=VALID_SCORECARD,
            ),
            403,
            "FORBIDDEN",
        )

        assert client.get(url).status_code == 200
        assert client.get(base).json()["status"] == target_status

        assert_no_review_records(d.app_ids)
