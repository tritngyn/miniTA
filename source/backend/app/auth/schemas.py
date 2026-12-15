from datetime import datetime
import re
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator

StaffRole = Literal["Recruiter", "HiringManager"]
InvitationStatus = Literal["Pending", "Accepted", "Expired", "Revoked"]
EMAIL_REGEX = re.compile(r"^[^\s@]+@[^\s@]+\.[^\s@]{2,}$")


def _validate_work_email(value: str) -> str:
    cleaned = value.strip()
    if len(cleaned) > 255 or not EMAIL_REGEX.fullmatch(cleaned):
        raise ValueError("Enter a valid email address.")
    return cleaned


class LoginRequest(BaseModel):
    """Staff login payload."""

    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=1, max_length=255)


class SignupRequest(BaseModel):
    """Recruiter self-signup payload creating an account and a new empty workspace."""

    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    full_name: str = Field(min_length=1, max_length=255, alias="fullName")
    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=8, max_length=255)
    workspace_name: str = Field(min_length=1, max_length=160, alias="workspaceName")

    @field_validator("email")
    @classmethod
    def check_email(cls, value: str) -> str:
        return _validate_work_email(value)


class InviteValidateRequest(BaseModel):
    """Public payload to validate an invitation token before rendering the accept form."""

    model_config = ConfigDict(extra="forbid")

    token: str = Field(default="", max_length=256)


class InviteSignupRequest(BaseModel):
    """Payload to accept a workspace invitation and create the invited staff account."""

    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    token: str = Field(min_length=1, max_length=256)
    full_name: str = Field(min_length=1, max_length=255, alias="fullName")
    password: str = Field(min_length=8, max_length=255)


class InvitationCreateRequest(BaseModel):
    """Recruiter payload to invite a Recruiter or HiringManager into their workspace."""

    model_config = ConfigDict(populate_by_name=True, extra="forbid")

    email: str = Field(min_length=3, max_length=255)
    role: StaffRole
    expires_in_hours: int = Field(default=72, ge=1, le=336, alias="expiresInHours")
    send_email: bool = Field(default=False, alias="sendEmail")

    @field_validator("email")
    @classmethod
    def check_email(cls, value: str) -> str:
        return _validate_work_email(value)


class StaffUserOut(BaseModel):
    """Authenticated staff user summary."""

    model_config = ConfigDict(populate_by_name=True)

    id: str
    name: str
    email: str
    role: str
    workspace_id: str = Field(serialization_alias="workspaceId")
    workspace_name: str = Field(serialization_alias="workspaceName")


class SessionOut(BaseModel):
    """Session response returned by login, signup, and GET /api/auth/session."""

    model_config = ConfigDict(populate_by_name=True)

    user: StaffUserOut
    csrf_token: str = Field(serialization_alias="csrfToken")


class InvitationPreviewOut(BaseModel):
    """Public metadata for a valid, unused workspace invitation."""

    model_config = ConfigDict(populate_by_name=True)

    email: str
    role: StaffRole
    workspace_name: str = Field(serialization_alias="workspaceName")
    expires_at: datetime = Field(serialization_alias="expiresAt")


class InvitationSummaryOut(BaseModel):
    """Workspace invitation record visible to Recruiters in the same workspace."""

    model_config = ConfigDict(populate_by_name=True)

    id: str
    email: str
    role: StaffRole
    status: InvitationStatus
    expires_at: datetime = Field(serialization_alias="expiresAt")
    accepted_at: datetime | None = Field(serialization_alias="acceptedAt")
    revoked_at: datetime | None = Field(serialization_alias="revokedAt")
    created_at: datetime = Field(serialization_alias="createdAt")


class InvitationCreatedOut(InvitationSummaryOut):
    """Response returned once when creating an invitation, including the one-time invite link."""

    invite_token: str = Field(serialization_alias="inviteToken")
    invite_path: str = Field(serialization_alias="invitePath")
    email_delivery_status: Literal["Sent", "Skipped", "Failed"] = Field(
        serialization_alias="emailDeliveryStatus"
    )
