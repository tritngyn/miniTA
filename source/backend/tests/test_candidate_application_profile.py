"""Acceptance tests for the expanded candidate application profile and CV download."""

from datetime import datetime, timedelta, timezone
import logging
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from app.applications.models import (
    Application,
    ApplicationNote,
    ApplicationWorkItem,
    MatchResult,
    Scorecard,
)
from app.auth.models import StaffSession
from app.auth.security import hash_token
from app.config import Settings
from app.db import SessionLocal
from app.jobs.models import Job, StaffUser, Workspace
from app.main import app
from app.tracking import router as tracking_router, worker as tracking_worker
from app.tracking.models import ApplicationTrackingToken
from tests.test_applications import make_pdf
from tests.test_staff_applications import login

RECRUITER = "recruiter@minita.local"
VIEW_URL = "/api/public/tracking/view"
CV_URL = "/api/public/tracking/cv"


def _issue_tracking_token(monkeypatch, reference_code: str) -> str:
    tokens: list[str] = []
    monkeypatch.setattr(
        tracking_worker, "send_tracking_email", lambda _, _recipient, raw: tokens.append(raw)
    )
    with SessionLocal() as db:
        result = tracking_worker.process_initial_email(db, Settings(), reference_code)
    assert result == (reference_code, "Sent")
    assert len(tokens) == 1
    return tokens[0]


def _cleanup_application(app_id: str) -> None:
    with SessionLocal.begin() as db:
        db.execute(delete(Scorecard).where(Scorecard.application_id == app_id))
        db.execute(delete(ApplicationNote).where(ApplicationNote.application_id == app_id))
        db.execute(delete(MatchResult).where(MatchResult.application_id == app_id))
        db.execute(delete(Application).where(Application.id == app_id))


def _cleanup_workspace(workspace_id: str) -> None:
    with SessionLocal.begin() as db:
        job_ids = list(db.scalars(select(Job.id).where(Job.workspace_id == workspace_id)))
        if job_ids:
            app_ids = list(
                db.scalars(select(Application.id).where(Application.job_id.in_(job_ids)))
            )
            if app_ids:
                db.execute(delete(Scorecard).where(Scorecard.application_id.in_(app_ids)))
                db.execute(delete(ApplicationNote).where(ApplicationNote.application_id.in_(app_ids)))
                db.execute(delete(MatchResult).where(MatchResult.application_id.in_(app_ids)))
                db.execute(delete(Application).where(Application.id.in_(app_ids)))
            db.execute(delete(Job).where(Job.id.in_(job_ids)))
        user_ids = list(
            db.scalars(select(StaffUser.id).where(StaffUser.workspace_id == workspace_id))
        )
        if user_ids:
            db.execute(delete(StaffSession).where(StaffSession.user_id.in_(user_ids)))
            db.execute(delete(StaffUser).where(StaffUser.id.in_(user_ids)))
        db.execute(delete(Workspace).where(Workspace.id == workspace_id))


