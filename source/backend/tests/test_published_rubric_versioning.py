"""Acceptance tests for editing and versioning rubrics on Published jobs."""

from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from app.applications import matching_worker
from app.applications.models import Application, MatchResult
from app.db import SessionLocal
from app.jobs.models import Job, Rubric, RubricCriterion
from app.main import app
from tests.test_applications import make_pdf
from tests.test_staff_applications import assert_error, login

RECRUITER = "recruiter@minita.local"
HIRING_MANAGER = "hm.backend@minita.local"


def _create_published_job(client: TestClient, headers: dict[str, str]) -> dict:
    title = f"Platform Engineer {uuid4().hex[:8]}"
    created = client.post(
        "/api/jobs",
        headers=headers,
        json={
            "title": title,
            "department": "Engineering",
            "location": "Ho Chi Minh City",
            "employmentType": "Full-time",
            "description": "Build reliable Python and PostgreSQL services.",
        },
    )
    assert created.status_code == 201, created.text
    job_id = created.json()["id"]

    saved = client.put(
        f"/api/jobs/{job_id}/rubric",
        headers=headers,
        json={
            "criteria": [
                {
                    "name": "Python",
                    "criterionType": "required_skill",
                    "weight": "60.00",
                    "aliases": ["Python3"],
                    "displayOrder": 1,
                },
                {
                    "name": "PostgreSQL",
                    "criterionType": "required_skill",
                    "weight": "40.00",
                    "aliases": ["Postgres"],
                    "displayOrder": 2,
                },
            ]
        },
    )
    assert saved.status_code == 200, saved.text
    approved = client.post(f"/api/jobs/{job_id}/rubric/approve", headers=headers)
    assert approved.status_code == 200, approved.text
    published = client.post(f"/api/jobs/{job_id}/publish", headers=headers)
    assert published.status_code == 200, published.text

    detail = client.get(f"/api/jobs/{job_id}")
    assert detail.status_code == 200, detail.text
    return detail.json()


def _submit_candidate(
    client: TestClient, slug: str, name: str, email: str, cv_text: str
) -> dict:
    res = client.post(
        f"/api/public/jobs/{slug}/applications",
        data={
            "fullName": name,
            "email": email,
            "phone": "0901234567",
            "consent": "true",
            "answers": "[]",
        },
        files={"cv": ("cv.pdf", make_pdf(cv_text), "application/pdf")},
    )
    assert res.status_code == 201, res.text
    return res.json()


def _cleanup_job(job_id: str) -> None:
    with SessionLocal.begin() as db:
        app_ids = list(
            db.scalars(select(Application.id).where(Application.job_id == job_id))
        )
        if app_ids:
            db.execute(delete(MatchResult).where(MatchResult.application_id.in_(app_ids)))
            db.execute(delete(Application).where(Application.id.in_(app_ids)))
        db.execute(delete(Job).where(Job.id == job_id))


def test_draft_job_approval_is_tied_to_saved_revision(client: TestClient) -> None:
    headers = login(client, RECRUITER)
    created = client.post(
        "/api/jobs", headers=headers,
        json={"title": "Rubric approval check", "description": "Build Python tools."},
    )
    assert created.status_code == 201
    job_id = created.json()["id"]
    url = f"/api/jobs/{job_id}"

    def save(name: str, revision: int) -> dict:
        response = client.put(
            f"{url}/rubric", headers=headers,
            json={"expectedRevision": revision, "criteria": [
                {"name": name, "criterionType": "required_skill", "weight": "100.00"}
            ]},
        )
        assert response.status_code == 200, response.text
        return response.json()["rubric"]

    try:
        previous = save("Python", created.json()["rubric"]["revision"])
        current = save("PostgreSQL", previous["revision"])
        assert_error(client.post(
            f"{url}/rubric/approve", headers=headers,
            json={"expectedRevision": previous["revision"], "expectedRubricId": previous["id"]},
        ), 409, "RUBRIC_REVISION_CONFLICT")
        assert_error(client.post(f"{url}/publish", headers=headers), 409, "JOB_NOT_READY_TO_PUBLISH")
        approved = client.post(
            f"{url}/rubric/approve", headers=headers,
            json={"expectedRevision": current["revision"], "expectedRubricId": current["id"]},
        )
        assert approved.status_code == 200, approved.text
        assert approved.json()["rubric"]["criteria"][0]["name"] == "PostgreSQL"
        assert client.get(url).json()["status"] == "Draft"
        edited = save("TypeScript", approved.json()["rubric"]["revision"])
        assert edited["status"] == "Draft"
        assert_error(client.post(f"{url}/publish", headers=headers), 409, "JOB_NOT_READY_TO_PUBLISH")
    finally:
        _cleanup_job(job_id)


