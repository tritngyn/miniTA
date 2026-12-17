from concurrent.futures import ThreadPoolExecutor
from io import BytesIO
from pathlib import Path
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from pypdf import PdfWriter
from pypdf.generic import DecodedStreamObject, DictionaryObject, NameObject
from sqlalchemy import event, select
from sqlalchemy.exc import IntegrityError
from starlette import formparsers

from app.applications.models import Application, ApplicationWorkItem
from app.applications.upload_limit import MAX_SUBMISSION_BYTES
from app.db import SessionLocal
from app.main import app

SUBMIT_URL = "/api/public/jobs/backend-engineer-2026/applications"


@pytest.fixture
def upload_data(tmp_path, monkeypatch):
    monkeypatch.setattr("app.applications.router.get_settings", lambda: type(
        "TestSettings", (), {"cv_storage_dir": str(tmp_path)}
    )())
    email = f"upload-{uuid4().hex}@example.com"
    data = {
        "fullName": "Candidate Test", "phone": "0901234567", "email": email,
        "consent": "true", "answers": '[{"questionId":"sq_pub_01","answer":"2 years"}]',
    }
    yield data, make_pdf("Test CV")
    with SessionLocal.begin() as db:
        for application in db.scalars(select(Application).where(Application.email == email)):
            db.delete(application)


def make_pdf(text: str) -> bytes:
    writer = PdfWriter()
    page = writer.add_blank_page(width=300, height=300)
    font = DictionaryObject({
        NameObject("/Type"): NameObject("/Font"),
        NameObject("/Subtype"): NameObject("/Type1"),
        NameObject("/BaseFont"): NameObject("/Helvetica"),
    })
    page[NameObject("/Resources")] = DictionaryObject({
        NameObject("/Font"): DictionaryObject({NameObject("/F1"): font}),
    })
    stream = DecodedStreamObject()
    text = text.replace("\\", "\\\\").replace("(", "\\(").replace(")", "\\)")
    stream.set_data(f"BT /F1 12 Tf 20 20 Td ({text}) Tj ET".encode("ascii"))
    page[NameObject("/Contents")] = writer._add_object(stream)
    output = BytesIO()
    writer.write(output)
    return output.getvalue()


def submit(client, upload_data):
    data, pdf = upload_data
    return client.post(SUBMIT_URL, data=data, files={"cv": ("test.pdf", pdf, "application/pdf")})


def assert_submission(upload_data, storage, expected_count):
    email = upload_data[0]["email"]
    with SessionLocal() as db:
        rows = db.scalars(select(Application).where(Application.email == email)).all()
        assert len(rows) == expected_count
        if rows:
            row = rows[0]
            assert row.status == "Applied"
            assert row.cv_size == len(upload_data[1])
            assert (storage / row.cv_key).read_bytes() == upload_data[1]
            work = db.scalars(
                select(ApplicationWorkItem).where(ApplicationWorkItem.application_id == row.id)
            )
            assert {(item.kind, item.status) for item in work} == {
                ("Email", "Queued"), ("Matching", "Queued"),
            }
    assert len(list(storage.iterdir())) == expected_count


def test_submission_persists_application_and_cv(client, upload_data, tmp_path):
    assert submit(client, upload_data).status_code == 201
    assert_submission(upload_data, tmp_path, 1)


def test_duplicate_concurrent_submission(upload_data, tmp_path):
    def request():
        with TestClient(app) as client:
            return submit(client, upload_data)

    with ThreadPoolExecutor(max_workers=2) as pool:
        first = pool.submit(request)
        second = pool.submit(request)
        responses = sorted([first.result(), second.result()], key=lambda response: response.status_code)
    assert [response.status_code for response in responses] == [201, 409]
    assert responses[1].json()["code"] == "DUPLICATE_ACTIVE_APPLICATION"
    assert_submission(upload_data, tmp_path, 1)


def test_partial_storage_write_is_rolled_back(client, upload_data, tmp_path, monkeypatch):
    original_open = Path.open

    def partial_write(path, mode, *args, **kwargs):
        if path.parent == tmp_path and mode == "xb":
            with original_open(path, mode) as file:
                file.write(b"partial")
            # The destination was opened by the route once this context enters.
            return FailingWrite(path)
        return original_open(path, mode, *args, **kwargs)

    class FailingWrite:
        def __init__(self, path):
            self.path = path

        def __enter__(self):
            return self

        def write(self, data):
            raise OSError("test: storage write failed")

        def __exit__(self, *args):
            return False

    monkeypatch.setattr(Path, "open", partial_write)
    response = submit(client, upload_data)
    assert response.status_code == 503
    assert response.json()["code"] == "CV_STORAGE_UNAVAILABLE"
    assert_submission(upload_data, tmp_path, 0)


