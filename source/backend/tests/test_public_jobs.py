from fastapi.testclient import TestClient

from app.db import SessionLocal, engine
from app.jobs.models import Job, JobAssignment
from app.seed import seed_database


def test_seed_is_idempotent() -> None:
    with SessionLocal() as db:
        first = seed_database(db)
        second = seed_database(db)
        assert first == second
        assert first["jobs"] >= 2


def test_seed_does_not_restore_removed_manager_assignment() -> None:
    with engine.connect() as connection, connection.begin() as transaction:
        with SessionLocal(bind=connection, join_transaction_mode="create_savepoint") as db:
            assignment = db.get(JobAssignment, "assign_01")
            assert assignment is not None
            db.delete(assignment)
            db.commit()

            seed_database(db)
            assert db.get(JobAssignment, "assign_01") is None
        transaction.rollback()


def test_get_published_public_job(client: TestClient) -> None:
    response = client.get("/api/public/jobs/backend-engineer-2026")
    assert response.status_code == 200
    body = response.json()
    assert body["slug"] == "backend-engineer-2026"
    assert body["status"] == "Published"
    assert "title" in body
    assert "description" in body
    assert "created_by_id" not in body
    assert len(body["screeningQuestions"]) == 2
    assert body["screeningQuestions"][0]["isRequired"] is True


def test_get_closed_public_job(client: TestClient) -> None:
    with SessionLocal() as db:
        job = db.get(Job, "job_published_01")
        assert job is not None
        original_status = job.status
        job.status = "Closed"
        db.commit()

    try:
        response = client.get("/api/public/jobs/backend-engineer-2026")
        assert response.status_code == 200
        assert response.json()["status"] == "Closed"
    finally:
        with SessionLocal() as db:
            job = db.get(Job, "job_published_01")
            if job is not None:
                job.status = original_status
                db.commit()


def test_get_draft_job_returns_404(client: TestClient) -> None:
    response = client.get("/api/public/jobs/frontend-engineer-draft")
    assert response.status_code == 404
    body = response.json()
    assert body["code"] == "JOB_NOT_FOUND"


def test_get_unknown_slug_returns_404(client: TestClient) -> None:
    response = client.get("/api/public/jobs/non-existent-slug")
    assert response.status_code == 404
    body = response.json()
    assert body["code"] == "JOB_NOT_FOUND"
