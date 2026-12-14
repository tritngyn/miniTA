from fastapi import FastAPI, status
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.applications.dashboard import router as dashboard_router
from app.applications.review_router import router as application_review_router
from app.applications.router import router as applications_router
from app.applications.staff_router import router as staff_applications_router
from app.auth.router import router as auth_router
from app.config import get_settings
from app.db import check_db_connection
from app.errors import error_payload, register_exception_handlers
from app.jobs.router import router as public_jobs_router
from app.jobs.staff_router import router as staff_jobs_router
from app.tracking.router import router as tracking_router


def create_app() -> FastAPI:
    """Create and configure the FastAPI application."""
    settings = get_settings()
    app = FastAPI(
        title=settings.app_name,
        version="0.1.0",
        openapi_url="/openapi.json",
        docs_url="/docs",
    )

    origins = [
        origin.strip()
        for origin in settings.cors_origins.split(",")
        if origin.strip()
    ]
    if origins:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=origins,
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
        )

    register_exception_handlers(app)
    app.include_router(auth_router)
    app.include_router(staff_jobs_router)
    app.include_router(public_jobs_router)
    app.include_router(applications_router)
    app.include_router(application_review_router)
    app.include_router(dashboard_router)
    app.include_router(staff_applications_router)
    app.include_router(tracking_router)

    @app.get("/api/health", tags=["system"])
    def health() -> dict[str, str]:
        """Liveness check confirming the API process is running."""
        return {"status": "ok"}

    @app.get("/api/ready", tags=["system"])
    def ready() -> JSONResponse:
        """Readiness check confirming the API can query PostgreSQL."""
        if check_db_connection():
            return JSONResponse(
                status_code=status.HTTP_200_OK,
                content={"status": "ready", "database": "ok"},
            )
        return JSONResponse(
            status_code=status.HTTP_503_SERVICE_UNAVAILABLE,
            content=error_payload(
                "DATABASE_UNAVAILABLE",
                "PostgreSQL connection is not ready.",
            ),
        )

    return app


app = create_app()
