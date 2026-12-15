"""Acceptance tests for the Hiring Manager scoped dashboard endpoint."""

from uuid import uuid4

from fastapi.testclient import TestClient
from sqlalchemy import delete

from app.applications.models import MatchResult, Scorecard
from app.db import SessionLocal
from tests.test_staff_applications import assert_error, login, review_data as review_data

RECRUITER = "recruiter@minita.local"
HM_ONE = "hm.backend@minita.local"
HM_TWO = "hm.frontend@minita.local"
RATINGS = [
    {"criterion": criterion, "rating": rating}
    for criterion, rating in zip(
        ("communication", "craft", "collaboration", "ownership"), (4, 5, 4, 4)
    )
]


def test_hiring_manager_dashboard_scope_permissions_and_scorecard_counts(
    client: TestClient, review_data
) -> None:
    applied_a, shortlisted_a1, shortlisted_a2, shortlisted_b = review_data.app_ids
    url = "/api/dashboard/hiring-manager"

    # Unauthenticated is denied.
    assert_error(client.get(url), 401, "UNAUTHORIZED")

    # Recruiter is denied HM dashboard endpoint (uses /api/dashboard instead).
    recruiter_headers = login(client, RECRUITER)
    assert_error(client.get(url), 403, "FORBIDDEN")

    # Recruiter submitting a scorecard does NOT count as reviewed by the Hiring Manager.
    recruiter_card = client.post(
        f"/api/applications/{shortlisted_a1}/scorecards",
        headers=recruiter_headers,
        json={"ratings": RATINGS, "comments": "Recruiter view"},
    )
    assert recruiter_card.status_code == 201, recruiter_card.text

    with SessionLocal.begin() as db:
        db.add(
            MatchResult(
                id=f"hm_dash_match_{uuid4().hex[:8]}",
                application_id=shortlisted_a1,
                rubric_id=review_data.rubric_a,
                result_state="Completed",
                score_percent=82.5,
            )
        )

    try:
        # HM_ONE is assigned to job_a (which has 1 Applied + 2 Shortlisted), NOT job_b.
        hm_headers = login(client, HM_ONE)
        assert_error(client.get("/api/dashboard"), 403, "FORBIDDEN")

        res = client.get(url)
        assert res.status_code == 200, res.text
        body = res.json()
        job_ids = {j["jobId"] for j in body["assignedJobs"]}
        assert review_data.job_a in job_ids
        assert review_data.job_b not in job_ids

        # Only Shortlisted applications on assigned jobs appear in reviewQueue (not Applied, not job_b).
        queue_ids = {item["applicationId"] for item in body["reviewQueue"]}
        assert {shortlisted_a1, shortlisted_a2} <= queue_ids
        assert applied_a not in queue_ids
        assert shortlisted_b not in queue_ids

        # Filter to job_a specifically.
        filtered = client.get(url, params={"jobId": review_data.job_a})
        assert filtered.status_code == 200, filtered.text
        fbody = filtered.json()
        assert fbody["summary"] == {
            "assignedJobCount": 1,
            "shortlistedCount": 2,
            "pendingScorecardCount": 2,
            "reviewedByMeCount": 0,
        }
        assert [item["applicationId"] for item in fbody["reviewQueue"]] == [
            shortlisted_a1,
            shortlisted_a2,
        ]
        assert fbody["reviewQueue"][0]["matchScore"] == 82.5
        assert fbody["reviewQueue"][0]["hasMyScorecard"] is False

        # Unassigned jobId returns 403; nonexistent jobId returns 404.
        assert_error(client.get(url, params={"jobId": review_data.job_b}), 403, "FORBIDDEN")
        assert_error(client.get(url, params={"jobId": "job_missing_999"}), 404, "JOB_NOT_FOUND")

        # HM_ONE submits a scorecard for shortlisted_a1 -> pending drops to 1, reviewed rises to 1,
        # and unreviewed candidate (shortlisted_a2) moves ahead in the review queue.
        hm_card = client.post(
            f"/api/applications/{shortlisted_a1}/scorecards",
            headers=hm_headers,
            json={
                "ratings": RATINGS,
                "comments": "Strong technical background.",
                "recommendation": "Recommend Hire",
            },
        )
        assert hm_card.status_code == 201, hm_card.text

        after_review = client.get(url, params={"jobId": review_data.job_a}).json()
        assert after_review["summary"] == {
            "assignedJobCount": 1,
            "shortlistedCount": 2,
            "pendingScorecardCount": 1,
            "reviewedByMeCount": 1,
        }
        assert [item["applicationId"] for item in after_review["reviewQueue"]] == [
            shortlisted_a2,
            shortlisted_a1,
        ]
        assert after_review["reviewQueue"][1]["hasMyScorecard"] is True
        assert after_review["reviewQueue"][1]["myRecommendation"] == "Recommend Hire"

        # HM_TWO is assigned to job_b only and does not see job_a or HM_ONE's scorecard.
        login(client, HM_TWO)
        hm2_body = client.get(url, params={"jobId": review_data.job_b}).json()
        assert hm2_body["summary"]["shortlistedCount"] == 1
        assert [item["applicationId"] for item in hm2_body["reviewQueue"]] == [shortlisted_b]
        assert_error(client.get(url, params={"jobId": review_data.job_a}), 403, "FORBIDDEN")
    finally:
        with SessionLocal.begin() as db:
            db.execute(
                delete(Scorecard).where(Scorecard.application_id.in_(review_data.app_ids))
            )
            db.execute(
                delete(MatchResult).where(MatchResult.application_id.in_(review_data.app_ids))
            )
