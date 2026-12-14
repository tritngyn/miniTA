from typing import Annotated
from uuid import uuid4

from fastapi import APIRouter, Depends, Header, Response
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.applications.models import Application, ApplicationNote, Scorecard
from app.applications.permissions import require_application_access
from app.applications.review_schemas import (
    CRITERIA,
    NoteIn,
    NoteOut,
    ScorecardIn,
    ScorecardOut,
    ScorecardRating,
)
from app.auth.dependencies import AuthContext, get_auth_context, require_recruiter
from app.db import get_db
from app.errors import AppError
from app.jobs.models import Job

router = APIRouter(prefix="/api/applications", tags=["staff-applications"])


@router.get("/{application_id}/notes", response_model=list[NoteOut])
def list_notes(
    application_id: str,
    auth: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> list[ApplicationNote]:
    require_application_access(db, auth, application_id)
    return list(db.scalars(
        select(ApplicationNote).where(ApplicationNote.application_id == application_id)
        .order_by(ApplicationNote.created_at.desc(), ApplicationNote.id)
    ))


@router.post("/{application_id}/notes", response_model=NoteOut, status_code=201)
def add_note(
    application_id: str,
    payload: NoteIn,
    auth: AuthContext = Depends(require_recruiter),
    db: Session = Depends(get_db),
) -> NoteOut:
    require_application_access(db, auth, application_id)
    note = ApplicationNote(
        id=f"note_{uuid4().hex}", application_id=application_id, author_id=auth.user.id,
        body=payload.body,
    )
    db.add(note)
    db.flush()
    result = NoteOut.model_validate(note)
    db.commit()
    return result


def _serialize_scorecard(scorecard: Scorecard) -> ScorecardOut:
    return ScorecardOut(
        id=scorecard.id,
        application_id=scorecard.application_id,
        author_id=scorecard.author_id,
        created_at=scorecard.created_at,
        ratings=[ScorecardRating(criterion=key, rating=getattr(scorecard, key)) for key in CRITERIA],
        comments=scorecard.comments,
        recommendation=scorecard.recommendation,
    )


@router.get("/{application_id}/scorecards", response_model=list[ScorecardOut])
def list_scorecards(
    application_id: str,
    auth: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db),
) -> list[ScorecardOut]:
    require_application_access(db, auth, application_id)
    statement = select(Scorecard).where(Scorecard.application_id == application_id)
    if auth.user.role == "HiringManager":
        statement = statement.where(Scorecard.author_id == auth.user.id)
    return [
        _serialize_scorecard(row)
        for row in db.scalars(statement.order_by(Scorecard.created_at.desc(), Scorecard.id))
    ]


@router.post("/{application_id}/scorecards", response_model=ScorecardOut, status_code=201)
def add_scorecard(
    application_id: str,
    payload: ScorecardIn,
    response: Response,
    auth: AuthContext = Depends(get_auth_context),
    db: Session = Depends(get_db),
    idempotency_key: Annotated[str | None, Header(min_length=1, max_length=128)] = None,
) -> ScorecardOut:
    # Reassignment locks the job first. A shared lock preserves the assignment until commit.
    if auth.user.role == "HiringManager":
        job_id = select(Application.job_id).where(Application.id == application_id).scalar_subquery()
        db.scalar(select(Job.id).where(Job.id == job_id).with_for_update(read=True))
    require_application_access(db, auth, application_id, lock=True)

    comments = payload.comments or None
    if auth.user.role == "HiringManager":
        errors = {}
        if comments is None:
            errors["comments"] = "Enter supporting comments."
        if payload.recommendation is None:
            errors["recommendation"] = "Choose one recommendation."
        if errors:
            raise AppError(422, "VALIDATION_ERROR", "Check the scorecard.", errors)

    ratings = {item.criterion: item.rating for item in payload.ratings}
    if idempotency_key is not None:
        previous = db.scalar(select(Scorecard).where(
            Scorecard.application_id == application_id,
            Scorecard.author_id == auth.user.id,
            Scorecard.idempotency_key == idempotency_key,
        ))
        if previous is not None:
            if (previous.ratings, previous.comments, previous.recommendation) != (
                ratings, comments, payload.recommendation,
            ):
                raise AppError(409, "SCORECARD_RETRY_CONFLICT", "This request key already has a different scorecard.")
            response.status_code = 200
            return _serialize_scorecard(previous)

    scorecard = Scorecard(
        id=f"scorecard_{uuid4().hex}",
        application_id=application_id,
        author_id=auth.user.id,
        comments=comments,
        recommendation=payload.recommendation,
        idempotency_key=idempotency_key,
        **ratings,
    )
    db.add(scorecard)
    db.flush()
    result = _serialize_scorecard(scorecard)
    db.commit()
    return result
