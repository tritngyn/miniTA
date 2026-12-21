"""Focused PA4 regression coverage for Triet's PA5 backend features."""
import json
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from uuid import uuid4

import httpx
import pytest
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError

from app.applications import matching_worker
from app.applications.matching import match_criteria
from app.applications.models import (
    Application, ApplicationNote, ApplicationWorkItem, MatchResult, Scorecard, StatusChange,
)
from app.config import Settings
from app.db import SessionLocal
from app.jobs import ai_rubric, staff_router
from app.jobs.models import Job, RubricCriterion
from tests.test_applications import make_pdf
from tests.test_staff_applications import assert_error, login
from tests.test_staff_applications import review_data as review_data

RECRUITER = "recruiter@minita.local"
MANAGER = "hm.backend@minita.local"
RATINGS = [
    {"criterion": criterion, "rating": rating}
    for criterion, rating in zip(("communication", "craft", "collaboration", "ownership"), (1, 3, 5, 3))
]


@pytest.fixture
def draft_job(client):
    headers = login(client, RECRUITER)
    response = client.post("/api/jobs", headers=headers, json={
        "title": f"PA5 test {uuid4().hex}", "description": "Recruit engineers",
    })
    assert response.status_code == 201, response.text
    job = response.json()
    try:
        yield job, headers
    finally:
        with SessionLocal.begin() as db:
            db.execute(delete(Job).where(Job.id == job["id"]))


def test_close_preserves_link_and_applications(client, review_data):
    job_id = review_data.job_a
    url = f"/api/jobs/{job_id}/close"
    assert_error(client.post(url), 401, "UNAUTHORIZED")
    assert_error(client.post(url, headers=login(client, MANAGER)), 403, "FORBIDDEN")
    headers = login(client, RECRUITER)
    response = client.post(url, headers=headers)
    assert response.status_code == 200, response.text
    assert response.json()["status"] == "Closed"
    with SessionLocal() as db:
        job = db.get(Job, job_id)
        assert job.closed_at is not None and job.closed_at == job.updated_at
    assert client.get(f"/api/public/jobs/{job_id}").json()["status"] == "Closed"
    assert_error(client.post(url, headers=headers), 409, "JOB_ALREADY_CLOSED")
    assert_error(client.post(f"/api/jobs/{job_id}/publish", headers=headers), 409, "JOB_NOT_DRAFT")
    result = client.post(f"/api/public/jobs/{job_id}/applications", data={
        "fullName": "Test Candidate", "phone": "0901234567", "email": "candidate@example.com",
        "consent": "true", "answers": "[]",
    }, files={"cv": ("test.pdf", make_pdf("Built Python APIs."), "application/pdf")})
    assert_error(result, 409, "JOB_CLOSED")
    existing = client.get(f"/api/applications/{review_data.app_ids[0]}")
    assert existing.status_code == 200
    assert existing.json()["status"] == "Applied"


