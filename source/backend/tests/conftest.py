from collections.abc import Generator

import pytest
from fastapi.testclient import TestClient

from app.db import SessionLocal
from app.main import app
from app.seed import seed_database


@pytest.fixture(scope="session", autouse=True)
def seeded_db() -> None:
    """Ensure baseline seed data exists before running PostgreSQL smoke tests."""
    with SessionLocal() as db:
        seed_database(db)


@pytest.fixture()
def client() -> Generator[TestClient, None, None]:
    """Yield a FastAPI TestClient."""
    with TestClient(app) as test_client:
        yield test_client
