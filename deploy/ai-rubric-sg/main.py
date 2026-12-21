import asyncio
import json
import logging
import os
import secrets

import httpx
from fastapi import FastAPI, HTTPException, Request, Response

app = FastAPI(docs_url=None, redoc_url=None, openapi_url=None)
logger = logging.getLogger(__name__)

GEMINI_URL = (
    "https://generativelanguage.googleapis.com/v1beta/openai/chat/completions"
)
GEMINI_API_KEY = os.environ["GEMINI_API_KEY"].strip()
GEMINI_MODEL = os.environ["GEMINI_MODEL"].strip()
RUBRIC_SERVICE_TOKEN = os.environ["RUBRIC_SERVICE_TOKEN"].strip()

MAX_BODY_BYTES = 64 * 1024
GEMINI_TIMEOUT_SECONDS = 25

if not all((GEMINI_API_KEY, GEMINI_MODEL, RUBRIC_SERVICE_TOKEN)):
    raise RuntimeError("Gemini model, Gemini key, and service token are required.")


@app.post("/v1/chat/completions")
async def create_rubric_draft(request: Request) -> Response:
    authorization = request.headers.get("authorization", "").encode("utf-8")
    expected = f"Bearer {RUBRIC_SERVICE_TOKEN}".encode("utf-8")

    if not secrets.compare_digest(authorization, expected):
        raise HTTPException(status_code=401, detail="Unauthorized")

    body = bytearray()
    async for chunk in request.stream():
        if len(body) + len(chunk) > MAX_BODY_BYTES:
            raise HTTPException(status_code=413, detail="Request too large")
        body.extend(chunk)

    try:
        payload = json.loads(body)
    except (ValueError, UnicodeError) as exc:
        raise HTTPException(status_code=400, detail="Invalid JSON") from exc

    if (
        not isinstance(payload, dict)
        or not isinstance(payload.get("messages"), list)
        or not payload["messages"]
        or payload.get("stream", False) is not False
    ):
        raise HTTPException(status_code=400, detail="Invalid rubric request")

    payload["model"] = GEMINI_MODEL

    try:
        async with asyncio.timeout(GEMINI_TIMEOUT_SECONDS):
            timeout = httpx.Timeout(GEMINI_TIMEOUT_SECONDS, connect=5.0)
            async with httpx.AsyncClient(timeout=timeout) as client:
                upstream = await client.post(
                    GEMINI_URL,
                    headers={"Authorization": f"Bearer {GEMINI_API_KEY}"},
                    json=payload,
                )
    except (TimeoutError, httpx.TimeoutException) as exc:
        logger.warning("Gemini request timed out")
        raise HTTPException(status_code=504, detail="Gemini timed out") from exc
    except httpx.RequestError as exc:
        logger.warning("Gemini connection failed: %s", type(exc).__name__)
        raise HTTPException(status_code=502, detail="Gemini unavailable") from exc

    if upstream.status_code == 429:
        raise HTTPException(status_code=429, detail="Gemini rate limit reached")

    if upstream.status_code == 504:
        raise HTTPException(status_code=504, detail="Gemini timed out")
    if not upstream.is_success:
        logger.warning("Gemini returned HTTP %s", upstream.status_code)
        raise HTTPException(
            status_code=502,
            detail=f"Gemini returned HTTP {upstream.status_code}",
        )

    return Response(content=upstream.content, media_type="application/json")