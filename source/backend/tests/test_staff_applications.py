"""Applicant Review integration tests (PA5, Pending matching stage).

Run against an isolated migrated PostgreSQL test database only.
TC-03/04/18 partial coverage; CV privacy NFR-06.
Completed/Failed matching and status mutations need separate integration tests.
"""
from datetime import datetime, timedelta, timezone
from io import BytesIO
from types import SimpleNamespace
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfWriter
from sqlalchemy import delete, select

from app.applications.models import Application, ApplicationWorkItem
from app.applications.staff_schemas import ApplicantSummaryOut
from app.auth.models import StaffSession
from app.auth.security import hash_token
from app.db import SessionLocal
from app.jobs.models import Job, JobAssignment, Rubric, StaffUser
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


def test_score_sort_unavailable_until_matching_integration(client):
    login(client, "recruiter@minita.local")
    assert_error(client.get(BASE, params={"sort": "match_score"}), 503, "MATCH_SORT_UNAVAILABLE")