def test_candidate_profile_snapshot_cv_download_privacy_and_closed_job(
    client: TestClient, tmp_path, monkeypatch, caplog
) -> None:
    settings_stub = lambda: Settings(cv_storage_dir=str(tmp_path))
    monkeypatch.setattr("app.applications.router.get_settings", settings_stub)
    monkeypatch.setattr("app.tracking.router.get_settings", settings_stub)

    tag = uuid4().hex[:8]
    recruiter_headers = login(client, RECRUITER)
    created = client.post(
        "/api/jobs",
        headers=recruiter_headers,
        json={
            "title": f"Cloud Platform Engineer {tag}",
            "department": "Infrastructure",
            "location": "Ho Chi Minh City (Hybrid)",
            "employmentType": "Full-time",
            "description": "Original public JD describing infrastructure work.",
            "requiredQualifications": "INTERNAL SCORING ONLY: Terraform, Python",
            "screeningQuestions": [
                {"prompt": "Years of Linux experience?", "isRequired": True, "displayOrder": 1},
                {"prompt": "Preferred start date?", "isRequired": False, "displayOrder": 2},
            ],
        },
    )
    assert created.status_code == 201, created.text
    job = created.json()
    job_id = job["id"]
    slug = job["slug"]
    q1_id = job["screeningQuestions"][0]["id"]
    q2_id = job["screeningQuestions"][1]["id"]

    app_id: str | None = None
    try:
        assert client.put(
            f"/api/jobs/{job_id}/rubric",
            headers=recruiter_headers,
            json={
                "criteria": [
                    {"name": "Terraform", "criterionType": "required_skill", "weight": "100.00"}
                ]
            },
        ).status_code == 200
        assert client.post(f"/api/jobs/{job_id}/rubric/approve", headers=recruiter_headers).status_code == 200
        assert client.post(f"/api/jobs/{job_id}/publish", headers=recruiter_headers).status_code == 200

        pdf_bytes = make_pdf(f"Fictional candidate CV payload {tag}")
        candidate_email = f"nguyen.fictional.{tag}@example.com"
        candidate_phone = "+84 901 234 567"

        submitted = client.post(
            f"/api/public/jobs/{slug}/applications",
            data={
                "fullName": "Nguyen Minh Fictional",
                "email": candidate_email,
                "phone": candidate_phone,
                "consent": "true",
                "answers": (
                    f'[{{"questionId":"{q1_id}","answer":"3 years with Ubuntu and CentOS"}},'
                    f'{{"questionId":"{q2_id}","answer":"Next month"}}]'
                ),
            },
            files={"cv": ("minh-cv-2026.pdf", pdf_bytes, "application/pdf")},
        )
        assert submitted.status_code == 201, submitted.text
        app_id = submitted.json()["applicationId"]
        ref_code = submitted.json()["referenceCode"]

        # Add internal review records (notes, scorecard, match result) that MUST NEVER leak to candidate.
        assert client.post(
            f"/api/applications/{app_id}/notes",
            headers=recruiter_headers,
            json={"body": "SUPER SECRET INTERNAL RECRUITER NOTE"},
        ).status_code == 201
        assert client.post(
            f"/api/applications/{app_id}/scorecards",
            headers=recruiter_headers,
            json={
                "ratings": [
                    {"criterion": c, "rating": 4}
                    for c in ("communication", "craft", "collaboration", "ownership")
                ],
                "comments": "INTERNAL SCORECARD COMMENT",
                "recommendation": "Recommend Hire",
            },
        ).status_code == 201
        with SessionLocal.begin() as db:
            application = db.get(Application, app_id)
            db.add(
                MatchResult(
                    id=f"match_{uuid4().hex}",
                    application_id=app_id,
                    rubric_id=application.rubric_id,
                    result_state="Completed",
                    score_percent=88.5,
                )
            )

        raw_token = _issue_tracking_token(monkeypatch, ref_code)

        # Close the job AND mutate DB description to prove snapshot + Closed job visibility.
        assert client.post(f"/api/jobs/{job_id}/close", headers=recruiter_headers).status_code == 200
        with SessionLocal.begin() as db:
            db.get(Job, job_id).description = "Mutated after submission"

        # 1. View candidate application profile via body token.
        with caplog.at_level(logging.DEBUG):
            view_res = client.post(VIEW_URL, json={"token": raw_token})
        assert view_res.status_code == 200, view_res.text
        assert view_res.headers["cache-control"] == "no-store"
        assert view_res.headers["referrer-policy"] == "no-referrer"

        body = view_res.json()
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
        assert body["referenceCode"] == ref_code
        assert body["fullName"] == "Nguyen Minh Fictional"
        assert body["email"] == candidate_email
        assert body["phone"] == candidate_phone
        assert body["officialStatus"] == "Applied"
        assert datetime.fromisoformat(body["submittedAt"]).tzinfo is not None
        assert datetime.fromisoformat(body["linkExpiresAt"]).tzinfo is not None
        assert body["job"] == {
            "title": f"Cloud Platform Engineer {tag}",
            "department": "Infrastructure",
            "location": "Ho Chi Minh City (Hybrid)",
            "employmentType": "Full-time",
            "description": "Original public JD describing infrastructure work.",
            "status": "Closed",
        }
        assert body["cv"] == {"filename": "minh-cv-2026.pdf", "sizeBytes": len(pdf_bytes)}
        assert body["answers"] == [
            {
                "questionId": q1_id,
                "prompt": "Years of Linux experience?",
                "answer": "3 years with Ubuntu and CentOS",
            },
            {
                "questionId": q2_id,
                "prompt": "Preferred start date?",
                "answer": "Next month",
            },
        ]

        # Confirm zero internal review data leaked anywhere in JSON.
        serialized = view_res.text
        for secret in (
            "SUPER SECRET INTERNAL RECRUITER NOTE",
            "INTERNAL SCORECARD COMMENT",
            "INTERNAL SCORING ONLY",
            "Recommend Hire",
            "88.5",
            "cv_key",
            "rubricId",
            "workspaceId",
        ):
            assert secret not in serialized

        # 2. Download submitted CV via JSON body AND via X-Tracking-Token header -> exact PDF bytes!
        dl_body = client.post(CV_URL, json={"token": raw_token})
        assert dl_body.status_code == 200, dl_body.text
        assert dl_body.headers["content-type"] == "application/pdf"
        assert dl_body.headers["cache-control"] == "no-store"
        assert dl_body.headers["referrer-policy"] == "no-referrer"
        assert dl_body.headers["x-content-type-options"] == "nosniff"
        assert 'attachment; filename="minh-cv-2026.pdf"' in dl_body.headers["content-disposition"]
        assert dl_body.content == pdf_bytes

        dl_header = client.post(CV_URL, headers={"X-Tracking-Token": raw_token})
        assert dl_header.status_code == 200
        assert dl_header.content == pdf_bytes

        # Client cannot inject file path or applicationId into CV download request.
        for bad_payload in (
            {"token": raw_token, "path": "/etc/passwd"},
            {"token": raw_token, "cvKey": "other.pdf"},
            {"token": raw_token, "applicationId": app_id},
        ):
            assert client.post(CV_URL, json=bad_payload).status_code == 422

        # 3. Missing CV file on disk returns clean 404 CV_NOT_FOUND with no-store.
        with SessionLocal() as db:
            cv_key = db.get(Application, app_id).cv_key
        (tmp_path / cv_key).unlink()
        missing_cv = client.post(CV_URL, json={"token": raw_token})
        assert missing_cv.status_code == 404
        assert missing_cv.headers["cache-control"] == "no-store"
        assert missing_cv.json()["code"] == "CV_NOT_FOUND"
        assert str(tmp_path) not in missing_cv.text
        assert cv_key not in missing_cv.text

        # 4. Sensitive data never appears in logs.
        all_logs = "\n".join(record.getMessage() for record in caplog.records)
        assert raw_token not in all_logs
        assert candidate_email not in all_logs
        assert candidate_phone not in all_logs
    finally:
        if app_id:
            _cleanup_application(app_id)
        with SessionLocal.begin() as db:
            db.execute(delete(Job).where(Job.id == job_id))