def test_recreated_published_draft_rejects_operations_on_old_id(client: TestClient) -> None:
    headers = login(client, RECRUITER)
    job = _create_published_job(client, headers)
    url = f"/api/jobs/{job['id']}/rubric/draft"
    try:
        first = client.post(url, headers=headers).json()["draftRubric"]
        expected = {"expectedRubricId": first["id"], "expectedRevision": first["revision"]}
        discarded = client.delete(url, headers=headers, params=expected)
        assert discarded.status_code == 200, discarded.text
        replacement = client.post(url, headers=headers).json()["draftRubric"]
        assert replacement["id"] != first["id"]
        assert replacement["revision"] == first["revision"]
        assert_error(client.delete(url, headers=headers, params=expected), 409, "RUBRIC_REVISION_CONFLICT")
        assert_error(client.put(
            url, headers=headers,
            json={**expected, "criteria": [
                {"name": "Changed", "criterionType": "required_skill", "weight": "100.00"}
            ]},
        ), 409, "RUBRIC_REVISION_CONFLICT")
        assert_error(client.post(f"{url}/approve", headers=headers, json=expected), 409, "RUBRIC_REVISION_CONFLICT")
        state = client.get(f"/api/jobs/{job['id']}").json()
        assert state["draftRubric"]["id"] == replacement["id"]
        assert state["rubric"]["id"] == job["rubric"]["id"]
    finally:
        _cleanup_job(job["id"])


def test_seeded_job_preserves_existing_rubric_and_criterion_ids(client: TestClient) -> None:
    login(client, RECRUITER)
    res = client.get("/api/jobs/job_published_01")
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["status"] == "Published"
    assert body["rubric"]["id"] == "rubric_published_01"
    assert body["rubric"]["versionNumber"] == 1
    assert body["rubric"]["status"] == "Approved"
    assert body["draftRubric"] is None
    assert [c["id"] for c in body["rubric"]["criteria"]] == [
        "crit_01",
        "crit_02",
        "crit_03",
    ]


