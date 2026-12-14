"""Applicant Review integration tests (PA5, Pending matching stage).

Run against an isolated migrated PostgreSQL test database only.
TC-03/04/18 partial coverage; CV privacy NFR-06.
Completed/Failed matching and status mutations need separate integration tests.
"""
from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from datetime import datetime, timedelta, timezone
from io import BytesIO
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfWriter
from sqlalchemy import delete, event, select
from decimal import Decimal
from app.applications.models import (
    Application,
    ApplicationWorkItem,
    MatchResult,
    CriterionMatch,
    StatusChange,
)
from app.applications.staff_schemas import ApplicantSummaryOut
from app.auth.models import StaffSession
from app.auth.security import hash_token
from app.db import SessionLocal
from app.jobs.models import (
    Job,
    JobAssignment,
    Rubric,
    RubricCriterion,
    StaffUser,
)
from app.main import app

BASE = "/api/applications"
PASSWORD = "Password123!"


def login(client, email):
    res = client.post("/api/auth/login", json={"email": email, "password": PASSWORD})
    assert res.status_code == 200, res.text
    return {"X-CSRF-Token": res.json()["csrfToken"]}


def inbox(client, **params):
    res = client.get(BASE, params=params)
    assert res.status_code == 200, res.text
    return res.json()


def ids(body):
    return [item["id"] for item in body["items"]]


def assert_error(res, status, code):
    assert res.status_code == status, res.text
    assert res.json()["code"] == code


@pytest.fixture
def review_data(tmp_path, monkeypatch):
    """Create independent jobs, applications and CVs; no changes to seed assignments."""
    tag = uuid4().hex[:12]
    now = datetime(2026, 12, 1, 8, tzinfo=timezone.utc)
    job_a, job_b = f"ar_job_a_{tag}", f"ar_job_b_{tag}"
    rubric_a, rubric_b = f"ar_rubric_a_{tag}", f"ar_rubric_b_{tag}"
    app_ids = [f"ar_app_{i}_{tag}" for i in range(1, 5)]
    names = ["Mai Do", "Linh Le", "Quang Vu", "Minh Tran"]
    statuses = ["Applied", "Shortlisted", "Shortlisted", "Shortlisted"]
    emails = [f"ar-{tag}-{i}@example.com" for i in range(1, 5)]
    cv_keys = [f"ar-{tag}-{i}.pdf" for i in range(1, 5)]
    answers = [{"questionId": f"sq_{tag}", "prompt": "SQL experience?", "answer": "2 years"}]
    writer = PdfWriter()
    writer.add_blank_page(width=300, height=300)
    output = BytesIO()
    writer.write(output)
    pdf = output.getvalue()
    for key in cv_keys:
        (tmp_path / key).write_bytes(pdf)
    monkeypatch.setattr("app.applications.staff_router.get_settings",
                        lambda: SimpleNamespace(cv_storage_dir=str(tmp_path)))
    with SessionLocal.begin() as db:
        recruiter_id = db.scalar(select(StaffUser.id).where(StaffUser.email == "recruiter@minita.local"))
        hm2_email = db.get(StaffUser, "usr_hm_02").email
        for job_id, rubric_id, hm_id in [(job_a, rubric_a, "usr_hm_01"), (job_b, rubric_b, "usr_hm_02")]:
            db.add(Job(id=job_id, slug=job_id, title=f"Review {job_id}", department="Engineering",
                       location="HCMC", employment_type="Full-time", description="Review test job",
                       status="Published", created_by_id=recruiter_id, published_at=now))
            db.flush()
            db.add(Rubric(id=rubric_id, job_id=job_id, status="Approved", approved_by_id=recruiter_id, approved_at=now))
            db.add(JobAssignment(id=f"assign_{job_id}", job_id=job_id, hiring_manager_id=hm_id))
        db.flush()
        for i, app_id in enumerate(app_ids):
            db.add(Application(id=app_id, reference_code=f"APP-AR-{tag}-{i}",
                               job_id=job_a if i < 3 else job_b, rubric_id=rubric_a if i < 3 else rubric_b,
                               full_name=names[i], email=emails[i], email_normalized=emails[i], phone="0901234567",
                               answers=answers, consented_at=now, status=statuses[i], cv_key=cv_keys[i],
                               cv_filename="test-cv.pdf", cv_size=len(pdf), created_at=now + timedelta(days=i)))
            db.flush()
            db.add(ApplicationWorkItem(application_id=app_id, kind="Matching", status="Queued"))
    try:
        yield SimpleNamespace(tag=tag, job_a=job_a, job_b=job_b, rubric_a=rubric_a, app_ids=app_ids,
                              emails=emails, cv_keys=cv_keys, answers=answers, pdf=pdf, storage=tmp_path,
                              hm2_email=hm2_email)
    finally:
        with SessionLocal.begin() as db:
            db.execute(
                delete(StatusChange).where(
                    StatusChange.application_id.in_(app_ids)
                )
            )
            db.execute(delete(Application).where(Application.id.in_(app_ids)))
            # Assignment history belongs to the fixture's test jobs; delete its rows first
            # if a migration defines a restrictive job foreign key.
            from sqlalchemy import MetaData, Table, inspect
            inspector = inspect(db.connection())
            for table_name in inspector.get_table_names():
                if "assignment" in table_name and "history" in table_name:
                    table = Table(table_name, MetaData(), autoload_with=db.connection())
                    if "job_id" in table.c:
                        db.execute(delete(table).where(table.c.job_id.in_([job_a, job_b])))
            db.execute(delete(Job).where(Job.id.in_([job_a, job_b])))


