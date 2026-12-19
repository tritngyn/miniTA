from datetime import UTC, datetime
from decimal import Decimal

import httpx
import pytest

from app.applications import matching_worker, semantic_matching
from app.applications.matching import match_criteria
from app.applications.models import Application, ApplicationWorkItem
from app.applications.pdf import selectable_pages
from app.config import Settings
from app.db import SessionLocal
from app.jobs.models import RubricCriterion

from tests.test_applications import make_pdf
from tests.test_staff_applications import login
from tests.test_staff_applications import review_data as review_data  # noqa: PLC0414


@pytest.mark.parametrize("skill, months, text, matched", [
    ("FastAPI", None, "Dùng Fast‑API.", True),
    ("PostgreSQL", None, "Đã dùng Postgres.", True),
    ("Python", 36, "Có 3 năm kinh nghiệm với Python.", True),
    ("Python", 18, "1,5 năm sử dụng Python.", True),
    ("Python", 18, "Python: 17 tháng", False),
    ("Python", 24, "Python: 2 years", True),
    ("React", None, "Chưa từng sử dụng ReactJS.", False),
    ("React", None, "Không dùng Vue nhưng biết React.js.", True),
    ("Java", None, "JavaScript", False),
    ("JavaScript", None, "Node.js", False),
    ("Python", 36, "Chưa có 3 năm kinh nghiệm Python.", False),
])
def test_bilingual_skills(skill, months, text, matched):
    item = RubricCriterion(id="one", name=skill, min_months=months, display_order=1,
                           criterion_type="experience" if months else "required_skill", weight=Decimal(100))
    score, rows = match_criteria(text, [item])
    assert score == (100 if matched else 0)
    assert rows[0].evidence_excerpt == (text if matched else None)


def test_pdf_wraps_and_redaction(monkeypatch):
    monkeypatch.setattr("pypdf._page.PageObject.extract_text", lambda page: "Post-\ngreSQL\u200b")
    assert list(selectable_pages(make_pdf("PostgreSQL"))) == ["PostgreSQL"]
    candidate = Application(full_name="Mai Do", email="mai@example.com", phone="0901234567")
    text = "Mai  Do\nmai@example.com\n+84 901 234 567\nĐịa chỉ: Quận 1\nPython, FastAPI"
    clean = semantic_matching.redact(text, candidate)
    assert clean.endswith("Python, FastAPI")
    assert all(item not in clean for item in ["Mai", "example.com", "901", "Quận"])


def test_review_and_rerun(client, review_data, monkeypatch):
    data = review_data
    app_id = data.app_ids[0]
    url = f"/api/applications/{app_id}"
    quote = "Cut query time by adding indexes."
    (data.storage / data.cv_keys[0]).write_bytes(make_pdf("Mai Do 0901234567 test@example.org Postgres. " + quote))
    with SessionLocal.begin() as db:
        db.get(ApplicationWorkItem, (app_id, "Matching")).created_at = datetime(1990, 1, 1, tzinfo=UTC)
        for i, name in enumerate(["PostgreSQL", "Database optimization", "Kubernetes"], 1):
            db.add(RubricCriterion(id=f"{data.tag}_{i}", rubric_id=data.rubric_a, name=name,
                                   criterion_type="required_skill", display_order=i, weight=[40, 35, 25][i-1]))

    settings = Settings(ai_matching_enabled=True, ai_rubric_url="https://example.org", ai_rubric_model="test")
    monkeypatch.setattr(matching_worker, "get_settings", lambda: settings)
    calls = []

    def provider(settings, payload):
        calls.append(payload)
        assert all(value not in payload for value in ("Mai Do", "0901234567", "test@example.org"))
        if settings.ai_rubric_model == "offline":
            raise httpx.ConnectError("offline")
        return semantic_matching.Suggestions(suggestions=[
            {"criterionId": f"{data.tag}_2", "quote": quote, "reason": "Index tuning"},
            {"criterionId": f"{data.tag}_3", "quote": "Invented evidence about Kubernetes.", "reason": "Fake"},
        ])

    monkeypatch.setattr(semantic_matching, "request_suggestions", provider)

    def process():
        with SessionLocal() as db:
            assert matching_worker.process_matching(db, data.storage) == (app_id, "Completed")
        return client.get(url).json()

    hm = login(client, "hm.backend@minita.local")
    assert client.post(url + "/matching/rerun", headers=hm).status_code == 403
    headers = login(client, "recruiter@minita.local")
    first = process()
    review = first["matchingReview"]
    assert first["matchScore"] == 40
    assert list(review["suggestions"]) == [f"{data.tag}_2"]
    decision = {"criterionId": f"{data.tag}_2", "accepted": True, "resultId": review["resultId"]}
    for expected in (200, 409):
        assert client.post(url + "/matching/decision", json=decision, headers=headers).status_code == expected
    assert client.get(url).json()["matchScore"] == 75
    assert client.post(url + "/matching/rerun", headers=headers).status_code == 202
    assert process()["matchScore"] == 75
    assert len(calls) == 1
    assert client.post(url + "/matching/decision", json=decision, headers=headers).status_code == 409
    settings.ai_rubric_model = "updated"
    assert client.post(url + "/matching/rerun", headers=headers).status_code == 202
    updated = process()
    assert updated["matchScore"] == 40
    decision.update(resultId=updated["matchingReview"]["resultId"], accepted=False)
    assert client.post(url + "/matching/decision", json=decision, headers=headers).status_code == 200
    rejected = client.get(url).json()
    assert rejected["matchScore"] == 40
    assert rejected["matchingReview"]["suggestions"][decision["criterionId"]]["decision"] == "Rejected"
    settings.ai_rubric_model = "offline"
    assert client.post(url + "/matching/rerun", headers=headers).status_code == 202
    fallback = process()
    assert fallback["matchScore"] == 40
    assert fallback["matchingReview"]["state"] == "Unavailable"
    assert len(fallback["matchingReview"]["history"]) == 2
    assert fallback["status"] == "Applied"