@pytest.mark.parametrize("scenario, status, code", [
    ("ok", 200, None),
    ("no_aliases", 200, None),
    ("weights", 200, None),
    ("recover_timeout", 200, None),
    ("recover_truncated", 200, None),
    ("recover_invalid", 200, None),
    ("timeout", 504, "AI_RUBRIC_TIMEOUT"),
    ("gateway_timeout", 504, "AI_RUBRIC_TIMEOUT"),
    ("invalid", 502, "AI_RUBRIC_INVALID_RESPONSE"),
    ("unavailable", 503, "AI_RUBRIC_UNAVAILABLE"),
])
def test_ai_preview_and_manual_fallback(client, monkeypatch, draft_job, scenario, status, code):
    job, headers = draft_job
    path = f"/api/jobs/{job['id']}"
    assert_error(client.post(f"{path}/close", headers=headers), 409, "JOB_NOT_CLOSABLE")
    monkeypatch.setattr(staff_router, "get_settings", lambda: Settings(
        ai_rubric_url="https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
        ai_rubric_model="test", ai_rubric_api_key="fake-test-key",
    ))
    request_client = httpx.AsyncClient
    attempts = []

    def provider(request):
        body = json.loads(request.content)
        assert [message["role"] for message in body["messages"]] == ["system", "user"]
        assert body["messages"][1]["content"] == job["description"]
        assert job["id"] not in request.content.decode()
        schema = body["response_format"]["json_schema"]["schema"]
        items = schema["properties"]["criteria"]["items"]
        assert items["properties"]["aliases"] == {"type": "array", "items": {"type": "string"}}
        assert "aliases" in items["required"]
        attempts.append(body["messages"][0]["content"])
        if scenario == "timeout":
            raise httpx.ReadTimeout("test", request=request)
        if scenario == "gateway_timeout" or (scenario == "recover_timeout" and len(attempts) == 1):
            return httpx.Response(504)
        if scenario == "recover_truncated" and len(attempts) == 1:
            return httpx.Response(200, json={"choices": [{
                "finish_reason": "length", "message": {"content": "{\"criteria\":["},
            }]})
        if scenario == "invalid" or (scenario == "recover_invalid" and len(attempts) == 1):
            return httpx.Response(200, json={"choices": [None]})
        if scenario == "unavailable":
            return httpx.Response(503)
        criterion = {
            "name": "React",
            "criterionType": "required_skill",
            "weight": "99.00" if scenario == "weights" else "100.00",
        }
        if scenario == "ok":
            criterion["aliases"] = ["ReactJS", "React.js"]
        return httpx.Response(200, json={"choices": [{"message": {"content": json.dumps({
            "criteria": [criterion],
        })}}]})

    monkeypatch.setattr(ai_rubric.httpx, "AsyncClient", lambda **kwargs: request_client(
        transport=httpx.MockTransport(provider), **kwargs
    ))
    response = client.post(f"{path}/rubric/ai-draft", headers=headers)
    expects_retry = scenario.startswith("recover_") or scenario in {"timeout", "gateway_timeout", "invalid"}
    assert len(attempts) == (2 if expects_retry else 1)
    if scenario in {"recover_truncated", "recover_invalid", "invalid"}:
        assert attempts[1].startswith(attempts[0])
        assert "one complete, compact JSON object" in attempts[1]
    if scenario == "ok":
        legacy_request = client.post(f"{path}/rubric/ai-draft", headers=headers, json={
            "jobDescription": "An unsaved replacement from an older client",
        })
        assert legacy_request.status_code == 200
        assert legacy_request.json() == response.json()
    assert response.status_code == status, response.text
    persisted_job = client.get(path).json()
    assert persisted_job["rubric"] == job["rubric"]
    assert persisted_job["description"] == job["description"]
    if code:
        assert response.json()["code"] == code
        criteria = [{"name": "Python", "criterionType": "required_skill", "weight": "100.00"}]
    else:
        assert response.json()["status"] == "Draft"
        criteria = response.json()["criteria"]
        assert criteria[0]["weight"] == "100.00"
        assert criteria[0]["aliases"] == (["ReactJS", "React.js"] if scenario == "ok" else [])
    saved = client.put(f"{path}/rubric", headers=headers, json={"criteria": criteria})
    assert saved.json()["rubric"]["status"] == "Draft"
    assert saved.json()["rubric"]["criteria"][0]["aliases"] == criteria[0].get("aliases", [])
    approved = client.post(f"{path}/rubric/approve", headers=headers)
    assert approved.json()["rubric"]["status"] == "Approved"


def test_matching_boundaries_negation_and_experience():
    criteria = [
        RubricCriterion(id=str(i), name=name, criterion_type=kind, weight=Decimal(weight),
                        min_months=months, display_order=i)
        for i, (name, kind, weight, months) in enumerate([
            ("Java", "required_skill", 15, None),
            ("C++", "required_skill", 40, None),
            ("React", "preferred_skill", 20, None),
            ("Frontend experience 3+ years", "experience", 25, 36),
        ], start=1)
    ]
    text = "Used JavaScript, no React experience. Built tools with C++. Frontend experience: 4 years."
    score, breakdown = match_criteria(text, criteria)
    assert score == Decimal("65.00")
    assert [item.outcome for item in breakdown] == ["Missing", "Matched", "Missing", "Matched"]
    assert all(item.evidence_excerpt in text for item in breakdown if item.evidence_excerpt)
    score, _ = match_criteria("I used JavaScript and C++17. I have 4 years in recruiting.", criteria)
    assert score == 0


@pytest.mark.parametrize("cv, expected", [
    ("3 years of experience with React. Built interfaces with MUI.", "100.00"),
    ("React: 24 months. Built interfaces with Material-UI.", "100.00"),
    ("24 months of experience with ReactJS. Built interfaces with MUI.", "100.00"),
    ("React.js experience: 2 years. Built interfaces with Material-UI.", "100.00"),
    ("23 months with React.js. Built interfaces with MUI.", "33.33"),
    ("React Development: 2 years. Built interfaces with Material UI.", "100.00"),
    ("3 years with Vue and 1 year with React. Built interfaces with MUI.", "33.33"),
    ("23 months with React. Built interfaces with XMUI.", "0.00"),
    ("No 3 years of experience with React. No MUI experience.", "0.00"),
])
def test_matching_skill_aliases_and_react_experience(cv, expected):
    criteria = [
        RubricCriterion(
            id="react-experience", name="React Development", criterion_type="experience",
            min_months=24, aliases=["React", "ReactJS", "React.js"],
            weight=Decimal("66.67"), display_order=1,
        ),
        RubricCriterion(
            id="material-ui", name="Material UI", criterion_type="preferred_skill",
            aliases=["MUI", "Material-UI"], weight=Decimal("33.33"), display_order=2,
        ),
    ]

    score, breakdown = match_criteria(cv, criteria)

    assert score == Decimal(expected)
    assert all(item.evidence_excerpt in cv for item in breakdown if item.evidence_excerpt)