@pytest.mark.parametrize("suffix", ["", "/unknown", "/unknown/cv"])
def test_anonymous_denied(client, suffix):
    assert_error(client.get(BASE + suffix), 401, "UNAUTHORIZED")


def test_expired_session_denied(client, review_data):
    login(client, "recruiter@minita.local")
    token = client.cookies.get("minita_session")
    with SessionLocal.begin() as db:
        session = db.scalar(select(StaffSession).where(StaffSession.token_hash == hash_token(token)))
        session.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
    app_id = review_data.app_ids[1]
    for path in [BASE, f"{BASE}/{app_id}", f"{BASE}/{app_id}/cv"]:
        res = client.get(path)
        assert res.status_code == 401, res.text


def test_recruiter_list_search_filter_sort_pagination(client, review_data):
    d = review_data
    a1, a2, a3, a4 = d.app_ids
    login(client, "recruiter@minita.local")
    assert ids(inbox(client, q=d.tag)) == [a4, a3, a2, a1]
    assert ids(inbox(client, q=d.tag, sort="oldest")) == [a1, a2, a3, a4]
    assert ids(inbox(client, q="  LINH  ", jobId=d.job_a)) == [a2]
    assert ids(inbox(client, q=d.emails[2].upper())) == [a3]
    assert ids(inbox(client, jobId=d.job_a, status="Shortlisted")) == [a3, a2]
    assert ids(inbox(client, q="%", jobId=d.job_a)) == []
    assert inbox(client, jobId=d.job_a, status="Hired")["total"] == 0
    first = inbox(client, q=d.tag, page=1, pageSize=2)
    second = inbox(client, q=d.tag, page=2, pageSize=2)
    third = inbox(client, q=d.tag, page=3, pageSize=2)
    assert ids(first) == [a4, a3] and ids(second) == [a2, a1]
    assert first["total"] == second["total"] == third["total"] == 4
    assert third["items"] == [] and first["pageSize"] == 2 and second["page"] == 2
    for item in first["items"]:
        assert item["matchState"] == "Pending" and item["matchScore"] is None
        assert "cvKey" not in item and "cv_key" not in item


@pytest.mark.parametrize("params", [{"page": 0}, {"pageSize": 101}, {"sort": "invalid"}, {"status": "invalid"}])
def test_invalid_list_queries(client, params):
    login(client, "recruiter@minita.local")
    assert client.get(BASE, params=params).status_code == 422


def test_hm_scope_before_count_and_pagination(client, review_data):
    d = review_data
    _, a2, a3, _ = d.app_ids
    login(client, "hm.backend@minita.local")
    result = inbox(client, q=d.tag, pageSize=1)
    assert result["total"] == 2 and ids(result) == [a3]
    assert ids(inbox(client, q=d.tag, page=2, pageSize=1)) == [a2]
    assert inbox(client, jobId=d.job_b)["total"] == 0
    assert inbox(client, jobId=d.job_a, status="Applied")["total"] == 0


@pytest.mark.parametrize("role", ["recruiter", "hm"])
def test_detail_and_cv(client, review_data, role):
    d = review_data
    login(client, "recruiter@minita.local" if role == "recruiter" else "hm.backend@minita.local")
    path = f"{BASE}/{d.app_ids[1]}"
    res = client.get(path)
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["fullName"] == "Linh Le" and body["status"] == "Shortlisted"
    assert body["rubricId"] == d.rubric_a and body["answers"] == d.answers
    assert body["matchState"] == "Pending" and body["matchScore"] is None
    assert body["calculatedAt"] is None and body["evidence"] == []
    assert body["cv"] == {"filename": "test-cv.pdf", "sizeBytes": len(d.pdf), "url": path + "/cv"}
    assert "cvKey" not in body and "cv_key" not in body and "notes" not in body
    assert d.cv_keys[1] not in res.text
    flags = body["permissions"]
    assert flags["canViewCv"] is True
    for key in ["canReadNotes", "canAddNote", "canUpdateStatus"]:
        assert flags[key] is (role == "recruiter")
    for download in [False, True]:
        cv = client.get(path + "/cv", params={"download": str(download).lower()})
        assert cv.status_code == 200, cv.text
        assert cv.content == d.pdf
        assert cv.headers["content-type"].startswith("application/pdf")
        assert cv.headers["content-disposition"].startswith("attachment" if download else "inline")
        assert "no-store" in cv.headers["cache-control"]
        assert cv.headers["x-content-type-options"] == "nosniff"


def test_hm_denied_wrong_job_or_status(client, review_data):
    login(client, "hm.backend@minita.local")
    for app_id in [review_data.app_ids[0], review_data.app_ids[3]]:
        for suffix in ["", "/cv", "/cv?download=true"]:
            assert_error(client.get(f"{BASE}/{app_id}{suffix}"), 403, "FORBIDDEN")


