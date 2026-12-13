from datetime import datetime
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete

from app.db import SessionLocal
from app.jobs.models import Job, StaffUser
from app.main import app


def _login(client: TestClient, email: str) -> str:
    res = client.post(
        "/api/auth/login",
        json={"email": email, "password": "Password123!"},
    )
    assert res.status_code == 200
    return res.json()["csrfToken"]


def test_hiring_manager_directory_requires_recruiter_and_filters_accounts(client):
    url = "/api/jobs/hiring-managers"
    assert client.get(url).status_code == 401
    _login(client, "hm.backend@minita.local")
    assert client.get(url).status_code == 403
    _login(client, "recruiter@minita.local")

    inactive_id = f"inactive_{uuid4().hex}"
    with SessionLocal.begin() as db:
        db.add(StaffUser(
            id=inactive_id, email=f"{inactive_id}@minita.local",
            full_name="Inactive Hiring Manager", role="HiringManager",
            password_hash="unused", is_active=False,
        ))
    try:
        response = client.get(url)
        assert response.status_code == 200
        managers = {manager["id"]: manager for manager in response.json()}
        assert {"usr_hm_01", "usr_hm_02"} <= managers.keys()
        assert {"usr_recruiter_01", inactive_id}.isdisjoint(managers)
        assert managers["usr_hm_01"]["email"] == "hm.backend@minita.local"
    finally:
        with SessionLocal.begin() as db:
            db.execute(delete(StaffUser).where(StaffUser.id == inactive_id))


@pytest.mark.parametrize("status", ["Draft", "Published", "Closed"])
def test_reassignment_persists_history_and_changes_access(client, status):
    headers = {"X-CSRF-Token": _login(client, "recruiter@minita.local")}
    created = client.post(
        "/api/jobs", headers=headers,
        json={"title": f"Assignment test {status}", "description": "Test reassignment"},
    )
    assert created.status_code == 201
    job = created.json()
    job_id = job["id"]
    job_url = f"/api/jobs/{job_id}"
    assignments_url = f"{job_url}/assignments"
    history_url = f"{job_url}/assignment-history"

    try:
        with SessionLocal.begin() as db:
            db.get(Job, job_id).status = status

        assert client.get(history_url).json() == []
        assert client.get("/api/jobs/missing-job/assignment-history").status_code == 404
        assert client.put(assignments_url, json={"hiringManagerIds": []}).status_code == 403

        first = client.put(
            assignments_url, headers=headers, json={"hiringManagerIds": ["usr_hm_01"]}
        )
        assert first.status_code == 200
        assert first.json()["status"] == status
        previous = first.json()["assignedManagers"]

        with TestClient(app) as old_manager, TestClient(app) as new_manager:
            old_headers = {"X-CSRF-Token": _login(old_manager, "hm.backend@minita.local")}
            _login(new_manager, "hm.frontend@minita.local")
            assert old_manager.get(job_url).status_code == 200
            assert new_manager.get(job_url).status_code == 403
            assert job_id not in {row["id"] for row in new_manager.get("/api/jobs").json()}
            assert old_manager.get(history_url).status_code == 403
            assert old_manager.put(
                assignments_url, headers=old_headers, json={"hiringManagerIds": []}
            ).status_code == 403

            invalid = client.put(
                assignments_url, headers=headers,
                json={"hiringManagerIds": ["usr_hm_02", "usr_recruiter_01"]},
            )
            assert invalid.status_code == 422
            assert invalid.json()["code"] == "INVALID_HIRING_MANAGER"
            assert "hiringManagerIds" in invalid.json()["fieldErrors"]
            assert old_manager.get(job_url).status_code == 200
            assert new_manager.get(job_url).status_code == 403
            assert len(client.get(history_url).json()) == 1

            payload = {"hiringManagerIds": ["usr_hm_02", "usr_hm_02"]}
            updated = client.put(assignments_url, headers=headers, json=payload)
            assert updated.status_code == 200
            assert updated.json()["status"] == status
            assert updated.json()["rubric"] == job["rubric"]
            current = updated.json()["assignedManagers"]
            assert [manager["id"] for manager in current] == ["usr_hm_02"]
            assert old_manager.get(job_url).status_code == 403
            assert job_id not in {row["id"] for row in old_manager.get("/api/jobs").json()}
            assert new_manager.get(job_url).status_code == 200
            assert job_id in {row["id"] for row in new_manager.get("/api/jobs").json()}

            assert client.put(assignments_url, headers=headers, json=payload).status_code == 200
            changes = client.get(history_url).json()
            assert len(changes) == 2
            assert changes[0]["previousManagers"] == []
            assert changes[0]["assignedManagers"] == changes[1]["previousManagers"] == previous
            assert changes[1]["assignedManagers"] == current
            assert changes[1]["changedBy"] == {
                "id": "usr_recruiter_01",
                "name": "Minh Anh (Recruiter)",
            }
            assert datetime.fromisoformat(changes[1]["changedAt"]).utcoffset() is not None

            cleared = client.put(assignments_url, headers=headers, json={"hiringManagerIds": []})
            assert cleared.status_code == 200
            assert cleared.json()["assignedManagers"] == []
            assert new_manager.get(job_url).status_code == 403
            assert job_id not in {row["id"] for row in new_manager.get("/api/jobs").json()}
            assert client.get(history_url).json()[-1]["assignedManagers"] == []
    finally:
        with SessionLocal.begin() as db:
            db.execute(delete(Job).where(Job.id == job_id))


