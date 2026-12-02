# miniTA

Introduction to Software Engineering project — **Mini Talent Assessment** is a tool to help HR teams manage applicants throughout the hiring process.

## Cấu trúc thư mục

- `source/frontend/` — Prototype & ứng dụng React + TypeScript + Vite + MUI
- `source/backend/` — Backend FastAPI + SQLAlchemy + Alembic + PostgreSQL
- `docs/` — Tài liệu thiết kế, sơ đồ và [API contract](docs/api-contract.md)
- `pa/` — Hồ sơ các mốc PA0–PA5
- `docker-compose.yml` — PostgreSQL + FastAPI API cho môi trường local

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

5. Chạy smoke test (trên DB đang chạy):

```bash
docker compose exec api pytest
```

6. Reset dữ liệu local (xóa volume PostgreSQL và dựng lại):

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
