from functools import lru_cache
from pydantic import SecretStr
from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""

    app_name: str = "miniTA API"
    cv_storage_dir: str = "private-cvs"
    app_env: str = "local"
    database_url: str = "postgresql+psycopg://minita:minita@localhost:5432/minita"
    cors_origins: str = "http://localhost:5173"
    smtp_host: str = "localhost"
    smtp_port: int = 1025
    smtp_from: str = "miniTA <no-reply@example.com>"
    smtp_starttls: bool = False
    smtp_username: str | None = None
    smtp_password: str | None = None
    ai_matching_enabled: bool = False
    ai_rubric_provider: str = ""
    ai_rubric_url: str = ""
    ai_rubric_model: str = ""
    ai_rubric_api_key: SecretStr | None = None
    tracking_page_url: str = "http://localhost:8000/api/public/tracking"

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        extra="ignore",
    )


@lru_cache
def get_settings() -> Settings:
    """Return cached application settings."""
    return Settings()
