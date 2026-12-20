from datetime import datetime

from sqlalchemy import DateTime, ForeignKey, Index, String, false, text
from sqlalchemy.orm import Mapped, mapped_column

from app.db import Base


class ApplicationTrackingToken(Base):
    __tablename__ = "application_tracking_tokens"
    __table_args__ = (
        Index(
            "uq_application_tracking_token_active",
            "application_id",
            unique=True,
            postgresql_where=text("revoked_at IS NULL AND NOT is_recovery"),
        ),
        Index("ix_tracking_recovery_application_issued", "application_id", "issued_at",
              postgresql_where=text("is_recovery")),
    )

    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    application_id: Mapped[str] = mapped_column(
        String(64), ForeignKey("applications.id", ondelete="CASCADE")
    )
    issued_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    expires_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    revoked_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    is_recovery: Mapped[bool] = mapped_column(server_default=false())


class ApplicationTrackingRecoveryChallenge(Base):
    __tablename__ = "application_tracking_recovery_challenges"

    token_hash: Mapped[str] = mapped_column(String(64), primary_key=True)
    application_id: Mapped[str] = mapped_column(
        String(64),
        ForeignKey("applications.id", ondelete="CASCADE"),
        nullable=False,
    )
    issued_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), nullable=False
    )
    used_at: Mapped[datetime | None] = mapped_column(
        DateTime(timezone=True), nullable=True
    )