@pytest.mark.parametrize("job_status", ["Published", "Closed"])
def test_reassignment_revokes_existing_session(client, review_data, job_status):
    d = review_data
    if job_status == "Closed":
        with SessionLocal.begin() as db:
            job = db.get(Job, d.job_a)
            job.status = "Closed"
            job.closed_at = datetime.now(timezone.utc)
    with TestClient(app) as old_hm, TestClient(app) as new_hm:
        login(old_hm, "hm.backend@minita.local")
        login(new_hm, d.hm2_email)
        headers = login(client, "recruiter@minita.local")
        path = f"{BASE}/{d.app_ids[1]}"
        assert old_hm.get(path).status_code == 200
        assert old_hm.get(path + "/cv").status_code == 200
        assert_error(new_hm.get(path), 403, "FORBIDDEN")
        res = client.put(f"/api/jobs/{d.job_a}/assignments", headers=headers,
                         json={"hiringManagerIds": ["usr_hm_02"]})
        assert res.status_code == 200, res.text
        assert inbox(old_hm, jobId=d.job_a)["total"] == 0
        assert_error(old_hm.get(path), 403, "FORBIDDEN")
        assert_error(old_hm.get(path + "/cv"), 403, "FORBIDDEN")
        assert inbox(new_hm, jobId=d.job_a)["total"] == 2
        assert new_hm.get(path).status_code == 200
        assert new_hm.get(path + "/cv").status_code == 200
        assert_error(new_hm.get(f"{BASE}/{d.app_ids[0]}"), 403, "FORBIDDEN")
        assert client.get(path).status_code == 200


def test_cv_not_found_and_outside_storage(client, review_data):
    d = review_data
    login(client, "recruiter@minita.local")
    assert_error(client.get(f"{BASE}/missing-{d.tag}"), 404, "APPLICATION_NOT_FOUND")
    path = f"{BASE}/{d.app_ids[1]}/cv"
    (d.storage / d.cv_keys[1]).unlink()
    assert_error(client.get(path), 404, "CV_NOT_FOUND")
    outside = d.storage.parent / f"outside-{d.tag}.pdf"
    outside.write_bytes(d.pdf)
    try:
        with SessionLocal.begin() as db:
            db.get(Application, d.app_ids[1]).cv_key = f"../{outside.name}"
        assert_error(client.get(path), 404, "CV_NOT_FOUND")
    finally:
        outside.unlink()


def test_matching_score_schema_accepts_zero():
    from pydantic import ValidationError
    fields = dict(id="app-test", reference_code="APP-TEST", full_name="Test Candidate", email="test@example.com",
                  job_id="job-test", job_title="Test Job", status="Applied", submitted_at=datetime.now(timezone.utc))
    assert ApplicantSummaryOut(**fields, match_state="Completed", match_score=0).match_score == 0
    for state in ["Pending", "Failed"]:
        assert ApplicantSummaryOut(**fields, match_state=state, match_score=None).match_score is None
        with pytest.raises(ValidationError):
            ApplicantSummaryOut(**fields, match_state=state, match_score=0)
    with pytest.raises(ValidationError):
        ApplicantSummaryOut(**fields, match_state="Completed", match_score=None)

@pytest.fixture
def matching_data(review_data):
    d = review_data
    a1, a2, a3, a4 = d.app_ids

    with SessionLocal.begin() as db:
        db.add_all([
            MatchResult(
                id=f"mr_{a1}",
                application_id=a1,
                rubric_id=d.rubric_a,
                result_state="Completed",
                score_percent=Decimal("0.00"),
            ),
            MatchResult(
                id=f"mr_{a2}",
                application_id=a2,
                rubric_id=d.rubric_a,
                result_state="Completed",
                score_percent=Decimal("85.50"),
            ),
            MatchResult(
                id=f"mr_{a3}",
                application_id=a3,
                rubric_id=d.rubric_a,
                result_state="Failed",
                error_code="EXTRACTION_FAILED",
            ),
        ])

    return d


def test_matching_inbox_states_and_score_sort(
    client, matching_data
):
    d = matching_data
    a1, a2, a3, a4 = d.app_ids

    login(client, "recruiter@minita.local")

    result = inbox(
        client,
        q=d.tag,
        sort="match_score",
    )

    assert result["total"] == 4
    assert ids(result) == [a2, a1, a4, a3]

    items = {
        item["id"]: item
        for item in result["items"]
    }

    assert items[a1]["matchState"] == "Completed"
    assert items[a1]["matchScore"] == 0

    assert items[a2]["matchState"] == "Completed"
    assert items[a2]["matchScore"] == 85.5

    assert items[a3]["matchState"] == "Failed"
    assert items[a3]["matchScore"] is None

    assert items[a4]["matchState"] == "Pending"
    assert items[a4]["matchScore"] is None


def test_matching_score_sort_with_pagination(
    client, matching_data
):
    d = matching_data
    a1, a2, a3, a4 = d.app_ids

    login(client, "recruiter@minita.local")

    first = inbox(
        client,
        q=d.tag,
        sort="match_score",
        page=1,
        pageSize=2,
    )

    second = inbox(
        client,
        q=d.tag,
        sort="match_score",
        page=2,
        pageSize=2,
    )

    assert ids(first) == [a2, a1]
    assert ids(second) == [a4, a3]
    assert first["total"] == second["total"] == 4


def test_matching_score_sort_preserves_hm_scope(
    client, matching_data
):
    d = matching_data
    _, a2, a3, _ = d.app_ids

    login(client, "hm.backend@minita.local")

    result = inbox(
        client,
        q=d.tag,
        sort="match_score",
    )

    assert result["total"] == 2
    assert ids(result) == [a2, a3]