def test_published_rubric_versioning_isolates_old_and_new_applications(
    client: TestClient, tmp_path, monkeypatch
) -> None:
    monkeypatch.setattr(
        "app.applications.router.get_settings",
        lambda: type("TestSettings", (), {"cv_storage_dir": str(tmp_path)})(),
    )
    headers = login(client, RECRUITER)
    job = _create_published_job(client, headers)
    job_id = job["id"]
    slug = job["slug"]
    v1_rubric_id = job["rubric"]["id"]
    v1_criterion_ids = [c["id"] for c in job["rubric"]["criteria"]]

    try:
        # Applicant A submits under v1 before v2 is even started; matching remains queued.
        app_a = _submit_candidate(
            client,
            slug,
            "Applicant A",
            f"a-{uuid4().hex[:8]}@example.com",
            "Built services with Python3 and Postgres.",
        )

        # Recruiter starts edit draft on Published job -> clones v1 to draft v2.
        started = client.post(f"/api/jobs/{job_id}/rubric/draft", headers=headers)
        assert started.status_code == 200, started.text
        started_body = started.json()
        assert started_body["status"] == "Published"
        assert started_body["slug"] == slug
        assert started_body["rubric"]["id"] == v1_rubric_id
        assert started_body["rubric"]["versionNumber"] == 1
        draft = started_body["draftRubric"]
        assert draft is not None
        assert draft["id"] != v1_rubric_id
        assert draft["versionNumber"] == 2
        assert draft["revision"] == 1
        assert draft["status"] == "Draft"
        assert [c["id"] for c in draft["criteria"]] != v1_criterion_ids
        assert [c["aliases"] for c in draft["criteria"]] == [["Python3"], ["Postgres"]]

        # Public job link remains live and Published throughout editing.
        pub = client.get(f"/api/public/jobs/{slug}")
        assert pub.status_code == 200
        assert pub.json()["status"] == "Published"

        # Invalid weight sum on draft fails approval with 422 and keeps v1 active.
        bad_save = client.put(
            f"/api/jobs/{job_id}/rubric/draft",
            headers=headers,
            json={
                "expectedRevision": 1,
                "criteria": [
                    {
                        "name": "Rust",
                        "criterionType": "required_skill",
                        "weight": "80.00",
                        "aliases": [],
                        "displayOrder": 1,
                    }
                ],
            },
        )
        assert bad_save.status_code == 200, bad_save.text
        assert bad_save.json()["draftRubric"]["revision"] == 2
        assert_error(
            client.post(
                f"/api/jobs/{job_id}/rubric/draft/approve",
                headers=headers,
                json={"expectedRevision": 2},
            ),
            422,
            "RUBRIC_WEIGHT_SUM_INVALID",
        )

        # Save valid v2 criteria totaling 100.00 and approve.
        good_save = client.put(
            f"/api/jobs/{job_id}/rubric/draft",
            headers=headers,
            json={
                "expectedRevision": 2,
                "criteria": [
                    {
                        "name": "Rust",
                        "criterionType": "required_skill",
                        "weight": "70.00",
                        "aliases": ["Rustlang"],
                        "displayOrder": 1,
                    },
                    {
                        "name": "Kubernetes",
                        "criterionType": "experience",
                        "weight": "30.00",
                        "minMonths": 12,
                        "aliases": ["K8s"],
                        "displayOrder": 2,
                    },
                ],
            },
        )
        assert good_save.status_code == 200, good_save.text
        assert good_save.json()["draftRubric"]["revision"] == 3

        approved = client.post(
            f"/api/jobs/{job_id}/rubric/draft/approve",
            headers=headers,
            json={"expectedRevision": 3},
        )
        assert approved.status_code == 200, approved.text
        approved_body = approved.json()
        assert approved_body["status"] == "Published"
        assert approved_body["slug"] == slug
        assert approved_body["draftRubric"] is None
        assert approved_body["rubric"]["versionNumber"] == 2
        assert approved_body["rubric"]["status"] == "Approved"
        v2_rubric_id = approved_body["rubric"]["id"]
        assert v2_rubric_id != v1_rubric_id
        assert approved_body["rubricHistory"] == [job["rubric"]]

        third_draft = client.post(f"/api/jobs/{job_id}/rubric/draft", headers=headers)
        assert third_draft.status_code == 200, third_draft.text
        detail = client.get(f"/api/jobs/{job_id}")
        assert detail.status_code == 200, detail.text
        assert detail.json()["draftRubric"]["versionNumber"] == 3
        assert detail.json()["rubric"]["id"] == v2_rubric_id
        assert detail.json()["rubricHistory"] == [job["rubric"]]

        # Verify v1 rubric and criterion IDs remain completely intact in DB.
        with SessionLocal() as db:
            v1_row = db.get(Rubric, v1_rubric_id)
            assert v1_row is not None
            assert v1_row.status == "Approved"
            v1_db_crit_ids = [
                c.id
                for c in db.scalars(
                    select(RubricCriterion)
                    .where(RubricCriterion.rubric_id == v1_rubric_id)
                    .order_by(RubricCriterion.display_order)
                )
            ]
            assert v1_db_crit_ids == v1_criterion_ids

        # Applicant B submits after v2 approval with the same CV as Applicant A.
        app_b = _submit_candidate(
            client,
            slug,
            "Applicant B",
            f"b-{uuid4().hex[:8]}@example.com",
            "Built services with Python3 and Postgres.",
        )

        # Process matching worker AFTER v2 approval for both A and B.
        processed = []
        with SessionLocal() as db:
            for _ in range(10):
                item = matching_worker.process_matching(db, tmp_path)
                if item is None:
                    break
                processed.append(item)
        assert (app_a["applicationId"], "Completed") in processed
        assert (app_b["applicationId"], "Completed") in processed

        # Applicant A must still be evaluated against v1 (100%), Applicant B against v2 (0%).
        detail_a = client.get(f"/api/applications/{app_a['applicationId']}").json()
        detail_b = client.get(f"/api/applications/{app_b['applicationId']}").json()

        assert detail_a["rubricId"] == v1_rubric_id
        assert detail_a["rubricVersion"] == 1
        assert detail_a["matchState"] == "Completed"
        assert detail_a["matchScore"] == 100.0
        assert [e["criterionId"] for e in detail_a["evidence"]] == v1_criterion_ids

        assert detail_b["rubricId"] == v2_rubric_id
        assert detail_b["rubricVersion"] == 2
        assert detail_b["matchState"] == "Completed"
        assert detail_b["matchScore"] == 0.0
        assert [e["criterionLabel"] for e in detail_b["evidence"]] == [
            "Rust",
            "Kubernetes",
        ]

        # Inbox list also surfaces rubricVersion.
        inbox = client.get("/api/applications", params={"jobId": job_id}).json()["items"]
        by_id = {item["id"]: item for item in inbox}
        assert by_id[app_a["applicationId"]]["rubricVersion"] == 1
        assert by_id[app_b["applicationId"]]["rubricVersion"] == 2
    finally:
        _cleanup_job(job_id)