@pytest.mark.parametrize("cv, expected", [
    ("Used TS on the project.", "100.00"),
    ("Used TypeScript and TS on the project.", "100.00"),
    ("Used MTS on the project.", "0.00"),
    ("Used TS on the project, no TypeScript work.", "100.00"),
])
def test_matching_aliases_are_literal_and_count_once(cv, expected):
    criterion = RubricCriterion(
        id="typescript", name="TypeScript", criterion_type="required_skill",
        aliases=["TS"], weight=Decimal("100.00"), display_order=1,
    )
    score, evidence = match_criteria(cv, [criterion])
    assert score == Decimal(expected)
    assert len(evidence) == 1


def test_matching_worker_rolls_back_partial_result_and_retries(client, review_data, monkeypatch):
    ids = review_data.app_ids
    with SessionLocal.begin() as db:
        for order, (name, weight) in enumerate([("JavaScript", 40), ("React", 30), ("TypeScript", 30)], start=1):
            db.add(RubricCriterion(
                id=f"{review_data.tag}_{order}", rubric_id=review_data.rubric_a, name=name,
                criterion_type="required_skill", display_order=order, weight=weight,
            ))
        for order, app_id in enumerate(ids):
            db.get(ApplicationWorkItem, (app_id, "Matching")).created_at = datetime(
                2000, 1, 1 + order, tzinfo=timezone.utc
            )
    for key, content in zip(review_data.cv_keys, (
        make_pdf("Built a JavaScript application with React."), make_pdf("Managed a library."),
        b"broken PDF", make_pdf("No configured rubric."),
    )):
        (review_data.storage / key).write_bytes(content)
    saved_result = matching_worker._save_result

    def interrupt_once(db, application, score, evidence, error):
        state = saved_result(db, application, score, evidence, error)
        if application.id == ids[0] and error is None:
            raise IntegrityError("simulated result write error", {}, ValueError())
        return state

    with monkeypatch.context() as faults:
        faults.setattr(matching_worker, "_save_result", interrupt_once)
        with SessionLocal() as db:
            assert matching_worker.process_matching(db, review_data.storage) == (ids[0], "Failed")
    login(client, RECRUITER)
    failed = client.get(f"/api/applications/{ids[0]}").json()
    assert (failed["matchState"], failed["matchScore"], failed["evidence"]) == ("Failed", None, [])
    with SessionLocal() as db:
        assert matching_worker.process_matching(db, review_data.storage, retry_application_id=ids[0]) == (ids[0], "Completed")
        assert matching_worker.process_matching(db, review_data.storage) == (ids[1], "Completed")
        assert matching_worker.process_matching(db, review_data.storage) == (ids[2], "Failed")
    first = client.get(f"/api/applications/{ids[0]}").json()
    zero = client.get(f"/api/applications/{ids[1]}").json()
    broken = client.get(f"/api/applications/{ids[2]}").json()
    assert (first["matchState"], first["matchScore"], first["status"]) == ("Completed", 70, "Applied")
    assert [row["outcome"] for row in first["evidence"]] == ["Matched", "Matched", "Missing"]
    assert (zero["matchState"], zero["matchScore"], zero["status"]) == ("Completed", 0, "Shortlisted")
    assert (broken["matchState"], broken["matchScore"], broken["status"]) == ("Failed", None, "Shortlisted")
    with SessionLocal() as db:
        assert db.scalar(select(func.count()).select_from(StatusChange).where(StatusChange.application_id.in_(ids))) == 0


