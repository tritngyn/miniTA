"""Acceptance tests for Recruiter self-signup, workspace isolation, and invitations."""

from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone
from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import delete, select

from app.auth.models import StaffSession, WorkspaceInvitation
from app.db import SessionLocal
from app.jobs.models import Job, StaffUser, Workspace
from app.main import app
from tests.test_applications import make_pdf
from tests.test_staff_applications import assert_error, login

DEFAULT_RECRUITER = "recruiter@minita.local"
DEFAULT_HM = "hm.backend@minita.local"


def _cleanup_workspace(workspace_id: str) -> None:
    with SessionLocal.begin() as db:
        job_ids = list(
            db.scalars(select(Job.id).where(Job.workspace_id == workspace_id))
        )
        if job_ids:
            from app.applications.models import Application, ApplicationNote, MatchResult, Scorecard, StatusChange

            app_ids = list(
                db.scalars(select(Application.id).where(Application.job_id.in_(job_ids)))
            )
            if app_ids:
                db.execute(delete(Scorecard).where(Scorecard.application_id.in_(app_ids)))
                db.execute(delete(ApplicationNote).where(ApplicationNote.application_id.in_(app_ids)))
                db.execute(delete(StatusChange).where(StatusChange.application_id.in_(app_ids)))
                db.execute(delete(MatchResult).where(MatchResult.application_id.in_(app_ids)))
                db.execute(delete(Application).where(Application.id.in_(app_ids)))
            db.execute(delete(Job).where(Job.id.in_(job_ids)))
        db.execute(
            delete(WorkspaceInvitation).where(
                WorkspaceInvitation.workspace_id == workspace_id
            )
        )
        user_ids = list(
            db.scalars(select(StaffUser.id).where(StaffUser.workspace_id == workspace_id))
        )
        if user_ids:
            db.execute(delete(StaffSession).where(StaffSession.user_id.in_(user_ids)))
            db.execute(delete(StaffUser).where(StaffUser.id.in_(user_ids)))
        db.execute(delete(Workspace).where(Workspace.id == workspace_id))


