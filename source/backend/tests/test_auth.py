from datetime import datetime, timedelta, timezone

from fastapi.testclient import TestClient

from app.auth.models import StaffSession
from app.auth.security import hash_token
from app.db import SessionLocal


def test_login_session_and_logout_flow(client: TestClient) -> None:
    # Unauthenticated session check returns 401
    unauth = client.get("/api/auth/session")
    assert unauth.status_code == 401

    # Wrong password returns 401
    bad_login = client.post(
        "/api/auth/login",
        json={"email": "recruiter@minita.local", "password": "wrong-password"},
    )
    assert bad_login.status_code == 401

    # Valid login sets cookie and returns user + csrfToken
    login_res = client.post(
        "/api/auth/login",
        json={"email": "recruiter@minita.local", "password": "Password123!"},
    )
    assert login_res.status_code == 200
    body = login_res.json()
    assert body["user"]["role"] == "Recruiter"
    csrf_token = body["csrfToken"]
    assert csrf_token

    # Session endpoint succeeds with cookie
    session_res = client.get("/api/auth/session")
    assert session_res.status_code == 200
    assert session_res.json()["user"]["email"] == "recruiter@minita.local"

    # Logout without CSRF fails with 403
    no_csrf = client.post("/api/auth/logout")
    assert no_csrf.status_code == 403
    assert no_csrf.json()["code"] == "CSRF_INVALID"

    # Logout with CSRF succeeds and revokes session
    logout_res = client.post(
        "/api/auth/logout", headers={"X-CSRF-Token": csrf_token}
    )
    assert logout_res.status_code == 200
    assert logout_res.json() == {"ok": True}

    after_logout = client.get("/api/auth/session")
    assert after_logout.status_code == 401


def test_expired_session_returns_401(client: TestClient) -> None:
    login_res = client.post(
        "/api/auth/login",
        json={"email": "hm.backend@minita.local", "password": "Password123!"},
    )
    assert login_res.status_code == 200
    raw_cookie = client.cookies.get("minita_session")
    assert raw_cookie is not None

    with SessionLocal() as db:
        sess = db.query(StaffSession).filter(
            StaffSession.token_hash == hash_token(raw_cookie)
        ).one()
        sess.expires_at = datetime.now(timezone.utc) - timedelta(minutes=1)
        db.commit()

    res = client.get("/api/auth/session")
    assert res.status_code == 401
    assert res.json()["code"] == "SESSION_EXPIRED"
