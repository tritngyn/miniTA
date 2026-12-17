import logging
import re
from datetime import datetime, timezone
from pathlib import Path
from typing import Annotated, Literal
from uuid import uuid4

from fastapi import APIRouter, Depends, File, Form, UploadFile
from pydantic import BaseModel, EmailStr, Field, TypeAdapter, ValidationError
from sqlalchemy import select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session, selectinload

from app.applications.models import ACTIVE_APPLICATION, Application, ApplicationWorkItem
from app.applications.pdf import MAX_CV_BYTES, validate_cv
from app.applications.upload_limit import BoundedUploadRoute
from app.config import get_settings
from app.db import SessionLocal, get_db
from app.errors import AppError
from app.jobs.models import Job

logger = logging.getLogger(__name__)
router = APIRouter(
    prefix="/api/public/jobs", tags=["public-jobs"], route_class=BoundedUploadRoute
)


class ScreeningAnswer(BaseModel):
    questionId: str
    answer: str = Field(max_length=10_000)


class SubmissionOut(BaseModel):
    applicationId: str
    referenceCode: str
    emailDeliveryStatus: Literal["Queued"] = "Queued"


answer_list = TypeAdapter(list[ScreeningAnswer])
email_address = TypeAdapter(EmailStr)


def snapshot_answers(job: Job, raw_answers: str) -> list[dict[str, str]]:
    try:
        answers = answer_list.validate_json(raw_answers)
    except ValidationError as exc:
        raise AppError(422, "VALIDATION_ERROR", "Check screening answers.", {
            "answers": "Provide a JSON array of questionId and answer pairs."
        }) from exc

    answers_by_id = {item.questionId: item.answer.strip() for item in answers}
    valid_ids = {question.id for question in job.screening_questions}
    if len(answers_by_id) != len(answers) or answers_by_id.keys() - valid_ids:
        raise AppError(422, "VALIDATION_ERROR", "Check screening answers.", {
            "answers": "Use each screening question ID from this job at most once."
        })

    snapshot = []
    missing = {}
    for question in job.screening_questions:
        answer = answers_by_id.get(question.id, "")
        if question.is_required and not answer:
            missing[f"answers.{question.id}"] = "This question is required."
        if answer:
            snapshot.append({"questionId": question.id, "prompt": question.prompt, "answer": answer})
    if missing:
        raise AppError(422, "VALIDATION_ERROR", "Check screening answers.", missing)
    return snapshot


def remove_rolled_back_cv(path: Path) -> None:
    try:
        path.unlink(missing_ok=True)
    except OSError:
        logger.exception("Could not remove incomplete CV %s", path.name)


def lock_application_cv(db: Session, application_id: str) -> None:
    db.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
        {"key": f"minita:cv:{application_id}"},
    )


def reconcile_cv_after_commit_error(application_id: str, target: Path) -> None:
    try:
        with SessionLocal.begin() as verification_db:
            verification_db.execute(text("SET TRANSACTION ISOLATION LEVEL READ COMMITTED"))
            verification_db.execute(text("SET LOCAL lock_timeout = '2s'"))
            # A separate SELECT sees the original transaction's final state
            # after that transaction releases the advisory lock.
            lock_application_cv(verification_db, application_id)
            committed_application_id = verification_db.scalar(
                select(Application.id).where(Application.id == application_id)
            )
    except (SQLAlchemyError, OSError):
        return

    if committed_application_id is None:
        remove_rolled_back_cv(target)