def test_matching_detail_states(
    client, matching_data
):
    d = matching_data
    a1, a2, a3, a4 = d.app_ids

    login(client, "recruiter@minita.local")

    expected = [
        (a1, "Completed", 0),
        (a2, "Completed", 85.5),
        (a3, "Failed", None),
        (a4, "Pending", None),
    ]

    for app_id, state, score in expected:
        res = client.get(f"{BASE}/{app_id}")

        assert res.status_code == 200, res.text

        body = res.json()

        assert body["matchState"] == state
        assert body["matchScore"] == score
        assert body["evidence"] == []

        if state == "Pending":
            assert body["calculatedAt"] is None
        else:
            assert body["calculatedAt"] is not None


def test_matching_detail_preserves_hm_scope(
    client, matching_data
):
    d = matching_data
    a1, a2, a3, a4 = d.app_ids

    login(client, "hm.backend@minita.local")

    completed = client.get(f"{BASE}/{a2}")
    assert completed.status_code == 200
    assert completed.json()["matchScore"] == 85.5

    failed = client.get(f"{BASE}/{a3}")
    assert failed.status_code == 200
    assert failed.json()["matchState"] == "Failed"

    for app_id in [a1, a4]:
        assert_error(
            client.get(f"{BASE}/{app_id}"),
            403,
            "FORBIDDEN",
        )

@pytest.fixture
def matching_evidence_data(matching_data):
    d = matching_data
    _, a2, a3, _ = d.app_ids

    criterion_1 = f"crit_1_{d.tag}"
    criterion_2 = f"crit_2_{d.tag}"

    with SessionLocal.begin() as db:
        db.add_all([
            RubricCriterion(
                id=criterion_1,
                rubric_id=d.rubric_a,
                name="Python & FastAPI",
                criterion_type="required_skill",
                weight=Decimal("85.50"),
                display_order=1,
            ),
            RubricCriterion(
                id=criterion_2,
                rubric_id=d.rubric_a,
                name="PostgreSQL",
                criterion_type="preferred_skill",
                weight=Decimal("14.50"),
                display_order=2,
            ),
        ])

        db.flush()

        # Insert in reverse order to verify display_order.
        db.add_all([
            CriterionMatch(
                id=f"cm_2_{d.tag}",
                match_result_id=f"mr_{a2}",
                rubric_criterion_id=criterion_2,
                criterion_label="PostgreSQL",
                criterion_type_snapshot="preferred_skill",
                weight_percent_snapshot=Decimal("14.50"),
                outcome="Missing",
                evidence_excerpt=None,
                evidence_not_found=True,
                display_order=2,
            ),
            CriterionMatch(
                id=f"cm_1_{d.tag}",
                match_result_id=f"mr_{a2}",
                rubric_criterion_id=criterion_1,
                criterion_label="Python & FastAPI",
                criterion_type_snapshot="required_skill",
                weight_percent_snapshot=Decimal("85.50"),
                outcome="Matched",
                evidence_excerpt="Built REST APIs using FastAPI",
                evidence_not_found=False,
                display_order=1,
            ),
            # Simulate residual evidence on a failed result.
            CriterionMatch(
                id=f"cm_failed_{d.tag}",
                match_result_id=f"mr_{a3}",
                rubric_criterion_id=criterion_1,
                criterion_label="Python & FastAPI",
                criterion_type_snapshot="required_skill",
                weight_percent_snapshot=Decimal("85.50"),
                outcome="Matched",
                evidence_excerpt="Residual evidence",
                evidence_not_found=False,
                display_order=1,
            ),
        ])

    return SimpleNamespace(
        data=d,
        criterion_1=criterion_1,
        criterion_2=criterion_2,
    )

@pytest.mark.parametrize("role", ["recruiter", "hm"])
def test_matching_detail_returns_ordered_evidence(
    client, matching_evidence_data, role
):
    fixture = matching_evidence_data
    d = fixture.data
    app_id = d.app_ids[1]

    login(
        client,
        "recruiter@minita.local"
        if role == "recruiter"
        else "hm.backend@minita.local",
    )

    res = client.get(f"{BASE}/{app_id}")

    assert res.status_code == 200, res.text

    body = res.json()

    assert body["rubricId"] == d.rubric_a
    assert body["matchState"] == "Completed"
    assert body["matchScore"] == 85.5
    assert body["calculatedAt"] is not None

    assert body["evidence"] == [
        {
            "criterionId": fixture.criterion_1,
            "criterionLabel": "Python & FastAPI",
            "criterionType": "required_skill",
            "weightPercent": 85.5,
            "outcome": "Matched",
            "evidenceExcerpt": "Built REST APIs using FastAPI",
            "evidenceNotFound": False,
        },
        {
            "criterionId": fixture.criterion_2,
            "criterionLabel": "PostgreSQL",
            "criterionType": "preferred_skill",
            "weightPercent": 14.5,
            "outcome": "Missing",
            "evidenceExcerpt": None,
            "evidenceNotFound": True,
        },
    ]


def test_failed_matching_does_not_expose_evidence(
    client, matching_evidence_data
):
    d = matching_evidence_data.data
    app_id = d.app_ids[2]

    login(client, "recruiter@minita.local")

    res = client.get(f"{BASE}/{app_id}")

    assert res.status_code == 200, res.text

    body = res.json()

    assert body["matchState"] == "Failed"
    assert body["matchScore"] is None
    assert body["evidence"] == []
    assert "Residual evidence" not in res.text