def test_published_rubric_stale_revision_discard_permissions_and_closed_job(
    client: TestClient,
) -> None:
    headers = login(client, RECRUITER)
    job = _create_published_job(client, headers)
    job_id = job["id"]

    try:
        # Hiring Manager cannot start, edit, discard, or approve a rubric draft.
        with TestClient(app) as hm_client:
            hm_headers = login(hm_client, HIRING_MANAGER)
            assert_error(
                hm_client.post(f"/api/jobs/{job_id}/rubric/draft", headers=hm_headers),
                403,
                "FORBIDDEN",
            )
            assert_error(
                hm_client.put(
                    f"/api/jobs/{job_id}/rubric/draft",
                    headers=hm_headers,
                    json={
                        "expectedRevision": 1,
                        "criteria": [
                            {"name": "Go", "criterionType": "required_skill", "weight": "100.00"}
                        ],
                    },
                ),
                403,
                "FORBIDDEN",
            )
            assert_error(
                hm_client.delete(f"/api/jobs/{job_id}/rubric/draft", headers=hm_headers),
                403,
                "FORBIDDEN",
            )
            assert_error(
                hm_client.post(
                    f"/api/jobs/{job_id}/rubric/draft/approve",
                    headers=hm_headers,
                    json={"expectedRevision": 1},
                ),
                403,
                "FORBIDDEN",
            )

        # Two recruiters open draft -> idempotent return with same revision 1.
        draft_1 = client.post(f"/api/jobs/{job_id}/rubric/draft", headers=headers).json()
        draft_2 = client.post(f"/api/jobs/{job_id}/rubric/draft", headers=headers).json()
        assert draft_1["draftRubric"]["id"] == draft_2["draftRubric"]["id"]
        assert draft_1["draftRubric"]["revision"] == 1

        # Recruiter 1 saves -> revision becomes 2.
        save_1 = client.put(
            f"/api/jobs/{job_id}/rubric/draft",
            headers=headers,
            json={
                "expectedRevision": 1,
                "criteria": [
                    {"name": "Go", "criterionType": "required_skill", "weight": "100.00"}
                ],
            },
        )
        assert save_1.status_code == 200
        assert save_1.json()["draftRubric"]["revision"] == 2

        # Recruiter 2 attempts save and approve with stale revision 1 -> 409 conflict.
        assert_error(
            client.put(
                f"/api/jobs/{job_id}/rubric/draft",
                headers=headers,
                json={
                    "expectedRevision": 1,
                    "criteria": [
                        {"name": "Java", "criterionType": "required_skill", "weight": "100.00"}
                    ],
                },
            ),
            409,
            "RUBRIC_REVISION_CONFLICT",
        )
        assert_error(
            client.post(
                f"/api/jobs/{job_id}/rubric/draft/approve",
                headers=headers,
                json={"expectedRevision": 1},
            ),
            409,
            "RUBRIC_REVISION_CONFLICT",
        )
        assert_error(
            client.delete(
                f"/api/jobs/{job_id}/rubric/draft",
                headers=headers,
                params={"expectedRevision": 1},
            ),
            409,
            "RUBRIC_REVISION_CONFLICT",
        )

        # Discard draft with matching revision -> clears draft, keeps v1 active.
        discarded = client.delete(
            f"/api/jobs/{job_id}/rubric/draft",
            headers=headers,
            params={"expectedRevision": 2},
        )
        assert discarded.status_code == 200, discarded.text
        assert discarded.json()["draftRubric"] is None
        assert discarded.json()["rubric"]["versionNumber"] == 1

        # Start another draft, then close the job -> draft discarded and edits blocked on Closed job.
        restarted = client.post(f"/api/jobs/{job_id}/rubric/draft", headers=headers)
        assert restarted.status_code == 200
        assert restarted.json()["draftRubric"] is not None

        closed = client.post(f"/api/jobs/{job_id}/close", headers=headers)
        assert closed.status_code == 200
        assert closed.json()["status"] == "Closed"
        assert closed.json()["draftRubric"] is None
        assert closed.json()["rubric"]["versionNumber"] == 1

        assert_error(
            client.post(f"/api/jobs/{job_id}/rubric/draft", headers=headers),
            409,
            "JOB_CLOSED",
        )
        assert_error(
            client.put(
                f"/api/jobs/{job_id}/rubric/draft",
                headers=headers,
                json={
                    "expectedRevision": 1,
                    "criteria": [
                        {"name": "Go", "criterionType": "required_skill", "weight": "100.00"}
                    ],
                },
            ),
            409,
            "JOB_CLOSED",
        )
        assert_error(
            client.post(
                f"/api/jobs/{job_id}/rubric/draft/approve",
                headers=headers,
                json={"expectedRevision": 1},
            ),
            409,
            "JOB_CLOSED",
        )
    finally:
        _cleanup_job(job_id)
