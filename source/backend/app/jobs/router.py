from fastapi import APIRouter, Depends, status
from sqlalchemy import select
from sqlalchemy.orm import Session, selectinload

from app.db import get_db
from app.errors import AppError
from app.jobs.models import Job
from app.jobs.schemas import PublicJobOut, PublicScreeningQuestionOut

router = APIRouter(prefix="/api/public/jobs", tags=["public-jobs"])

PUBLIC_JOB_STATUSES = {"Published", "Closed"}


@router.get(
    "/{slug}",
    response_model=PublicJobOut,
    status_code=status.HTTP_200_OK,
)
def get_public_job(slug: str, db: Session = Depends(get_db)) -> PublicJobOut:
    """Return a Published or Closed job with its public screening prompts."""
    stmt = (
        select(Job)
        .options(selectinload(Job.screening_questions))
        .where(Job.slug == slug, Job.status.in_(PUBLIC_JOB_STATUSES))
    )
    job = db.scalar(stmt)
    if job is None:
        raise AppError(
            status_code=status.HTTP_404_NOT_FOUND,
            code="JOB_NOT_FOUND",
            message="Public job was not found.",
        )

    return PublicJobOut(
        id=job.id,
        slug=job.slug,
        title=job.title,
        department=job.department,
        location=job.location,
        employment_type=job.employment_type,
        status=job.status,
        description=job.description,
        screening_questions=[
            PublicScreeningQuestionOut(
                id=q.id,
                prompt=q.prompt,
                is_required=q.is_required,
                display_order=q.display_order,
            )
            for q in job.screening_questions
        ],
    )
