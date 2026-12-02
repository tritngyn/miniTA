from pydantic import BaseModel, ConfigDict, Field


class LoginRequest(BaseModel):
    """Staff login payload."""

    email: str = Field(min_length=3, max_length=255)
    password: str = Field(min_length=1, max_length=255)


class StaffUserOut(BaseModel):
    """Authenticated staff user summary."""

    model_config = ConfigDict(populate_by_name=True)

    id: str
    name: str
    email: str
    role: str


class SessionOut(BaseModel):
    """Session response returned by login and GET /api/auth/session."""

    model_config = ConfigDict(populate_by_name=True)

    user: StaffUserOut
    csrf_token: str = Field(serialization_alias="csrfToken")