def test_recruiter_self_signup_creates_isolated_workspace(tmp_path, monkeypatch) -> None:
    settings_stub = lambda: type("TestSettings", (), {"cv_storage_dir": str(tmp_path)})()
    monkeypatch.setattr("app.applications.router.get_settings", settings_stub)
    monkeypatch.setattr("app.applications.staff_router.get_settings", settings_stub)
    tag = uuid4().hex[:8]
    email = f"founder-{tag}@acme.test"
    workspace_id: str | None = None

    try:
        with TestClient(app) as anon:
            # Unauthenticated access to internal jobs & applications is denied.
            assert_error(anon.get("/api/jobs"), 401, "UNAUTHORIZED")
            assert_error(anon.get("/api/applications"), 401, "UNAUTHORIZED")
            assert_error(anon.get("/api/dashboard"), 401, "UNAUTHORIZED")

            # Client-supplied role or workspaceId is explicitly rejected.
            bad_role = anon.post(
                "/api/auth/signup",
                json={
                    "fullName": "Founder",
                    "email": email,
                    "password": "Password123!",
                    "workspaceName": f"Acme {tag}",
                    "role": "HiringManager",
                },
            )
            assert bad_role.status_code == 422

            bad_ws = anon.post(
                "/api/auth/signup",
                json={
                    "fullName": "Founder",
                    "email": email,
                    "password": "Password123!",
                    "workspaceName": f"Acme {tag}",
                    "workspaceId": "ws_default_01",
                },
            )
            assert bad_ws.status_code == 422

            # Valid self-signup creates a Recruiter on a brand-new empty workspace.
            signed = anon.post(
                "/api/auth/signup",
                json={
                    "fullName": "Linh Founder",
                    "email": email,
                    "password": "Password123!",
                    "workspaceName": f"Acme Hiring {tag}",
                },
            )
            assert signed.status_code == 201, signed.text
            body = signed.json()
            assert body["user"]["role"] == "Recruiter"
            assert body["user"]["email"] == email
            workspace_id = body["user"]["workspaceId"]
            assert workspace_id != "ws_default_01"
            assert body["user"]["workspaceName"] == f"Acme Hiring {tag}"
            csrf = body["csrfToken"]
            headers = {"X-CSRF-Token": csrf}

            # Duplicate email signup is rejected with 409.
            dup = anon.post(
                "/api/auth/signup",
                json={
                    "fullName": "Duplicate",
                    "email": email.upper(),
                    "password": "Password123!",
                    "workspaceName": "Another Workspace",
                },
            )
            assert_error(dup, 409, "EMAIL_ALREADY_EXISTS")

            # New workspace is completely isolated from the default workspace.
            assert anon.get("/api/jobs").json() == []
            assert anon.get("/api/jobs/hiring-managers").json() == []
            assert anon.get("/api/applications").json()["items"] == []
            assert anon.get("/api/dashboard").json()["byJob"] == []
            assert anon.get("/api/auth/invitations").json() == []
            assert_error(anon.get("/api/jobs/job_published_01"), 404, "JOB_NOT_FOUND")
            assert_error(anon.get("/api/jobs/job_draft_01"), 404, "JOB_NOT_FOUND")
            assert_error(
                anon.get("/api/dashboard", params={"jobId": "job_published_01"}),
                404,
                "JOB_NOT_FOUND",
            )

            # New Recruiter creates & publishes a job in their own workspace.
            job_res = anon.post(
                "/api/jobs",
                headers=headers,
                json={
                    "title": f"Acme Backend {tag}",
                    "description": "Build Acme services with Python.",
                },
            )
            assert job_res.status_code == 201, job_res.text
            job = job_res.json()
            job_id = job["id"]
            slug = job["slug"]

            # Cannot assign a Hiring Manager from the default workspace.
            cross_assign = anon.put(
                f"/api/jobs/{job_id}/assignments",
                headers=headers,
                json={"hiringManagerIds": ["usr_hm_01"]},
            )
            assert_error(cross_assign, 422, "INVALID_HIRING_MANAGER")

            assert anon.put(
                f"/api/jobs/{job_id}/rubric",
                headers=headers,
                json={
                    "criteria": [
                        {
                            "name": "Python",
                            "criterionType": "required_skill",
                            "weight": "100.00",
                            "displayOrder": 1,
                        }
                    ]
                },
            ).status_code == 200
            assert anon.post(f"/api/jobs/{job_id}/rubric/approve", headers=headers).status_code == 200
            assert anon.post(f"/api/jobs/{job_id}/publish", headers=headers).status_code == 200

            # Candidate applies anonymously via the public job link.
            with TestClient(app) as public_client:
                pub = public_client.get(f"/api/public/jobs/{slug}")
                assert pub.status_code == 200
                applied = public_client.post(
                    f"/api/public/jobs/{slug}/applications",
                    data={
                        "fullName": "Acme Applicant",
                        "email": f"cand-{tag}@example.com",
                        "phone": "0901234567",
                        "consent": "true",
                        "answers": "[]",
                    },
                    files={"cv": ("cv.pdf", make_pdf("Python developer"), "application/pdf")},
                )
                assert applied.status_code == 201, applied.text
                app_id = applied.json()["applicationId"]

            # New workspace Recruiter sees the application, CV, notes, and dashboard.
            assert anon.get(f"/api/applications/{app_id}").status_code == 200
            assert anon.get(f"/api/applications/{app_id}/cv").status_code == 200
            assert anon.post(
                f"/api/applications/{app_id}/notes",
                headers=headers,
                json={"body": "Private to Acme workspace"},
            ).status_code == 201
            assert anon.get("/api/dashboard").json()["byJob"][0]["total"] == 1

            # Default workspace Recruiter CANNOT access Acme's job, application, CV, notes, or email delivery!
            with TestClient(app) as default_client:
                def_headers = login(default_client, DEFAULT_RECRUITER)
                assert job_id not in {j["id"] for j in default_client.get("/api/jobs").json()}
                assert_error(default_client.get(f"/api/jobs/{job_id}"), 404, "JOB_NOT_FOUND")
                assert_error(
                    default_client.post(f"/api/jobs/{job_id}/close", headers=def_headers),
                    404,
                    "JOB_NOT_FOUND",
                )
                assert app_id not in {
                    a["id"] for a in default_client.get("/api/applications").json()["items"]
                }
                assert_error(
                    default_client.get(f"/api/applications/{app_id}"),
                    404,
                    "APPLICATION_NOT_FOUND",
                )
                assert_error(
                    default_client.get(f"/api/applications/{app_id}/cv"),
                    404,
                    "APPLICATION_NOT_FOUND",
                )
                assert_error(
                    default_client.get(f"/api/applications/{app_id}/notes"),
                    404,
                    "APPLICATION_NOT_FOUND",
                )
                assert_error(
                    default_client.get(f"/api/applications/{app_id}/email-delivery"),
                    404,
                    "APPLICATION_NOT_FOUND",
                )
                assert_error(
                    default_client.get("/api/dashboard", params={"jobId": job_id}),
                    404,
                    "JOB_NOT_FOUND",
                )
    finally:
        if workspace_id:
            _cleanup_workspace(workspace_id)