def test_definite_commit_failure_removes_cv(upload_data, tmp_path):
    def reject_commit(session):
        assert len(list(tmp_path.iterdir())) == 1
        raise IntegrityError("test commit rejection", None, RuntimeError("rejected"))

    with SessionLocal() as session, TestClient(app, raise_server_exceptions=False) as client:
        from app.db import get_db

        event.listen(session, "before_commit", reject_commit)
        app.dependency_overrides[get_db] = lambda: session
        try:
            response = submit(client, upload_data)
        finally:
            app.dependency_overrides.pop(get_db)
        assert response.status_code == 500
    assert_submission(upload_data, tmp_path, 0)

def test_cv_is_preserved_when_commit_succeeds_but_acknowledgment_is_lost(
    upload_data, tmp_path, monkeypatch
):
    from app.db import get_db

    with SessionLocal() as session, TestClient(
        app, raise_server_exceptions=False
    ) as client:
        original_commit = session.commit

        def commit_then_lose_acknowledgment():
            original_commit()
            raise ConnectionError("test: commit acknowledgment lost")

        monkeypatch.setattr(session, "commit", commit_then_lose_acknowledgment)
        monkeypatch.setitem(app.dependency_overrides, get_db, lambda: session)

        response = submit(client, upload_data)

    assert response.status_code == 500, response.text
    assert_submission(upload_data, tmp_path, 1)

def test_cv_is_removed_when_connection_lost_before_commit(
    upload_data, tmp_path, monkeypatch
):
    from app.db import get_db

    form_data, pdf = upload_data
    written_files = []

    def lose_connection_before_commit():
        written_files.extend(tmp_path.iterdir())
        assert len(written_files) == 1
        assert written_files[0].read_bytes() == pdf
        raise ConnectionError("test: connection lost before commit")

    with SessionLocal() as session, TestClient(
        app, raise_server_exceptions=False
    ) as client:
        monkeypatch.setattr(session, "commit", lose_connection_before_commit)
        monkeypatch.setitem(app.dependency_overrides, get_db, lambda: session)

        response = submit(client, upload_data)

    assert response.status_code == 500, response.text

    with SessionLocal() as verification_session:
        application = verification_session.scalar(
            select(Application).where(Application.email == form_data["email"])
        )
        assert application is None

    assert len(written_files) == 1
    assert list(tmp_path.iterdir()) == [], "CV remained after database rollback"

def test_upload_boundaries_preserve_exact_cv_limit(client, upload_data):
    data, pdf = upload_data
    eof = pdf.rindex(b"%%EOF")
    for size, expected in [(5_000_001, 422), (5_000_000, 201)]:
        padded = pdf[:eof] + b" " * (size - len(pdf)) + pdf[eof:]
        response = submit(client, (data, padded))
        assert response.status_code == expected, response.text


def test_oversize_content_length_rejected_without_parsing(client, monkeypatch):
    def unexpected_file(*args, **kwargs):
        pytest.fail("Multipart parsing should not open a spool file")

    monkeypatch.setattr(formparsers, "SpooledTemporaryFile", unexpected_file)
    response = client.post(
        SUBMIT_URL, headers={"Content-Length": str(MAX_SUBMISSION_BYTES + 1)},
        files={"cv": ("large.pdf", b"ignored", "application/pdf")},
    )
    assert response.status_code == 413
    assert response.json()["code"] == "UPLOAD_TOO_LARGE"


@pytest.mark.anyio
async def test_streaming_limit_stops_reading_and_closes_partial_upload(monkeypatch):
    import httpx

    opened_files = []
    spool = formparsers.SpooledTemporaryFile

    def track_spool(*args, **kwargs):
        file = spool(*args, **kwargs)
        opened_files.append(file)
        return file

    monkeypatch.setattr(formparsers, "SpooledTemporaryFile", track_spool)
    read = 0

    async def body():
        nonlocal read
        yield b'--demo\r\nContent-Disposition: form-data; name="cv"; filename="test.pdf"\r\n\r\n'
        for _ in range(20):
            read += 1
            yield b"x" * 1024 * 1024

    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://testserver"
    ) as client:
        response = await client.post(
            SUBMIT_URL, content=body(), headers={"Content-Type": "multipart/form-data; boundary=demo"},
        )
    assert response.status_code == 413
    assert read == 5
    assert opened_files and all(file.closed for file in opened_files)


@pytest.fixture
def anyio_backend():
    return "asyncio"