def test_matching_evidence_denied_after_reassignment(
    client, matching_evidence_data
):
    d = matching_evidence_data.data
    app_id = d.app_ids[1]
    path = f"{BASE}/{app_id}"

    with TestClient(app) as old_hm, TestClient(app) as new_hm:
        login(old_hm, "hm.backend@minita.local")
        login(new_hm, d.hm2_email)

        headers = login(
            client,
            "recruiter@minita.local",
        )

        before = old_hm.get(path)

        assert before.status_code == 200
        assert len(before.json()["evidence"]) == 2

        assert_error(
            new_hm.get(path),
            403,
            "FORBIDDEN",
        )

        res = client.put(
            f"/api/jobs/{d.job_a}/assignments",
            headers=headers,
            json={"hiringManagerIds": ["usr_hm_02"]},
        )

        assert res.status_code == 200, res.text

        assert_error(
            old_hm.get(path),
            403,
            "FORBIDDEN",
        )

        after = new_hm.get(path)

        assert after.status_code == 200
        assert after.json()["evidence"] == before.json()["evidence"]


@pytest.mark.parametrize(
    "current_status,target_status",
    [
        ("Applied", "Under Review"),
        ("Under Review", "Shortlisted"),
        ("Shortlisted", "Hired"),
        ("Applied", "Rejected"),
        ("Under Review", "Rejected"),
        ("Shortlisted", "Rejected"),
    ],
)
def test_valid_status_transition_persists_history(
    client,
    review_data,
    current_status,
    target_status,
):
    app_id = review_data.app_ids[0]

    with SessionLocal.begin() as db:
        application = db.get(Application, app_id)
        application.status = current_status

        recruiter_id = db.scalar(
            select(StaffUser.id).where(
                StaffUser.email == "recruiter@minita.local"
            )
        )

    headers = login(client, "recruiter@minita.local")

    before = datetime.now(timezone.utc)

    res = client.patch(
        f"{BASE}/{app_id}/status",
        headers=headers,
        json={
            "expectedStatus": current_status,
            "status": target_status,
            "confirmed": True,
        },
    )

    after = datetime.now(timezone.utc)

    assert res.status_code == 200, res.text
    assert res.json() == {
        "id": app_id,
        "status": target_status,
    }

    with SessionLocal() as db:
        application = db.get(Application, app_id)

        assert application.status == target_status

        history = db.scalars(
            select(StatusChange).where(
                StatusChange.application_id == app_id
            )
        ).all()

        assert len(history) == 1

        event = history[0]

        assert event.from_status == current_status
        assert event.to_status == target_status
        assert event.changed_by == recruiter_id
        assert event.changed_at is not None
        assert before <= event.changed_at <= after

    detail = client.get(f"{BASE}/{app_id}")

    assert detail.status_code == 200, detail.text
    assert detail.json()["status"] == target_status


@pytest.mark.parametrize(
    "current_status,target_status",
    [
        ("Applied", "Shortlisted"),
        ("Applied", "Hired"),
        ("Applied", "Applied"),
        ("Under Review", "Applied"),
        ("Under Review", "Hired"),
        ("Under Review", "Under Review"),
        ("Shortlisted", "Applied"),
        ("Shortlisted", "Under Review"),
        ("Shortlisted", "Shortlisted"),
        ("Hired", "Applied"),
        ("Hired", "Under Review"),
        ("Hired", "Shortlisted"),
        ("Hired", "Hired"),
        ("Hired", "Rejected"),
        ("Rejected", "Applied"),
        ("Rejected", "Under Review"),
        ("Rejected", "Shortlisted"),
        ("Rejected", "Hired"),
        ("Rejected", "Rejected"),
    ],
)
def test_invalid_status_transition_preserves_data(
    client,
    review_data,
    current_status,
    target_status,
):
    app_id = review_data.app_ids[0]

    with SessionLocal.begin() as db:
        db.get(Application, app_id).status = current_status

    headers = login(client, "recruiter@minita.local")

    res = client.patch(
        f"{BASE}/{app_id}/status",
        headers=headers,
        json={
            "expectedStatus": current_status,
            "status": target_status,
            "confirmed": True,
        },
    )

    assert_error(res, 409, "CONFLICT")

    with SessionLocal() as db:
        application = db.get(Application, app_id)

        assert application.status == current_status

        history = db.scalars(
            select(StatusChange).where(
                StatusChange.application_id == app_id
            )
        ).all()

        assert history == []


@pytest.mark.parametrize(
    "scenario,expected_code,error_code",
    [
        ("anonymous", 401, "UNAUTHORIZED"),
        ("expired_session", 401, "SESSION_EXPIRED"),
        ("hiring_manager", 403, "FORBIDDEN"),
        ("missing_csrf", 403, "CSRF_INVALID"),
        ("invalid_csrf", 403, "CSRF_INVALID"),
    ],
)
def test_status_update_access_denied(
    client,
    review_data,
    scenario,
    expected_code,
    error_code,
):
    app_id = review_data.app_ids[1]
    headers = {}

    if scenario == "hiring_manager":
        headers = login(
            client,
            "hm.backend@minita.local",
        )

    elif scenario != "anonymous":
        headers = login(
            client,
            "recruiter@minita.local",
        )

        if scenario == "missing_csrf":
            headers = {}

        elif scenario == "invalid_csrf":
            headers = {
                "X-CSRF-Token": "invalid-token"
            }

        elif scenario == "expired_session":
            token = client.cookies.get("minita_session")

            with SessionLocal.begin() as db:
                session = db.scalar(
                    select(StaffSession).where(
                        StaffSession.token_hash == hash_token(token)
                    )
                )

                session.expires_at = (
                    datetime.now(timezone.utc)
                    - timedelta(minutes=1)
                )

    res = client.patch(
        f"{BASE}/{app_id}/status",
        headers=headers,
        json={
            "expectedStatus": "Shortlisted",
            "status": "Hired",
            "confirmed": True,
        },
    )

    assert_error(
        res,
        expected_code,
        error_code,
    )

    with SessionLocal() as db:
        application = db.get(Application, app_id)

        assert application.status == "Shortlisted"

        history = db.scalars(
            select(StatusChange).where(
                StatusChange.application_id == app_id
            )
        ).all()

        assert history == []


