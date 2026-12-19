import argparse
import logging
import time
from decimal import Decimal
from pathlib import Path
from uuid import uuid4

from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session, selectinload

from app.applications.matching import match_criteria
from app.applications.models import (
    Application,
    ApplicationWorkItem,
    CriterionMatch,
    MatchResult,
)
from app.applications.pdf import MAX_CV_BYTES, selectable_pages
from app.applications.semantic_matching import apply_decisions, suggest_evidence
from app.config import get_settings
from app.db import SessionLocal
from app.jobs.models import Rubric

logger = logging.getLogger(__name__)


def _read_cv(storage: Path, cv_key: str) -> str:
    path = (storage / cv_key).resolve()
    if path.parent != storage.resolve():
        raise ValueError("Invalid stored CV key.")
    with path.open("rb") as cv:
        text = "\n\n".join(selectable_pages(cv.read(MAX_CV_BYTES + 1)))
    if not text.strip():
        raise ValueError("No selectable text found.")
    return text


def _save_result(
    db: Session,
    application: Application,
    score: Decimal | None,
    evidence: list[CriterionMatch],
    error: str | None,
) -> str:
    previous = db.scalar(select(MatchResult).where(MatchResult.application_id == application.id))
    if previous is not None:
        db.delete(previous)
        db.flush()

    state = "Failed" if error else "Completed"
    db.add(MatchResult(
        id=f"match_{uuid4().hex}",
        application_id=application.id,
        rubric_id=application.rubric_id,
        result_state=state,
        score_percent=score,
        error_code=error,
        criterion_matches=evidence,
    ))
    db.flush()
    return state


def process_matching(
    db: Session, storage: Path, *, retry_application_id: str | None = None
) -> tuple[str, str] | None:
    """Claim one committed matching item and finalize its state and evidence atomically."""
    statement = select(ApplicationWorkItem).where(ApplicationWorkItem.kind == "Matching")
    if retry_application_id is None:
        statement = statement.where(ApplicationWorkItem.status == "Queued")
    else:
        statement = statement.where(
            ApplicationWorkItem.application_id == retry_application_id,
            ApplicationWorkItem.status == "Failed",
        )

    with db.begin():
        work = db.scalar(
            statement.order_by(ApplicationWorkItem.created_at, ApplicationWorkItem.application_id)
            .limit(1).with_for_update(skip_locked=True)
        )
        if work is None:
            return None

        application = db.get(Application, work.application_id)
        rubric = db.scalar(
            select(Rubric).where(
                Rubric.id == application.rubric_id,
                Rubric.job_id == application.job_id,
                Rubric.status == "Approved",
            ).options(selectinload(Rubric.criteria))
        )
        score, evidence, error = None, [], None
        if rubric is None or not rubric.criteria:
            error = "INVALID_APPROVED_RUBRIC"
        else:
            try:
                cv_text = _read_cv(storage, application.cv_key)
            except Exception as exc:
                logger.warning("CV extraction failed for %s (%s).", application.id, type(exc).__name__)
                error = "CV_EXTRACTION_FAILED"
            else:
                try:
                    _, evidence = match_criteria(cv_text, rubric.criteria)
                    suggest_evidence(work, application, cv_text, rubric.criteria, evidence, get_settings())
                    score = apply_decisions(work, evidence)
                except Exception as exc:
                    logger.warning("Matching failed for %s (%s).", application.id, type(exc).__name__)
                    error = "CRITERION_MATCHING_FAILED"

        try:
            with db.begin_nested():
                state = _save_result(db, application, score, evidence, error)
        except SQLAlchemyError as exc:
            logger.warning("Could not save matching result for %s (%s).", application.id, type(exc).__name__)
            state = _save_result(db, application, None, [], "MATCH_RESULT_WRITE_FAILED")
        work.status = state
        return application.id, state


def main() -> None:
    parser = argparse.ArgumentParser(description="Process queued CV matching work.")
    mode = parser.add_mutually_exclusive_group()
    mode.add_argument("--retry", metavar="APPLICATION_ID", help="Retry matching for one failed application.")
    mode.add_argument("--watch", action="store_true", help="Keep processing work as submissions arrive.")
    args = parser.parse_args()
    logging.basicConfig(level=logging.INFO)
    storage = Path(get_settings().cv_storage_dir)
    with SessionLocal() as db:
        while True:
            item = process_matching(db, storage, retry_application_id=args.retry)
            if item is not None:
                logger.info("Matching %s: %s", *item)
            if args.retry or (item is None and not args.watch):
                break
            if item is None:
                time.sleep(1)


if __name__ == "__main__":
    main()
