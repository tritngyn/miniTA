"""Acceptance tests for long-JD noise reduction, source grounding, duration, and aliases."""

import json
from decimal import Decimal
from uuid import uuid4

import httpx
import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete

from app.config import Settings
from app.db import SessionLocal
from app.jobs import ai_rubric, staff_router
from app.jobs.jd_sections import extract_jd_scoring_context
from app.jobs.models import Job
from tests.test_staff_applications import assert_error, login

RECRUITER = "recruiter@minita.local"

SHORT_REQUIREMENTS = (
    "- Proficiency with Terraform and Git.\n"
    "- Familiarity with AWS cloud services.\n"
    "- 2+ years of Python scripting experience.\n"
    "- Currently pursuing a university degree in Computer Science.\n"
    "- Strong Problem Solving and Communication skills."
)

SHORT_PREFERRED = "- Familiarity with AI Tools for developer productivity."

LONG_JD = f"""About GeoComply
We are a global leader in geolocation compliance built with Rust, Kubernetes, GraphQL, and Snowflake.
Our engineering teams ship high-throughput systems using Go and Kafka.

What You'll Do
- Collaborate with platform engineers on infrastructure tooling.
- During this internship you will learn Datadog, ArgoCD, and Vault with mentorship.

Requirements
{SHORT_REQUIREMENTS}

Preferred Qualifications
{SHORT_PREFERRED}

Benefits & Perks
- MacBook Pro, wellness budget, and free access to Rust & Kubernetes certification tracks.

How to Apply
Send your CV and cover letter. Equal Opportunity Employer policy applies to all applicants.
"""


_ORIG_ASYNC_CLIENT = httpx.AsyncClient


def _mock_gemini(monkeypatch, handler):
    monkeypatch.setattr(
        staff_router,
        "get_settings",
        lambda: Settings(
            ai_rubric_url="https://generativelanguage.googleapis.com/v1beta/openai/chat/completions",
            ai_rubric_model="gemini-test",
            ai_rubric_api_key="fake-key",
        ),
    )
    monkeypatch.setattr(
        ai_rubric.httpx,
        "AsyncClient",
        lambda **kwargs: _ORIG_ASYNC_CLIENT(transport=httpx.MockTransport(handler), **kwargs),
    )


def _create_draft_job(client: TestClient, headers: dict[str, str], payload: dict) -> dict:
    res = client.post("/api/jobs", headers=headers, json=payload)
    assert res.status_code == 201, res.text
    return res.json()


def _cleanup_jobs(*job_ids: str) -> None:
    with SessionLocal.begin() as db:
        db.execute(delete(Job).where(Job.id.in_(list(job_ids))))