@pytest.mark.parametrize(
    "payload,expected_code,error_code",
    [
        (
            {
                "expectedStatus": "Applied",
                "status": "Under Review",
                "confirmed": False,
            },
            422,
            "CONFIRMATION_REQUIRED",
        ),
        (
            {
                "expectedStatus": "Under Review",
                "status": "Shortlisted",
                "confirmed": True,
            },
            409,
            "CONFLICT",
        ),
    ],
)
def test_status_update_confirmation_and_stale(
    client,
    review_data,
    payload,
    expected_code,
    error_code,
):
    app_id = review_data.app_ids[0]

    headers = login(
        client,
        "recruiter@minita.local",
    )

    res = client.patch(
        f"{BASE}/{app_id}/status",
        headers=headers,
        json=payload,
    )

    assert_error(
        res,
        expected_code,
        error_code,
    )

    with SessionLocal() as db:
        application = db.get(Application, app_id)

        assert application.status == "Applied"

        history = db.scalars(
            select(StatusChange).where(
                StatusChange.application_id == app_id
            )
        ).all()

        assert history == []


@pytest.mark.parametrize("job_status", ["Published", "Closed"])
def test_status_update_job_lifecycle(
    client,
    review_data,
    job_status,
):
    app_id = review_data.app_ids[0]

    if job_status == "Closed":
        with SessionLocal.begin() as db:
            job = db.get(Job, review_data.job_a)
            job.status = "Closed"
            job.closed_at = datetime.now(timezone.utc)

    headers = login(client, "recruiter@minita.local")

    path = f"{BASE}/{app_id}"

    transitions = [
        ("Applied", ["Under Review", "Rejected"]),
        ("Under Review", ["Shortlisted", "Rejected"]),
        ("Shortlisted", ["Hired", "Rejected"]),
        ("Hired", []),
    ]

    for index, (current_status, allowed) in enumerate(transitions):
        detail = client.get(path)

        assert detail.status_code == 200, detail.text

        body = detail.json()

        assert body["jobStatus"] == job_status
        assert body["status"] == current_status

        permissions = body["permissions"]

        assert permissions["canUpdateStatus"] is bool(allowed)
        assert permissions["allowedTransitions"] == allowed

        if index < len(transitions) - 1:
            target_status = transitions[index + 1][0]

            res = client.patch(
                path + "/status",
                headers=headers,
                json={
                    "expectedStatus": current_status,
                    "status": target_status,
                    "confirmed": True,
                },
            )

            assert res.status_code == 200, res.text

    with SessionLocal() as db:
        application = db.get(Application, app_id)
        job = db.get(Job, review_data.job_a)

        assert application.status == "Hired"
        assert job.status == job_status

        history = db.scalars(
            select(StatusChange)
            .where(StatusChange.application_id == app_id)
            .order_by(StatusChange.changed_at)
        ).all()

        assert [
            (event.from_status, event.to_status)
            for event in history
        ] == [
            ("Applied", "Under Review"),
            ("Under Review", "Shortlisted"),
            ("Shortlisted", "Hired"),
        ]


@pytest.mark.parametrize("role", ["recruiter", "hm"])
def test_allowed_transitions_by_role(
    client,
    review_data,
    role,
):
    app_id = review_data.app_ids[1]

    login(
        client,
        "recruiter@minita.local"
        if role == "recruiter"
        else "hm.backend@minita.local",
    )

    res = client.get(f"{BASE}/{app_id}")

    assert res.status_code == 200, res.text

    permissions = res.json()["permissions"]

    assert permissions["canUpdateStatus"] is (role == "recruiter")

    assert permissions["allowedTransitions"] == (
        ["Hired", "Rejected"]
        if role == "recruiter"
        else []
    )


@pytest.mark.parametrize("target_status", ["Hired", "Rejected"])
def test_hm_access_revoked_after_status_update(
    client,
    review_data,
    target_status,
):
    d = review_data
    app_id = d.app_ids[1]
    path = f"{BASE}/{app_id}"

    with TestClient(app) as hm_client:
        login(
            hm_client,
            "hm.backend@minita.local",
        )

        headers = login(
            client,
            "recruiter@minita.local",
        )

        # Hiring Manager can access the Shortlisted application.
        assert hm_client.get(path).status_code == 200
        assert hm_client.get(path + "/cv").status_code == 200

        before = inbox(
            hm_client,
            jobId=d.job_a,
        )

        assert app_id in ids(before)
        assert before["total"] == 2

        # Recruiter moves the application out of Shortlisted.
        res = client.patch(
            path + "/status",
            headers=headers,
            json={
                "expectedStatus": "Shortlisted",
                "status": target_status,
                "confirmed": True,
            },
        )

        assert res.status_code == 200, res.text

        # Existing Hiring Manager session loses access immediately.
        assert_error(
            hm_client.get(path),
            403,
            "FORBIDDEN",
        )

        assert_error(
            hm_client.get(path + "/cv"),
            403,
            "FORBIDDEN",
        )

        assert_error(
            hm_client.get(path + "/cv?download=true"),
            403,
            "FORBIDDEN",
        )

        after = inbox(
            hm_client,
            jobId=d.job_a,
        )

        assert app_id not in ids(after)
        assert after["total"] == 1

        # Recruiter retains access.
        detail = client.get(path)

        assert detail.status_code == 200, detail.text
        assert detail.json()["status"] == target_status
        assert client.get(path + "/cv").status_code == 200

        permissions = detail.json()["permissions"]

        assert permissions["canUpdateStatus"] is False
        assert permissions["allowedTransitions"] == []


