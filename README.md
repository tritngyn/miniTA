# miniTA

Introduction to Software Engineering project — **Mini Talent Assessment** is a tool to help HR teams manage applicants throughout the hiring process.

## Cấu trúc thư mục

- `source/frontend/` — Prototype & ứng dụng React + TypeScript + Vite + MUI
- `source/backend/` — Backend FastAPI + SQLAlchemy + Alembic + PostgreSQL
- `docs/` — Tài liệu thiết kế và sơ đồ
- `pa/` — Hồ sơ các mốc PA0–PA5
- `docker-compose.yml` — PostgreSQL + FastAPI API cho môi trường local

## Staging miniTA

Xem [hướng dẫn staging và cấu hình Gemini](docs/staging.md) để diễn tập trên
máy hiện tại hoặc dùng chung bộ Compose khi cần deploy HTTPS.

## Chạy local với Docker Compose

1. Tạo file `.env` từ mẫu:

```bash
cp .env.example .env
```

2. Khởi động PostgreSQL và API:

```bash
docker compose up -d --build
```

3. Chạy migration và seed dữ liệu mẫu (có thể chạy lại nhiều lần, idempotent):

```bash
docker compose exec api alembic upgrade head
docker compose exec api python -m app.seed
```

4. Kiểm tra nhanh:

- Health: `GET http://localhost:8000/api/health`
- Readiness: `GET http://localhost:8000/api/ready`
- OpenAPI: `http://localhost:8000/openapi.json`
- Public job mẫu: `GET http://localhost:8000/api/public/jobs/backend-engineer-2026`

5. Chạy test trên PostgreSQL dành riêng cho test, trước khi khởi động worker matching:

```bash
docker compose run --rm --no-deps -v "./source/backend/tests:/app/tests:ro" api pytest
```

6. Khởi động worker matching trên môi trường dùng thử:

```bash
docker compose up -d matching
```

Xem [contract backend PA5](docs/pa5-backend-contract.md) để nối Close Job, AI Rubric,
Matching, Notes, Scorecard và Dashboard. Để bật AI Rubric, cấu hình
`AI_RUBRIC_URL`, `AI_RUBRIC_MODEL` và `AI_RUBRIC_API_KEY` nếu provider yêu cầu
xác thực. URL trỏ tới endpoint Chat Completions hỗ trợ JSON mode. Có thể bỏ trống
cấu hình AI trong môi trường dùng rubric thủ công.

7. Reset dữ liệu local (xóa volume PostgreSQL và dựng lại):

```bash
docker compose down -v
docker compose up -d --build
docker compose exec api alembic upgrade head
docker compose exec api python -m app.seed
```

## Chạy backend trực tiếp (không dùng container cho API)

```bash
cd source/backend
python -m venv .venv
# Windows PowerShell: .venv\Scripts\Activate.ps1
# Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
alembic upgrade head
python -m app.seed
uvicorn app.main:app --reload --port 8000
pytest
```

## Chạy frontend

```bash
cd source/frontend
npm ci
npm run typecheck
npm run dev
```

## Local tracking email (F05)

Keep the existing PostgreSQL and CV volumes. Run from the repository root:

```powershell
docker compose up -d --build api mailpit
docker compose exec api alembic upgrade head
docker compose exec api python -m app.tracking.worker --reference "<referenceCode>"
```

Use a reference from a submission with queued Email work. Omitting `--reference`
processes the oldest available queued email. Open the local Mailpit inbox at
http://localhost:8025 and open the tracking link in the captured message.
The worker command processes one item per invocation. `TRACKING_PAGE_URL`
defaults to the local API landing page. To open the real frontend from Mailpit,
set `TRACKING_PAGE_URL=http://localhost:5173/candidate/tracking` in `.env`
and recreate the API container before sending the email.

To simulate SMTP failure, use a separate queued reference and an unreachable port:

```powershell
docker compose exec -e SMTP_PORT=1 api python -m app.tracking.worker --reference "<other referenceCode>"
```

This records `Failed` for that work item. Replacement and Recruiter resend are
separate flows.

An email work item can also be `Unknown` while SMTP is in progress or when the
worker cannot establish the result. The tracking token is committed before SMTP.
If the SMTP reply or final status commit is lost, the link remains usable and
the one-shot worker does not resend the message automatically.

Public application submissions accept CVs up to exactly 5,000,000 bytes.
The multipart request limit is 5,065,536 bytes, including fields and framing.
Requests exceeding that envelope receive `413 UPLOAD_TOO_LARGE`.