def test_reviews_validate_scope_and_safe_scorecard_retry(client, review_data):
    applied, shortlisted, _, unassigned = review_data.app_ids
    notes_url = f"/api/applications/{shortlisted}/notes"
    score_url = f"/api/applications/{shortlisted}/scorecards"
    try:
        recruiter_headers = login(client, RECRUITER)
        note = client.post(notes_url, headers=recruiter_headers, json={"body": " Discuss timing "})
        assert note.status_code == 201, note.text
        persisted_note = client.get(notes_url).json()[0]
        assert persisted_note["body"] == "Discuss timing"
        assert persisted_note["authorId"] == "usr_recruiter_01"
        assert datetime.fromisoformat(persisted_note["createdAt"]).tzinfo is not None
        assert client.get(f"/api/applications/{applied}/notes").json() == []
        recruiter_score = client.post(score_url, headers=recruiter_headers, json={"ratings": RATINGS})
        assert recruiter_score.status_code == 201, recruiter_score.text

        hm_headers = login(client, MANAGER) | {"Idempotency-Key": "scorecard-attempt"}
        valid = {"ratings": RATINGS, "comments": "Evidence in interview", "recommendation": "Need Discussion"}
        assert_error(client.get(notes_url), 403, "FORBIDDEN")
        assert_error(client.post(notes_url, headers=hm_headers, json={"body": "Hidden"}), 403, "FORBIDDEN")
        for app_id in (applied, unassigned):
            assert_error(client.post(f"/api/applications/{app_id}/scorecards",
                                     headers=hm_headers, json=valid), 403, "FORBIDDEN")
        assert client.get(score_url).json() == []
        for invalid in ({"comments": " "}, {"recommendation": None},
                        {"ratings": [RATINGS[0]] * 4}, {"ratings": RATINGS[:3]},
                        {"ratings": [{**RATINGS[0], "rating": 1.0}, *RATINGS[1:]]}):
            assert client.post(score_url, headers=hm_headers, json=valid | invalid).status_code == 422
        first = client.post(score_url, headers=hm_headers, json=valid)
        retry = client.post(score_url, headers=hm_headers, json=valid)
        assert first.status_code == 201, first.text
        assert retry.status_code == 200 and retry.json()["id"] == first.json()["id"]
        assert_error(client.post(score_url, headers=hm_headers, json=valid | {"comments": "Changed"}),
                     409, "SCORECARD_RETRY_CONFLICT")
        assert [row["id"] for row in client.get(score_url).json()] == [first.json()["id"]]
        assert client.get(f"/api/applications/{shortlisted}").json()["status"] == "Shortlisted"
        with SessionLocal() as db:
            assert not db.scalar(select(StatusChange.id).where(StatusChange.application_id == shortlisted))
        login(client, RECRUITER)
        assert len(client.get(score_url).json()) == 2
    finally:
        with SessionLocal.begin() as db:
            db.execute(delete(Scorecard).where(Scorecard.application_id.in_(review_data.app_ids)))
            db.execute(delete(ApplicationNote).where(ApplicationNote.application_id.in_(review_data.app_ids)))


def test_dashboard_counts_history_score_boundaries_and_empty(client, review_data, draft_job):
    a, b, c, d = review_data.app_ids
    now = datetime.now(timezone.utc)
    with SessionLocal.begin() as db:
        for app_id, score, state in [(a, 0, "Completed"), (b, 75, "Completed"), (d, None, "Failed")]:
            application = db.get(Application, app_id)
            application.created_at = now
            db.add(MatchResult(id=f"result_{app_id}", application_id=app_id, rubric_id=application.rubric_id,
                               result_state=state, score_percent=score))
        db.get(Application, c).created_at = now - timedelta(days=31)
        db.get(Application, b).status = "Hired"
        for before, after in [("Applied", "Under Review"), ("Under Review", "Shortlisted"), ("Shortlisted", "Hired")]:
            db.add(StatusChange(id=uuid4().hex, application_id=b, changed_by="usr_recruiter_01",
                                from_status=before, to_status=after))
    login(client, MANAGER)
    assert_error(client.get("/api/dashboard"), 403, "FORBIDDEN")
    login(client, RECRUITER)
    result = client.get("/api/dashboard", params={"jobId": review_data.job_a})
    assert result.status_code == 200, result.text
    body = result.json()
    assert body["byJob"][0]["total"] == 3
    assert body["byJob"][0]["counts"] == {"Applied": 1, "Under Review": 0, "Shortlisted": 1, "Hired": 1, "Rejected": 0}
    assert [band["count"] for band in body["scoreDistribution"]["bands"]] == [1, 0, 0, 1]
    assert body["scoreDistribution"]["pending"] == 1
    assert body["scoreDistribution"]["failed"] == 0
    assert [stage["reached"] for stage in body["conversion"]["stages"]] == [2, 1, 1, 1]
    assert [step["percent"] for step in body["conversion"]["steps"]] == [50.0, 100.0, 100.0]
    assert client.get("/api/dashboard", params={"jobId": review_data.job_b}).json()["scoreDistribution"]["failed"] == 1
    empty = client.get("/api/dashboard", params={"jobId": draft_job[0]["id"]}).json()
    assert empty["byJob"][0]["total"] == 0
    assert all(step["percent"] is None for step in empty["conversion"]["steps"])