def test_long_jd_vs_short_jd_excludes_noise_and_preserves_public_description(
    client: TestClient, monkeypatch
) -> None:
    headers = login(client, RECRUITER)
    short_job = _create_draft_job(
        client,
        headers,
        {
            "title": f"Infra Short {uuid4().hex[:6]}",
            "description": SHORT_REQUIREMENTS + "\n\nPreferred:\n" + SHORT_PREFERRED,
            "requiredQualifications": SHORT_REQUIREMENTS,
            "preferredQualifications": SHORT_PREFERRED,
        },
    )
    long_job = _create_draft_job(
        client,
        headers,
        {
            "title": f"Infra Long {uuid4().hex[:6]}",
            "description": LONG_JD,
        },
    )

    try:
        # 1. Context endpoint cleanly separates sections on long legacy JD & excludes noisy headings.
        ctx_res = client.get(f"/api/jobs/{long_job['id']}/rubric/ai-context")
        assert ctx_res.status_code == 200, ctx_res.text
        ctx = ctx_res.json()
        assert ctx["sourceMode"] == "extracted"
        assert "Terraform" in ctx["requiredQualifications"]
        assert "AI Tools" in ctx["preferredQualifications"]
        assert "Datadog" in ctx["responsibilities"]
        assert "Rust" not in ctx["requiredQualifications"]
        assert "Kubernetes" not in ctx["requiredQualifications"]
        assert "Snowflake" not in ctx["requiredQualifications"]
        assert any("About GeoComply" in h for h in ctx["excludedHeadings"])
        assert any("Benefits" in h for h in ctx["excludedHeadings"])
        assert any("How to Apply" in h for h in ctx["excludedHeadings"])

        # Structured short job reports sourceMode == "structured".
        short_ctx = client.get(f"/api/jobs/{short_job['id']}/rubric/ai-context").json()
        assert short_ctx["sourceMode"] == "structured"

        # 2. Simulate Gemini returning noisy criteria + hallucinated 3-month duration + wrong alias IaC + manual items.
        seen_prompts: list[str] = []

        def provider(request: httpx.Request) -> httpx.Response:
            body = json.loads(request.content)
            user_prompt = body["messages"][1]["content"]
            seen_prompts.append(user_prompt)

            # Enticing keywords placed ONLY in About Us / Benefits / Footer never reach Gemini!
            for noise_kw in ("Rust", "Kubernetes", "GraphQL", "Snowflake", "MacBook Pro"):
                assert noise_kw not in user_prompt

            return httpx.Response(
                200,
                json={
                    "choices": [
                        {
                            "message": {
                                "content": json.dumps(
                                    {
                                        "criteria": [
                                            # Valid grounded criterion, but with umbrella alias IaC that must be stripped
                                            {
                                                "name": "Terraform",
                                                "criterionType": "required_skill",
                                                "weight": 25,
                                                "aliases": ["IaC", "Infrastructure as Code", "TF"],
                                                "sourceQuote": "Proficiency with Terraform and Git.",
                                                "sourceSection": "required",
                                            },
                                            # Hallucinated 3-month experience on AWS (no duration in JD) -> must downgrade to required_skill!
                                            {
                                                "name": "AWS",
                                                "criterionType": "experience",
                                                "minMonths": 3,
                                                "weight": 20,
                                                "aliases": ["Cloud", "Amazon Web Services"],
                                                "sourceQuote": "Familiarity with AWS cloud services.",
                                                "sourceSection": "required",
                                            },
                                            # Correct an invented 36 months using the quoted 2+ years.
                                            {
                                                "name": "Python",
                                                "criterionType": "experience",
                                                "minMonths": 36,
                                                "weight": 20,
                                                "aliases": ["Python3"],
                                                "sourceQuote": "2+ years of Python scripting experience.",
                                                "sourceSection": "required",
                                            },
                                            # Hallucinated 3-month experience on AI Tools (no duration in preferred) -> downgrade to preferred_skill!
                                            {
                                                "name": "AI Tools",
                                                "criterionType": "experience",
                                                "minMonths": 3,
                                                "weight": 15,
                                                "aliases": [],
                                                "sourceQuote": "Familiarity with AI Tools for developer productivity.",
                                                "sourceSection": "preferred",
                                            },
                                            # Ungrounded hallucination from internship learning / responsibilities -> MUST BE DROPPED!
                                            {
                                                "name": "Datadog",
                                                "criterionType": "required_skill",
                                                "weight": 10,
                                                "aliases": [],
                                                "sourceQuote": "During this internship you will learn Datadog, ArgoCD, and Vault with mentorship.",
                                                "sourceSection": "required",
                                            },
                                            # Ungrounded hallucination from company overview / benefits -> MUST BE DROPPED!
                                            {
                                                "name": "Kubernetes",
                                                "criterionType": "required_skill",
                                                "weight": 10,
                                                "aliases": ["K8s"],
                                                "sourceQuote": "built with Rust, Kubernetes, GraphQL, and Snowflake.",
                                                "sourceSection": "benefits",
                                            },
                                        ],
                                        "manualReviewItems": [
                                            {
                                                "name": "Currently pursuing a university degree",
                                                "reason": "Enrollment status is best verified manually by a recruiter.",
                                                "sourceQuote": "Currently pursuing a university degree in Computer Science.",
                                                "sourceSection": "required",
                                            },
                                            {
                                                "name": "Problem Solving",
                                                "reason": "Soft skill best assessed in interviews.",
                                                "sourceQuote": "Strong Problem Solving and Communication skills.",
                                                "sourceSection": "required",
                                            },
                                            {
                                                "name": "Ungrounded perk",
                                                "reason": "Should be filtered out.",
                                                "sourceQuote": "MacBook Pro and wellness budget",
                                                "sourceSection": "required",
                                            },
                                        ],
                                    }
                                )
                            }
                        }
                    ]
                },
            )

        _mock_gemini(monkeypatch, provider)

        short_draft = client.post(
            f"/api/jobs/{short_job['id']}/rubric/ai-draft", headers=headers
        )
        long_draft = client.post(
            f"/api/jobs/{long_job['id']}/rubric/ai-draft", headers=headers
        )
        assert short_draft.status_code == 200, short_draft.text
        assert long_draft.status_code == 200, long_draft.text

        for response in (short_draft.json(), long_draft.json()):
            criteria = {item["name"]: item for item in response["criteria"]}
            # Noise criteria (Datadog from internship-learning, Kubernetes from company/benefits) were dropped!
            assert set(criteria.keys()) == {"Terraform", "AWS", "Python", "AI Tools"}

            # Umbrella aliases stripped while true synonyms preserved.
            assert criteria["Terraform"]["aliases"] == ["TF"]
            assert criteria["AWS"]["aliases"] == ["Amazon Web Services"]

            # Hallucinated minMonths downgraded; explicit 2+ years kept.
            assert criteria["AWS"]["criterionType"] == "required_skill"
            assert criteria["AWS"]["minMonths"] is None
            assert criteria["AI Tools"]["criterionType"] == "preferred_skill"
            assert criteria["AI Tools"]["minMonths"] is None
            assert criteria["Python"]["criterionType"] == "experience"
            assert criteria["Python"]["minMonths"] == 24

            # Grounded sourceQuote & sourceSection preserved on every row.
            assert criteria["Terraform"]["sourceSection"] == "required"
            assert "Terraform" in criteria["Terraform"]["sourceQuote"]
            assert criteria["AI Tools"]["sourceSection"] == "preferred"

            # Weights rebalanced to exact 100.00 after dropping noisy criteria.
            total = sum(float(item["weight"]) for item in response["criteria"])
            assert round(total, 2) == 100.00

            # Grounded manualReviewItems preserved; ungrounded one dropped.
            manual_names = [item["name"] for item in response["manualReviewItems"]]
            assert manual_names == [
                "Currently pursuing a university degree",
                "Problem Solving",
            ]

        # Full public description remains completely untouched after saving & publishing!
        assert client.put(
            f"/api/jobs/{long_job['id']}/rubric",
            headers=headers,
            json={"criteria": long_draft.json()["criteria"]},
        ).status_code == 200
        assert client.post(
            f"/api/jobs/{long_job['id']}/rubric/approve", headers=headers
        ).status_code == 200
        assert client.post(
            f"/api/jobs/{long_job['id']}/publish", headers=headers
        ).status_code == 200
        pub = client.get(f"/api/public/jobs/{long_job['slug']}")
        assert pub.status_code == 200
        assert "About GeoComply" in pub.json()["description"]
        assert "Benefits & Perks" in pub.json()["description"]
    finally:
        _cleanup_jobs(short_job["id"], long_job["id"])