def test_cross_workspace_isolation_legacy_fallback_and_token_states(
    tmp_path, monkeypatch
) -> None:
    settings_stub = lambda: Settings(cv_storage_dir=str(tmp_path))
    monkeypatch.setattr("app.applications.router.get_settings", settings_stub)
    monkeypatch.setattr("app.tracking.router.get_settings", settings_stub)

    tag = uuid4().hex[:8]
    other_ws_id: str | None = None
    legacy_app_id = f"app_legacy_{tag}"
    ws_b_app_id: str | None = None

    try:
        # 1. Create a legacy application (job_snapshot=None) on default workspace job_published_01.
        legacy_pdf = make_pdf(f"Legacy workspace A PDF {tag}")
        legacy_cv_key = f"legacy_{tag}.pdf"
        (tmp_path / legacy_cv_key).write_bytes(legacy_pdf)
        with SessionLocal.begin() as db:
            job_a = db.get(Job, "job_published_01")
            db.add(
                Application(
                    id=legacy_app_id,
                    reference_code=f"APP-LEG-{tag.upper()}",
                    job_id=job_a.id,
                    rubric_id=job_a.rubric.id,
                    full_name="Legacy Applicant A",
                    email=f"legacy-a-{tag}@example.com",
                    email_normalized=f"legacy-a-{tag}@example.com",
                    phone="0900000001",
                    answers=[],
                    job_snapshot=None,
                    consented_at=datetime.now(timezone.utc),
                    cv_key=legacy_cv_key,
                    cv_filename="legacy-a.pdf",
                    cv_size=len(legacy_pdf),
                )
            )
            db.flush()
            db.add(ApplicationWorkItem(application_id=legacy_app_id, kind="Email"))
        token_a = _issue_tracking_token(monkeypatch, f"APP-LEG-{tag.upper()}")

        # 2. Create a second workspace via Recruiter signup, publish a job, submit Application B.
        with TestClient(app) as ws_b_client:
            signed = ws_b_client.post(
                "/api/auth/signup",
                json={
                    "fullName": "Workspace B Owner",
                    "email": f"owner-b-{tag}@workspaceb.test",
                    "password": "Password123!",
                    "workspaceName": f"Workspace B {tag}",
                },
            )
            assert signed.status_code == 201, signed.text
            other_ws_id = signed.json()["user"]["workspaceId"]
            headers_b = {"X-CSRF-Token": signed.json()["csrfToken"]}

            job_b = ws_b_client.post(
                "/api/jobs",
                headers=headers_b,
                json={
                    "title": f"Workspace B Designer {tag}",
                    "department": "Design",
                    "location": "Remote",
                    "employmentType": "Contract",
                    "description": "Design systems for Workspace B.",
                },
            ).json()
            assert ws_b_client.put(
                f"/api/jobs/{job_b['id']}/rubric",
                headers=headers_b,
                json={
                    "criteria": [
                        {"name": "Figma", "criterionType": "required_skill", "weight": "100.00"}
                    ]
                },
            ).status_code == 200
            assert ws_b_client.post(f"/api/jobs/{job_b['id']}/rubric/approve", headers=headers_b).status_code == 200
            assert ws_b_client.post(f"/api/jobs/{job_b['id']}/publish", headers=headers_b).status_code == 200

            pdf_b = make_pdf(f"Workspace B Candidate PDF {tag}")
            sub_b = ws_b_client.post(
                f"/api/public/jobs/{job_b['slug']}/applications",
                data={
                    "fullName": "Applicant B Other Workspace",
                    "email": f"cand-b-{tag}@example.com",
                    "phone": "0900000002",
                    "consent": "true",
                    "answers": "[]",
                },
                files={"cv": ("workspace-b-cv.pdf", pdf_b, "application/pdf")},
            )
            assert sub_b.status_code == 201, sub_b.text
            ws_b_app_id = sub_b.json()["applicationId"]
            ref_b = sub_b.json()["referenceCode"]
        token_b = _issue_tracking_token(monkeypatch, ref_b)

        # 3. Verify strict token-to-application isolation across workspaces & legacy fallback.
        with TestClient(app) as public:
            res_a = public.post(VIEW_URL, json={"token": token_a})
            assert res_a.status_code == 200, res_a.text
            assert res_a.json()["fullName"] == "Legacy Applicant A"
            assert res_a.json()["job"]["title"] == "Backend Engineer (Python / FastAPI)"
            assert public.post(CV_URL, json={"token": token_a}).content == legacy_pdf

            res_b = public.post(VIEW_URL, json={"token": token_b})
            assert res_b.status_code == 200, res_b.text
            assert res_b.json()["fullName"] == "Applicant B Other Workspace"
            assert res_b.json()["job"]["title"] == f"Workspace B Designer {tag}"
            assert public.post(CV_URL, json={"token": token_b}).content == pdf_b

            # Fake token -> 404 on both /view and /cv.
            assert public.post(VIEW_URL, json={"token": "fake-token-xyz"}).status_code == 404
            assert public.post(CV_URL, json={"token": "fake-token-xyz"}).status_code == 404

            # Expired token (>72h) -> 410 on both /view and /cv.
            with SessionLocal() as db:
                tok_b_row = db.get(ApplicationTrackingToken, hash_token(token_b))
                expires_b = tok_b_row.expires_at
            monkeypatch.setattr(tracking_router, "utc_now", lambda: expires_b + timedelta(seconds=1))
            assert public.post(VIEW_URL, json={"token": token_b}).status_code == 410
            assert public.post(CV_URL, json={"token": token_b}).status_code == 410

            # Recovery after 72h revokes old token and issues a working replacement for /view and /cv.
            challenges: list[str] = []
            replacements: list[str] = []
            monkeypatch.setattr(
                tracking_router,
                "send_recovery_challenge_email",
                lambda _, _rec, ch: challenges.append(ch),
            )
            monkeypatch.setattr(
                tracking_router,
                "send_tracking_email",
                lambda _, _rec, raw: replacements.append(raw),
            )
            assert public.post(
                "/api/public/tracking/recovery/request",
                json={"referenceCode": ref_b, "email": f"cand-b-{tag}@example.com"},
            ).status_code == 202
            assert public.post(
                "/api/public/tracking/recovery/verify",
                json={"challenge": challenges[0]},
            ).status_code == 200
            new_token_b = replacements[0]

            # Old revoked token -> 404 on both /view and /cv.
            assert public.post(VIEW_URL, json={"token": token_b}).status_code == 404
            assert public.post(CV_URL, json={"token": token_b}).status_code == 404
            # New token works for both /view and /cv!
            assert public.post(VIEW_URL, json={"token": new_token_b}).status_code == 200
            assert public.post(CV_URL, json={"token": new_token_b}).content == pdf_b
    finally:
        _cleanup_application(legacy_app_id)
        if other_ws_id:
            _cleanup_workspace(other_ws_id)