def test_concurrent_status_updates_create_one_history(
    review_data,
):
    app_id = review_data.app_ids[0]
    path = f"{BASE}/{app_id}/status"

    barrier = Barrier(2)

    def send_update(target_status):
        with TestClient(app) as local_client:
            headers = login(
                local_client,
                "recruiter@minita.local",
            )

            barrier.wait(timeout=10)

            response = local_client.patch(
                path,
                headers=headers,
                json={
                    "expectedStatus": "Applied",
                    "status": target_status,
                    "confirmed": True,
                },
            )

            return response

    with ThreadPoolExecutor(max_workers=2) as executor:
        first = executor.submit(
            send_update,
            "Under Review",
        )

        second = executor.submit(
            send_update,
            "Rejected",
        )

        responses = [
            first.result(timeout=20),
            second.result(timeout=20),
        ]

    assert sorted(
        response.status_code for response in responses
    ) == [200, 409]

    success = next(
        response
        for response in responses
        if response.status_code == 200
    )

    conflict = next(
        response
        for response in responses
        if response.status_code == 409
    )

    assert_error(conflict, 409, "CONFLICT")

    final_status = success.json()["status"]

    assert final_status in ("Under Review", "Rejected")

    with SessionLocal() as db:
        application = db.get(Application, app_id)

        assert application.status == final_status

        history = db.scalars(
            select(StatusChange).where(
                StatusChange.application_id == app_id
            )
        ).all()

        assert len(history) == 1
        assert history[0].from_status == "Applied"
        assert history[0].to_status == final_status


def test_status_update_atomic_rollback(
    review_data,
):
    app_id = review_data.app_ids[0]
    failure_triggered = []

    def fail_history_insert(mapper, connection, target):
        if target.application_id == app_id:
            failure_triggered.append(True)
            raise RuntimeError(
                "Simulated status history insert failure"
            )

    with TestClient(
        app,
        raise_server_exceptions=False,
    ) as local_client:

        headers = login(
            local_client,
            "recruiter@minita.local",
        )

        event.listen(
            StatusChange,
            "before_insert",
            fail_history_insert,
        )

        try:
            res = local_client.patch(
                f"{BASE}/{app_id}/status",
                headers=headers,
                json={
                    "expectedStatus": "Applied",
                    "status": "Under Review",
                    "confirmed": True,
                },
            )

            assert res.status_code == 500, res.text
            assert failure_triggered == [True]

        finally:
            event.remove(
                StatusChange,
                "before_insert",
                fail_history_insert,
            )

    with SessionLocal() as db:
        application = db.get(Application, app_id)

        assert application.status == "Applied"

        history = db.scalars(
            select(StatusChange).where(
                StatusChange.application_id == app_id
            )
        ).all()

        assert history == []


def test_status_history_persists_after_reload(client, review_data):
    d = review_data
    headers = login(client, "recruiter@minita.local")
    path = f"{BASE}/{d.app_ids[0]}"

    res = client.get(path + "/status-history")
    assert res.status_code == 200, res.text
    assert res.json() == {"items": []}

    transitions = [
        ("Applied", "Under Review"),
        ("Under Review", "Shortlisted"),
    ]

    for previous, target in transitions:
        res = client.patch(
            path + "/status",
            headers=headers,
            json={
                "expectedStatus": previous,
                "status": target,
                "confirmed": True,
            },
        )
        assert res.status_code == 200, res.text

    with TestClient(app) as reloaded:
        login(reloaded, "recruiter@minita.local")
        res = reloaded.get(path + "/status-history")
        assert res.status_code == 200, res.text
        items = res.json()["items"]

        assert len(items) == 2
        assert [
            (item["fromStatus"], item["toStatus"])
            for item in items
        ] == list(reversed(transitions))

        with SessionLocal() as db:
            actor = db.scalar(
                select(StaffUser).where(
                    StaffUser.email == "recruiter@minita.local"
                )
            )
            for item in items:
                assert item["changedBy"] == actor.id
                assert item["changedByName"] == actor.full_name
                assert item["id"]
                assert item["changedAt"]

            assert db.get(Application, d.app_ids[0]).status == "Shortlisted"
            history = db.scalars(
                select(StatusChange).where(
                    StatusChange.application_id == d.app_ids[0]
                )
            ).all()
            assert len(history) == 2

        assert reloaded.get(
            path + "/status-history"
        ).json()["items"] == items