def test_hiring_manager_cannot_create_or_publish_job(client: TestClient) -> None:
    csrf = _login(client, "hm.backend@minita.local")

    create_res = client.post(
        "/api/jobs",
        headers={"X-CSRF-Token": csrf},
        json={
            "title": "Unauthorized Job",
            "description": "Should fail",
        },
    )
    assert create_res.status_code == 403

    # HM1 is assigned to job_published_01, not job_draft_01
    list_res = client.get("/api/jobs")
    assert list_res.status_code == 200
    job_ids = {j["id"] for j in list_res.json()}
    assert "job_published_01" in job_ids
    assert "job_draft_01" not in job_ids

    unassigned = client.get("/api/jobs/job_draft_01")
    assert unassigned.status_code == 403


def test_recruiter_draft_rubric_approve_and_publish_lifecycle(
    client: TestClient,
) -> None:
    csrf = _login(client, "recruiter@minita.local")
    headers = {"X-CSRF-Token": csrf}

    # 1. Create Draft job
    create_res = client.post(
        "/api/jobs",
        headers=headers,
        json={
            "title": "Data Engineer 2026",
            "department": "Data",
            "location": "Ho Chi Minh City",
            "employmentType": "Full-time",
            "description": "Build ETL pipelines and analytics tables.",
            "screeningQuestions": [
                {"prompt": "SQL experience?", "isRequired": True, "displayOrder": 1}
            ],
        },
    )
    assert create_res.status_code == 201
    job = create_res.json()
    job_id = job["id"]
    slug = job["slug"]
    assert job["status"] == "Draft"

    # Draft job is not visible on public endpoint
    assert client.get(f"/api/public/jobs/{slug}").status_code == 404

    # 2. Assign Hiring Manager
    assign_res = client.put(
        f"/api/jobs/{job_id}/assignments",
        headers=headers,
        json={"hiringManagerIds": ["usr_hm_01"]},
    )
    assert assign_res.status_code == 200
    assert [m["id"] for m in assign_res.json()["assignedManagers"]] == ["usr_hm_01"]

    # 3. Publish fails before rubric is Approved
    premature_pub = client.post(f"/api/jobs/{job_id}/publish", headers=headers)
    assert premature_pub.status_code == 409
    assert premature_pub.json()["code"] == "JOB_NOT_READY_TO_PUBLISH"

    # 4. Set rubric with invalid sum (90.00) -> approve fails with 422
    bad_rubric = client.put(
        f"/api/jobs/{job_id}/rubric",
        headers=headers,
        json={
            "criteria": [
                {
                    "name": "Python",
                    "criterionType": "required_skill",
                    "weight": "50.00",
                    "displayOrder": 1,
                },
                {
                    "name": "SQL",
                    "criterionType": "required_skill",
                    "weight": "40.00",
                    "displayOrder": 2,
                },
            ]
        },
    )
    assert bad_rubric.status_code == 200
    bad_approve = client.post(f"/api/jobs/{job_id}/rubric/approve", headers=headers)
    assert bad_approve.status_code == 422
    assert bad_approve.json()["code"] == "RUBRIC_WEIGHT_SUM_INVALID"

    # 5. Set rubric with exact sum 100.00 and approve
    good_rubric = client.put(
        f"/api/jobs/{job_id}/rubric",
        headers=headers,
        json={
            "criteria": [
                {
                    "name": "Python",
                    "criterionType": "required_skill",
                    "weight": "50.00",
                    "displayOrder": 1,
                },
                {
                    "name": "SQL",
                    "criterionType": "required_skill",
                    "weight": "30.00",
                    "displayOrder": 2,
                },
                {
                    "name": "Data Engineering Experience",
                    "criterionType": "experience",
                    "weight": "20.00",
                    "minMonths": 12,
                    "displayOrder": 3,
                },
            ]
        },
    )
    assert good_rubric.status_code == 200

    approve_res = client.post(f"/api/jobs/{job_id}/rubric/approve", headers=headers)
    assert approve_res.status_code == 200
    assert approve_res.json()["rubric"]["status"] == "Approved"

    # 6. Editing an approved rubric while job is Draft resets rubric to Draft
    reset_rubric = client.put(
        f"/api/jobs/{job_id}/rubric",
        headers=headers,
        json={
            "criteria": [
                {
                    "name": "Python & SQL",
                    "criterionType": "required_skill",
                    "weight": "100.00",
                    "displayOrder": 1,
                }
            ]
        },
    )
    assert reset_rubric.status_code == 200
    assert reset_rubric.json()["rubric"]["status"] == "Draft"

    # Re-approve and publish
    reapprove = client.post(f"/api/jobs/{job_id}/rubric/approve", headers=headers)
    assert reapprove.status_code == 200
    pub_res = client.post(f"/api/jobs/{job_id}/publish", headers=headers)
    assert pub_res.status_code == 200
    pub_body = pub_res.json()
    assert pub_body["status"] == "Published"
    assert pub_body["publicUrl"] == f"/jobs/{slug}"

    # 7. Public endpoint now returns 200, and Draft edits are blocked (409)
    public_res = client.get(f"/api/public/jobs/{slug}")
    assert public_res.status_code == 200
    assert public_res.json()["status"] == "Published"

    edit_after_pub = client.patch(
        f"/api/jobs/{job_id}",
        headers=headers,
        json={"title": "Cannot Edit"},
    )
    assert edit_after_pub.status_code == 409
    assert edit_after_pub.json()["code"] == "JOB_NOT_DRAFT"
