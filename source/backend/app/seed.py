from datetime import datetime, timedelta, timezone
from decimal import Decimal
from os import getenv

from sqlalchemy.orm import Session

from app.auth.models import WorkspaceInvitation
from app.auth.security import hash_password, hash_token
from app.config import get_settings
from app.db import SessionLocal
from app.jobs.models import (
    DEFAULT_WORKSPACE_ID,
    Job,
    JobAssignment,
    Rubric,
    RubricCriterion,
    ScreeningQuestion,
    StaffUser,
    Workspace,
)

# Synthetic demo password and local invite tokens for localhost fixtures only.
DEMO_PASSWORD_PLAINTEXT = "Password123!"
DEMO_INVITE_HM_TOKEN = "demo-invite-hm-token-local"
DEMO_INVITE_RECRUITER_TOKEN = "demo-invite-recruiter-token-local"


def seed_database(db: Session, *, demo_password: str = DEMO_PASSWORD_PLAINTEXT) -> dict[str, int]:
    """Idempotently seed baseline workspace, staff, jobs, assignments, rubrics, and invitations."""
    now = datetime.now(timezone.utc)

    if db.get(Workspace, DEFAULT_WORKSPACE_ID) is None:
        db.add(
            Workspace(
                id=DEFAULT_WORKSPACE_ID,
                name="miniTA Workspace",
                slug="minita-default",
            )
        )
        db.flush()

    staff_fixtures = [
        {
            "id": "usr_recruiter_01",
            "email": "recruiter@minita.local",
            "full_name": "Minh Anh (Recruiter)",
            "role": "Recruiter",
        },
        {
            "id": "usr_hm_01",
            "email": "hm.backend@minita.local",
            "full_name": "Hoang Nam (Hiring Manager)",
            "role": "HiringManager",
        },
        {
            "id": "usr_hm_02",
            "email": "hm.frontend@minita.local",
            "full_name": "Thu Ha (Hiring Manager)",
            "role": "HiringManager",
        },
    ]

    for item in staff_fixtures:
        existing_user = db.get(StaffUser, item["id"])
        if existing_user is None:
            db.add(
                StaffUser(
                    id=item["id"],
                    workspace_id=DEFAULT_WORKSPACE_ID,
                    email=item["email"],
                    full_name=item["full_name"],
                    role=item["role"],
                    password_hash=hash_password(demo_password),
                    is_active=True,
                )
            )
        elif not existing_user.password_hash.startswith("pbkdf2_sha256$"):
            existing_user.password_hash = hash_password(demo_password)

    db.flush()

    published_job = db.get(Job, "job_published_01")
    if published_job is None:
        db.add(
            Job(
                id="job_published_01",
                workspace_id=DEFAULT_WORKSPACE_ID,
                slug="backend-engineer-2026",
                title="Backend Engineer (Python / FastAPI)",
                department="Engineering",
                location="Ho Chi Minh City (Hybrid)",
                employment_type="Full-time",
                description=(
                    "Xây dựng và vận hành API tuyển dụng trên nền tảng Python, FastAPI và PostgreSQL. "
                    "Phối hợp chặt chẽ với đội ngũ sản phẩm để đảm bảo độ tin cậy và bảo mật dữ liệu."
                ),
                status="Published",
                created_by_id="usr_recruiter_01",
                published_at=now,
            )
        )

    draft_job = db.get(Job, "job_draft_01")
    if draft_job is None:
        db.add(
            Job(
                id="job_draft_01",
                workspace_id=DEFAULT_WORKSPACE_ID,
                slug="frontend-engineer-draft",
                title="Frontend Engineer (React / TypeScript)",
                department="Engineering",
                location="Ho Chi Minh City (Remote)",
                employment_type="Full-time",
                description="Phát triển giao diện web tuyển dụng với React, TypeScript và MUI.",
                status="Draft",
                created_by_id="usr_recruiter_01",
            )
        )

    db.flush()

    # Seed assignments only for new jobs so reruns preserve recruiter changes.
    assignments = [
        ("assign_01", "job_published_01", "usr_hm_01", published_job),
        ("assign_02", "job_draft_01", "usr_hm_02", draft_job),
    ]
    for assign_id, job_id, hm_id, existing_job in assignments:
        if existing_job is None:
            db.add(
                JobAssignment(
                    id=assign_id,
                    job_id=job_id,
                    hiring_manager_id=hm_id,
                )
            )

    if db.get(Rubric, "rubric_published_01") is None:
        db.add(
            Rubric(
                id="rubric_published_01",
                job_id="job_published_01",
                version_number=1,
                revision=1,
                status="Approved",
                approved_by_id="usr_recruiter_01",
                approved_at=now,
            )
        )
        db.flush()
        criteria = [
            ("crit_01", "Python & FastAPI", "required_skill", Decimal("40.00"), None, 1),
            ("crit_02", "PostgreSQL & SQL Modeling", "required_skill", Decimal("35.00"), None, 2),
            ("crit_03", "Backend Production Experience", "experience", Decimal("25.00"), 12, 3),
        ]
        for cid, name, ctype, weight, min_months, order in criteria:
            db.add(
                RubricCriterion(
                    id=cid,
                    rubric_id="rubric_published_01",
                    name=name,
                    criterion_type=ctype,
                    weight=weight,
                    min_months=min_months,
                    display_order=order,
                )
            )
    seeded_published = db.get(Job, "job_published_01")
    if seeded_published is not None and seeded_published.active_rubric_id is None:
        seeded_published.active_rubric_id = "rubric_published_01"

    if db.get(Rubric, "rubric_draft_01") is None:
        db.add(
            Rubric(
                id="rubric_draft_01",
                job_id="job_draft_01",
                version_number=1,
                revision=1,
                status="Draft",
            )
        )
        db.flush()
        db.add(
            RubricCriterion(
                id="crit_draft_01",
                rubric_id="rubric_draft_01",
                name="React & TypeScript",
                criterion_type="required_skill",
                weight=Decimal("100.00"),
                min_months=None,
                display_order=1,
            )
        )
    seeded_draft = db.get(Job, "job_draft_01")
    if (
        seeded_draft is not None
        and seeded_draft.draft_rubric_id is None
        and seeded_draft.active_rubric_id is None
    ):
        seeded_draft.draft_rubric_id = "rubric_draft_01"

    screening_fixtures = [
        (
            "sq_pub_01",
            "job_published_01",
            "Bạn có bao nhiêu năm kinh nghiệm làm việc với Python và PostgreSQL?",
            True,
            1,
        ),
        (
            "sq_pub_02",
            "job_published_01",
            "Thời gian sớm nhất bạn có thể nhận việc là khi nào?",
            False,
            2,
        ),
    ]
    for sq_id, job_id, prompt, is_required, order in screening_fixtures:
        if db.get(ScreeningQuestion, sq_id) is None:
            db.add(
                ScreeningQuestion(
                    id=sq_id,
                    job_id=job_id,
                    prompt=prompt,
                    is_required=is_required,
                    display_order=order,
                )
            )

    if get_settings().app_env in {"local", "test"}:
        invite_fixtures = [
            (
                "inv_demo_hm_01",
                "hm.invited@minita.local",
                "HiringManager",
                DEMO_INVITE_HM_TOKEN,
            ),
            (
                "inv_demo_recruiter_01",
                "recruiter.invited@minita.local",
                "Recruiter",
                DEMO_INVITE_RECRUITER_TOKEN,
            ),
        ]
        for inv_id, inv_email, inv_role, raw_token in invite_fixtures:
            if db.get(WorkspaceInvitation, inv_id) is None:
                db.add(
                    WorkspaceInvitation(
                        id=inv_id,
                        workspace_id=DEFAULT_WORKSPACE_ID,
                        email=inv_email,
                        email_normalized=inv_email.lower(),
                        role=inv_role,
                        token_hash=hash_token(raw_token),
                        invited_by_id="usr_recruiter_01",
                        expires_at=now + timedelta(days=30),
                    )
                )

    db.commit()
    return {
        "staff_users": db.query(StaffUser).count(),
        "jobs": db.query(Job).count(),
        "rubrics": db.query(Rubric).count(),
        "screening_questions": db.query(ScreeningQuestion).count(),
    }


def main() -> None:
    """Seed fictional users and jobs."""
    demo_password = getenv("DEMO_SEED_PASSWORD") or DEMO_PASSWORD_PLAINTEXT
    if get_settings().app_env not in {"local", "test"} and demo_password == DEMO_PASSWORD_PLAINTEXT:
        raise SystemExit("Set a distinct DEMO_SEED_PASSWORD before seeding staging.")
    with SessionLocal() as db:
        counts = seed_database(db, demo_password=demo_password)
        print("Seed completed:", counts)


if __name__ == "__main__":
    main()