def test_status_history_hm_scope_and_revocation(client, review_data):
    d = review_data
    headers = login(client, "recruiter@minita.local")
    path = f"{BASE}/{d.app_ids[0]}"

    for previous, target in [
        ("Applied", "Under Review"),
        ("Under Review", "Shortlisted"),
    ]:
        res = client.patch(
            path + "/status",
            headers=headers,
            json={
                "expectedStatus": previous,
                "status": target,
                "confirmed": True,
            },
        )
        assert res.status_code == 200, res.text

    with TestClient(app) as hm:
        login(hm, "hm.backend@minita.local")

        res = hm.get(path + "/status-history")
        assert res.status_code == 200, res.text
        assert len(res.json()["items"]) == 2

        assert_error(
            hm.get(f"{BASE}/{d.app_ids[3]}/status-history"),
            403,
            "FORBIDDEN",
        )

        res = client.patch(
            path + "/status",
            headers=headers,
            json={
                "expectedStatus": "Shortlisted",
                "status": "Hired",
                "confirmed": True,
            },
        )
        assert res.status_code == 200, res.text

        assert_error(
            hm.get(path + "/status-history"),
            403,
            "FORBIDDEN",
        )


def test_status_history_hm_denied_non_shortlisted(client, review_data):
    login(client, "hm.backend@minita.local")
    assert_error(
        client.get(
            f"{BASE}/{review_data.app_ids[0]}/status-history"
        ),
        403,
        "FORBIDDEN",
    )


def test_status_history_anonymous_denied(client, review_data):
    assert_error(
        client.get(
            f"{BASE}/{review_data.app_ids[0]}/status-history"
        ),
        401,
        "UNAUTHORIZED",
    )


def test_status_history_missing_application(client, review_data):
    login(client, "recruiter@minita.local")
    assert_error(
        client.get(
            f"{BASE}/missing-{review_data.tag}/status-history"
        ),
        404,
        "APPLICATION_NOT_FOUND",
    )


@pytest.mark.parametrize("role", ["recruiter", "hm"])
def test_status_history_closed_job(client, review_data, role):
    d = review_data

    with SessionLocal.begin() as db:
        job = db.get(Job, d.job_a)
        job.status = "Closed"
        job.closed_at = datetime.now(timezone.utc)

    login(
        client,
        "recruiter@minita.local"
        if role == "recruiter"
        else "hm.backend@minita.local",
    )

    res = client.get(
        f"{BASE}/{d.app_ids[1]}/status-history"
    )
    assert res.status_code == 200, res.text
    assert res.json() == {"items": []}


def test_status_history_expired_session(client, review_data):
    login(client, "recruiter@minita.local")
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

    assert_error(
        client.get(
            f"{BASE}/{review_data.app_ids[0]}/status-history"
        ),
        401,
        "SESSION_EXPIRED",
    )


def test_status_history_reassignment_revokes_access(client, review_data):
    d = review_data
    headers = login(client, "recruiter@minita.local")
    path = f"{BASE}/{d.app_ids[1]}/status-history"

    with TestClient(app) as old_hm, TestClient(app) as new_hm:
        login(old_hm, "hm.backend@minita.local")
        login(new_hm, d.hm2_email)

        assert old_hm.get(path).status_code == 200
        assert_error(new_hm.get(path), 403, "FORBIDDEN")

        res = client.put(
            f"/api/jobs/{d.job_a}/assignments",
            headers=headers,
            json={"hiringManagerIds": ["usr_hm_02"]},
        )
        assert res.status_code == 200, res.text

        assert_error(old_hm.get(path), 403, "FORBIDDEN")
        assert new_hm.get(path).status_code == 200


def test_status_history_after_closed_job_transition(client, review_data):
    d = review_data
    headers = login(client, "recruiter@minita.local")
    path = f"{BASE}/{d.app_ids[0]}"

    with SessionLocal.begin() as db:
        job = db.get(Job, d.job_a)
        job.status = "Closed"
        job.closed_at = datetime.now(timezone.utc)

    res = client.patch(
        path + "/status",
        headers=headers,
        json={
            "expectedStatus": "Applied",
            "status": "Under Review",
            "confirmed": True,
        },
    )
    assert res.status_code == 200, res.text

    res = client.get(path + "/status-history")
    assert res.status_code == 200, res.text

    items = res.json()["items"]
    assert len(items) == 1
    assert items[0]["fromStatus"] == "Applied"
    assert items[0]["toStatus"] == "Under Review"

    with SessionLocal() as db:
        assert db.get(Job, d.job_a).status == "Closed"
        assert db.get(Application, d.app_ids[0]).status == "Under Review"


@pytest.mark.parametrize(
    "app_index,current_status,target_status",
    [
        (0, "Applied", "Under Review"),
        (3, "Shortlisted", "Hired"),
    ],
    ids=["non-shortlisted", "unassigned-job"],
)
def test_out_of_scope_hm_cannot_update_status(
    client, review_data, app_index, current_status, target_status
):
    app_id = review_data.app_ids[app_index]
    headers = login(client, "hm.backend@minita.local")

    res = client.patch(
        f"{BASE}/{app_id}/status",
        headers=headers,
        json={
            "expectedStatus": current_status,
            "status": target_status,
            "confirmed": True,
        },
    )

    assert_error(res, 403, "FORBIDDEN")

    with SessionLocal() as db:
        application = db.get(Application, app_id)
        assert application.status == current_status

        history = db.scalars(
            select(StatusChange).where(
                StatusChange.application_id == app_id
            )
        ).all()

        assert history == []