def test_non_standard_headings_manual_selection_and_vietnamese_headings(
    client: TestClient, monkeypatch
) -> None:
    headers = login(client, RECRUITER)
    ambiguous_jd = (
        "Team Story:\nWe love building products with Elixir and Haskell.\n\n"
        "Daily Adventures:\nPair programming with Go and SQL."
    )
    job = _create_draft_job(
        client,
        headers,
        {"title": f"Ambiguous {uuid4().hex[:6]}", "description": ambiguous_jd},
    )

    try:
        ctx = client.get(f"/api/jobs/{job['id']}/rubric/ai-context").json()
        assert ctx["sourceMode"] == "manual_required"
        assert ctx["warnings"]

        # Vietnamese headings extract cleanly too.
        vn_ctx = extract_jd_scoring_context(
            "Giới thiệu công ty\nCông ty dùng Rust và Blockchain.\n\n"
            "Yêu cầu bắt buộc\n- Thành thạo Python và FastAPI.\n\n"
            "Ưu tiên\n- Biết Docker.\n\n"
            "Quyền lợi\n- Lương tháng 13 và bảo hiểm."
        )
        assert vn_ctx.source_mode == "extracted"
        assert "Python" in vn_ctx.required_qualifications
        assert "Docker" in vn_ctx.preferred_qualifications
        assert "Rust" not in vn_ctx.required_qualifications
        assert len(vn_ctx.excluded_headings) == 2

        # Recruiter confirms/manually selects only the exact passage to send to Gemini.
        def provider(request: httpx.Request) -> httpx.Response:
            body = json.loads(request.content)
            prompt = body["messages"][1]["content"]
            assert "Go and SQL" in prompt
            assert "Elixir" not in prompt
            return httpx.Response(
                200,
                json={
                    "choices": [
                        {
                            "message": {
                                "content": json.dumps(
                                    {
                                        "criteria": [
                                            {
                                                "name": "Go",
                                                "criterionType": "required_skill",
                                                "weight": 100,
                                                "aliases": ["Golang"],
                                                "sourceQuote": "Pair programming with Go and SQL.",
                                                "sourceSection": "required",
                                            }
                                        ]
                                    }
                                )
                            }
                        }
                    ]
                },
            )

        _mock_gemini(monkeypatch, provider)
        draft = client.post(
            f"/api/jobs/{job['id']}/rubric/ai-draft",
            headers=headers,
            json={"requiredQualifications": "Pair programming with Go and SQL."},
        )
        assert draft.status_code == 200, draft.text
        assert draft.json()["criteria"][0]["name"] == "Go"
        assert draft.json()["criteria"][0]["aliases"] == ["Golang"]

        # Timeout still falls back cleanly with 504 AI_RUBRIC_TIMEOUT.
        def timeout_provider(request: httpx.Request) -> httpx.Response:
            raise httpx.ReadTimeout("timeout", request=request)

        _mock_gemini(monkeypatch, timeout_provider)
        assert_error(
            client.post(
                f"/api/jobs/{job['id']}/rubric/ai-draft",
                headers=headers,
                json={"requiredQualifications": "Pair programming with Go and SQL."},
            ),
            504,
            "AI_RUBRIC_TIMEOUT",
        )
    finally:
        _cleanup_jobs(job["id"])


def test_weight_normalization_rounds_to_exact_total_with_small_weights():
    draft = ai_rubric.AiRubricDraftOut.model_validate({
        "criteria": [
            {"name": "Python", "criterionType": "required_skill", "weight": "100.00"},
            {"name": "Docker", "criterionType": "required_skill", "weight": "0.01"},
            {"name": "Git", "criterionType": "required_skill", "weight": "0.01"},
        ],
    })
    ai_rubric._rebalance_weights(draft.criteria)
    assert [item.weight for item in draft.criteria] == [
        Decimal("99.98"), Decimal("0.01"), Decimal("0.01")
    ]