@router.post("/{slug}/applications", status_code=201, response_model=SubmissionOut)
def submit_application(
    slug: str,
    full_name: Annotated[str, Form(alias="fullName", max_length=255)],
    email: Annotated[str, Form(max_length=255)],
    phone: Annotated[str, Form(max_length=64)],
    consent: Annotated[bool, Form()],
    answers: Annotated[str, Form()],
    cv: Annotated[list[UploadFile], File()],
    db: Annotated[Session, Depends(get_db)],
) -> SubmissionOut:
    errors = {}
    full_name = full_name.strip()
    email = email.strip()
    phone = phone.strip()
    if not full_name:
        errors["fullName"] = "Enter your full name."
    if not re.fullmatch(r"\+?[0-9][0-9 .()-]*", phone) or sum(c.isdigit() for c in phone) < 7:
        errors["phone"] = "Enter a valid phone number."
    try:
        normalized_email = email_address.validate_python(email).casefold()
    except ValidationError:
        errors["email"] = "Enter a valid email address."
    if not consent:
        errors["consent"] = "Consent is required."
    if errors:
        raise AppError(422, "VALIDATION_ERROR", "Check the application form.", errors)
    if len(cv) != 1:
        message = "Upload exactly one PDF."
        raise AppError(422, "INVALID_PDF", message, {"cv": message})

    # Parse the PDF before acquiring a lock shared with job updates.
    upload = cv[0]
    content = upload.file.read(MAX_CV_BYTES + 1)
    validate_cv(content)
    filename = (upload.filename or "cv.pdf").replace("\\", "/").rsplit("/", 1)[-1]
    filename = filename.replace("\x00", "").strip()[:255] or "cv.pdf"

    job = db.scalar(
        select(Job)
        .where(Job.slug == slug, Job.status.in_(("Published", "Closed")))
        .options(
            selectinload(Job.screening_questions),
            selectinload(Job.active_rubric),
            selectinload(Job.rubrics),
        )
        .with_for_update(read=True)
    )
    if job is None:
        raise AppError(404, "JOB_NOT_FOUND", "Public job was not found.")
    if job.status == "Closed":
        raise AppError(409, "JOB_CLOSED", "This job no longer accepts applications.")
    active_rubric = job.active_rubric or next(
        (r for r in reversed(job.rubrics) if r.status == "Approved"), None
    )
    if active_rubric is None or active_rubric.status != "Approved":
        raise AppError(409, "JOB_NOT_ACCEPTING_APPLICATIONS", "This job cannot accept applications.")

    now = datetime.now(timezone.utc)
    application_id = f"app_{uuid4().hex}"
    reference_code = f"APP-{now.year}-{uuid4().hex.upper()}"
    cv_key = f"{uuid4().hex}.pdf"
    job_snapshot = {
        "title": job.title,
        "department": job.department,
        "location": job.location,
        "employmentType": job.employment_type,
        "description": job.description,
    }
    submission = insert(Application).values(
        id=application_id, reference_code=reference_code,
        job_id=job.id, rubric_id=active_rubric.id, full_name=full_name,
        email=email, email_normalized=normalized_email, phone=phone,
        answers=snapshot_answers(job, answers), job_snapshot=job_snapshot,
        consented_at=now,
        cv_key=cv_key, cv_filename=filename, cv_size=len(content),
    ).on_conflict_do_nothing(
        index_elements=[Application.job_id, Application.email_normalized],
        index_where=text(ACTIVE_APPLICATION),
    ).returning(Application.id)
    if db.scalar(submission) is None:
        db.rollback()
        raise AppError(409, "DUPLICATE_ACTIVE_APPLICATION",
                       "An active application already exists for this email and job.")
    db.add_all([
        ApplicationWorkItem(application_id=application_id, kind="Email"),
        ApplicationWorkItem(application_id=application_id, kind="Matching"),
    ])
    db.flush()

    lock_application_cv(db, application_id)
    storage = Path(get_settings().cv_storage_dir)
    target = storage / cv_key
    created = False
    try:
        storage.mkdir(mode=0o700, parents=True, exist_ok=True)
        with target.open("xb") as file:
            created = True
            file.write(content)
    except OSError as exc:
        db.rollback()
        if created:
            remove_rolled_back_cv(target)
        raise AppError(503, "CV_STORAGE_UNAVAILABLE", "Could not save the CV. Try again.") from exc

    try:
        db.commit()
    except IntegrityError:
        db.rollback()
        remove_rolled_back_cv(target)
        raise
    except (SQLAlchemyError, OSError):
        try:
            db.rollback()
        except (SQLAlchemyError, OSError):
            pass
        reconcile_cv_after_commit_error(application_id, target)
        raise
    return SubmissionOut(applicationId=application_id, referenceCode=reference_code)
