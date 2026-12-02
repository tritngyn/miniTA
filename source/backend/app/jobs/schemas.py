from pydantic import BaseModel, ConfigDict, Field


class PublicScreeningQuestionOut(BaseModel):
    """Public screening question payload exposed to candidates."""

    model_config = ConfigDict(populate_by_name=True)

    id: str
    prompt: str
    is_required: bool = Field(serialization_alias="isRequired")
    display_order: int = Field(serialization_alias="displayOrder")


class PublicJobOut(BaseModel):
    """Public job payload exposed to candidates (Published or Closed only)."""

    model_config = ConfigDict(populate_by_name=True)

    id: str
    slug: str
    title: str
    department: str
    location: str
    employment_type: str = Field(serialization_alias="employmentType")
    status: str
    description: str
    screening_questions: list[PublicScreeningQuestionOut] = Field(
        serialization_alias="screeningQuestions"
    )