def test_workspace_invitation_lifecycle_concurrency_and_security() -> None:
    tag = uuid4().hex[:8]
    workspace_id: str | None = None

    try:
        # 1. Create a fresh workspace via Recruiter self-signup.
        with TestClient(app) as owner:
            signed = owner.post(
                "/api/auth/signup",
                json={
                    "fullName": "Workspace Owner",
                    "email": f"owner-{tag}@team.test",
                    "password": "Password123!",
                    "workspaceName": f"Team {tag}",
                },
            )
            assert signed.status_code == 201, signed.text
            workspace_id = signed.json()["user"]["workspaceId"]
            owner_headers = {"X-CSRF-Token": signed.json()["csrfToken"]}

            # Default workspace Hiring Manager cannot create invitations (403).
            with TestClient(app) as hm_client:
                hm_headers = login(hm_client, DEFAULT_HM)
                assert_error(
                    hm_client.post(
                        "/api/auth/invitations",
                        headers=hm_headers,
                        json={"email": f"x-{tag}@team.test", "role": "HiringManager"},
                    ),
                    403,
                    "FORBIDDEN",
                )

            # 2. Owner creates a HiringManager invite.
            inv_email = f"hm-{tag}@team.test"
            inv_res = owner.post(
                "/api/auth/invitations",
                headers=owner_headers,
                json={"email": inv_email, "role": "HiringManager", "expiresInHours": 24},
            )
            assert inv_res.status_code == 201, inv_res.text
            inv_body = inv_res.json()
            raw_token = inv_body["inviteToken"]
            inv_id = inv_body["id"]
            assert inv_body["status"] == "Pending"
            assert inv_body["invitePath"] == f"/signup?invite={raw_token}"

            # Token hash is stored, never the raw token.
            with SessionLocal() as db:
                db_inv = db.get(WorkspaceInvitation, inv_id)
                assert db_inv is not None
                assert db_inv.token_hash != raw_token

            # Missing / invalid token validation errors.
            with TestClient(app) as public:
                assert_error(
                    public.post("/api/auth/invitations/validate", json={"token": ""}),
                    422,
                    "INVITE_TOKEN_MISSING",
                )
                assert_error(
                    public.post("/api/auth/invitations/validate", json={"token": "nonexistent"}),
                    404,
                    "INVITE_TOKEN_INVALID",
                )
                preview = public.post(
                    "/api/auth/invitations/validate", json={"token": raw_token}
                )
                assert preview.status_code == 200, preview.text
                assert preview.json()["email"] == inv_email
                assert preview.json()["role"] == "HiringManager"
                assert preview.json()["workspaceName"] == f"Team {tag}"

                # Client attempting to override role on invite acceptance is rejected (422).
                override = public.post(
                    "/api/auth/signup/invite",
                    json={
                        "token": raw_token,
                        "fullName": "Sneaky HM",
                        "password": "Password123!",
                        "role": "Recruiter",
                    },
                )
                assert override.status_code == 422

            # 3. Concurrent two-request acceptance: exactly one 201, one 409 INVITE_TOKEN_USED.
            def accept_once():
                with TestClient(app) as c:
                    return c.post(
                        "/api/auth/signup/invite",
                        json={
                            "token": raw_token,
                            "fullName": "Invited HM",
                            "password": "Password123!",
                        },
                    )

            with ThreadPoolExecutor(max_workers=2) as pool:
                f1 = pool.submit(accept_once)
                f2 = pool.submit(accept_once)
                results = sorted([f1.result(), f2.result()], key=lambda r: r.status_code)

            assert [r.status_code for r in results] == [201, 409]
            assert results[0].json()["user"]["role"] == "HiringManager"
            assert results[0].json()["user"]["workspaceId"] == workspace_id
            assert results[0].json()["user"]["email"] == inv_email
            assert results[1].json()["code"] == "INVITE_TOKEN_USED"

            # Reusing token after acceptance fails with 409 INVITE_TOKEN_USED.
            with TestClient(app) as public:
                assert_error(
                    public.post("/api/auth/invitations/validate", json={"token": raw_token}),
                    409,
                    "INVITE_TOKEN_USED",
                )

            # New Hiring Manager appears in owner's hiring-managers list, NOT default workspace's!
            hm_list = owner.get("/api/jobs/hiring-managers").json()
            assert [m["email"] for m in hm_list] == [inv_email]
            with TestClient(app) as default_recruiter:
                login(default_recruiter, DEFAULT_RECRUITER)
                default_hms = {m["email"] for m in default_recruiter.get("/api/jobs/hiring-managers").json()}
                assert inv_email not in default_hms

            # 4. Expired invitation returns 410 INVITE_TOKEN_EXPIRED.
            exp_res = owner.post(
                "/api/auth/invitations",
                headers=owner_headers,
                json={"email": f"expired-{tag}@team.test", "role": "Recruiter"},
            )
            assert exp_res.status_code == 201
            exp_id = exp_res.json()["id"]
            exp_token = exp_res.json()["inviteToken"]
            with SessionLocal.begin() as db:
                db.get(WorkspaceInvitation, exp_id).expires_at = (
                    datetime.now(timezone.utc) - timedelta(minutes=5)
                )
            with TestClient(app) as public:
                assert_error(
                    public.post("/api/auth/invitations/validate", json={"token": exp_token}),
                    410,
                    "INVITE_TOKEN_EXPIRED",
                )
                assert_error(
                    public.post(
                        "/api/auth/signup/invite",
                        json={
                            "token": exp_token,
                            "fullName": "Late User",
                            "password": "Password123!",
                        },
                    ),
                    410,
                    "INVITE_TOKEN_EXPIRED",
                )

            # 5. Revoked invitation returns 410 INVITE_TOKEN_REVOKED; cross-workspace revoke is 404.
            rev_res = owner.post(
                "/api/auth/invitations",
                headers=owner_headers,
                json={"email": f"revoked-{tag}@team.test", "role": "Recruiter"},
            )
            assert rev_res.status_code == 201
            rev_id = rev_res.json()["id"]
            rev_token = rev_res.json()["inviteToken"]

            with TestClient(app) as default_recruiter:
                def_headers = login(default_recruiter, DEFAULT_RECRUITER)
                assert_error(
                    default_recruiter.delete(
                        f"/api/auth/invitations/{rev_id}", headers=def_headers
                    ),
                    404,
                    "INVITATION_NOT_FOUND",
                )

            revoked = owner.delete(
                f"/api/auth/invitations/{rev_id}", headers=owner_headers
            )
            assert revoked.status_code == 200
            assert revoked.json()["status"] == "Revoked"
            with TestClient(app) as public:
                assert_error(
                    public.post("/api/auth/invitations/validate", json={"token": rev_token}),
                    410,
                    "INVITE_TOKEN_REVOKED",
                )
    finally:
        if workspace_id:
            _cleanup_workspace(workspace_id)
