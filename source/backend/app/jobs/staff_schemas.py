from datetime import datetime
from decimal import Decimal
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, model_validator


class ScreeningQuestionIn(BaseModel):
    """Input schema for a job screening question."""

    model_config = ConfigDict(populate_by_name=True)

    id: str | None = None
    prompt: str = Field(min_length=1, max_length=1000)
    is_required: bool = Field(default=True, alias="isRequired")
    display_order: int = Field(default=1, ge=1, alias="displayOrder")


class ScreeningQuestionOut(BaseModel):
    """Output schema for a screening question."""

    model_config = ConfigDict(populate_by_name=True)

    id: str
    prompt: str
    is_required: bool = Field(serialization_alias="isRequired")
    display_order: int = Field(serialization_alias="displayOrder")


CriterionAlias = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=100)]


class RubricCriterionIn(BaseModel):
    """Input schema for a manual rubric criterion."""

    model_config = ConfigDict(populate_by_name=True)

    id: str | None = None
    name: str = Field(min_length=1, max_length=255)
    criterion_type: Literal["required_skill", "preferred_skill", "experience"] = Field(
        alias="criterionType"
    )
    weight: Decimal = Field(gt=Decimal("0"), max_digits=5, decimal_places=2)
    min_months: int | None = Field(default=None, ge=1, alias="minMonths")
    aliases: list[CriterionAlias] = Field(default_factory=list, max_length=12)
    display_order: int = Field(default=1, ge=1, alias="displayOrder")

    @model_validator(mode="after")
    def validate_experience_threshold(self) -> "RubricCriterionIn":
        if self.criterion_type == "experience" and self.min_months is None:
            raise ValueError("minMonths is required for experience criteria.")
        if self.criterion_type != "experience":
            self.min_months = None
        return self


class RubricCriterionOut(BaseModel):
    """Output schema for a rubric criterion."""

    model_config = ConfigDict(populate_by_name=True)

    id: str
    name: str
    criterion_type: str = Field(serialization_alias="criterionType")
    weight: str
    min_months: int | None = Field(serialization_alias="minMonths")
    aliases: list[str] = Field(default_factory=list)
    display_order: int = Field(serialization_alias="displayOrder")


class RubricOut(BaseModel):
    """Output schema for a job's evaluation rubric version."""

    model_config = ConfigDict(populate_by_name=True)

    id: str
    version_number: int = Field(serialization_alias="versionNumber")
    revision: int
    status: str
    approved_at: datetime | None = Field(serialization_alias="approvedAt")
    criteria: list[RubricCriterionOut]


class RubricUpdateIn(BaseModel):
    """Payload for replacing criteria on a Draft job's rubric."""

    model_config = ConfigDict(populate_by_name=True)

    criteria: list[RubricCriterionIn] = Field(min_length=1)
    expected_revision: int | None = Field(default=None, ge=1, alias="expectedRevision")


class RubricDraftUpdateIn(BaseModel):
    """Payload for updating a Published job's draft rubric with optimistic concurrency."""

    model_config = ConfigDict(populate_by_name=True)

    expected_revision: int = Field(ge=1, alias="expectedRevision")
    expected_rubric_id: str | None = Field(default=None, min_length=1, max_length=64, alias="expectedRubricId")
    criteria: list[RubricCriterionIn] = Field(min_length=1)


class RubricDraftApproveIn(BaseModel):
    """Identify the saved rubric a recruiter is approving."""

    model_config = ConfigDict(populate_by_name=True)

    expected_revision: int = Field(ge=1, alias="expectedRevision")
    expected_rubric_id: str | None = Field(default=None, min_length=1, max_length=64, alias="expectedRubricId")


class AiRubricCriterion(RubricCriterionIn):
    model_config = ConfigDict(populate_by_name=True)

    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)]
    id: None = Field(default=None, exclude=True)
    source_quote: str | None = Field(
        default=None, max_length=500, alias="sourceQuote", serialization_alias="sourceQuote"
    )
    source_section: str | None = Field(
        default=None, max_length=64, alias="sourceSection", serialization_alias="sourceSection"
    )

    @model_validator(mode="after")
    def validate_experience_threshold(self) -> "AiRubricCriterion":
        # Allow AI draft normalization to downgrade duration-less experience criteria cleanly.
        if self.criterion_type == "experience" and self.min_months is None:
            self.criterion_type = (
                "preferred_skill" if self.source_section == "preferred" else "required_skill"
            )
        if self.criterion_type != "experience":
            self.min_months = None
        return self


class AiManualReviewItem(BaseModel):
    """Requirement better verified by human/interview review than CV keyword matching."""

    model_config = ConfigDict(populate_by_name=True)

    name: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=255)]
    reason: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=500)]
    source_quote: str | None = Field(
        default=None, max_length=500, alias="sourceQuote", serialization_alias="sourceQuote"
    )
    source_section: Literal["required", "preferred"] = Field(
        default="required", alias="sourceSection", serialization_alias="sourceSection"
    )


class AiRubricDraftIn(BaseModel):
    """Optional confirmed scoring passages sent when drafting an AI rubric."""

    model_config = ConfigDict(populate_by_name=True, extra="ignore")

    required_qualifications: str | None = Field(
        default=None, max_length=15_000, alias="requiredQualifications"
    )
    preferred_qualifications: str | None = Field(
        default=None, max_length=15_000, alias="preferredQualifications"
    )
    responsibilities: str | None = Field(
        default=None, max_length=15_000, alias="responsibilities"
    )


class AiRubricContextOut(BaseModel):
    """Extracted or saved scoring requirements previewed for Recruiter confirmation."""

    model_config = ConfigDict(populate_by_name=True)

    source_mode: Literal["structured", "extracted", "manual_required"] = Field(
        serialization_alias="sourceMode"
    )
    required_qualifications: str = Field(serialization_alias="requiredQualifications")
    preferred_qualifications: str = Field(serialization_alias="preferredQualifications")
    responsibilities: str
    excluded_headings: list[str] = Field(
        default_factory=list, serialization_alias="excludedHeadings"
    )
    warnings: list[str] = Field(default_factory=list)


class AiRubricDraftOut(BaseModel):
    model_config = ConfigDict(populate_by_name=True)

    status: Literal["Draft"] = "Draft"
    criteria: list[AiRubricCriterion] = Field(min_length=1, max_length=30)
    manual_review_items: list[AiManualReviewItem] = Field(
        default_factory=list,
        alias="manualReviewItems",
        serialization_alias="manualReviewItems",
    )


class JobCreateIn(BaseModel):
    """Payload for creating a new Draft job."""

    model_config = ConfigDict(populate_by_name=True)

    title: str = Field(min_length=1, max_length=255)
    department: str = Field(default="Engineering", min_length=1, max_length=120)
    location: str = Field(default="Ho Chi Minh City", min_length=1, max_length=160)
    employment_type: str = Field(
        default="Full-time", min_length=1, max_length=64, alias="employmentType"
    )
    description: str = Field(min_length=1)
    required_qualifications: str | None = Field(
        default=None, max_length=15_000, alias="requiredQualifications"
    )
    preferred_qualifications: str | None = Field(
        default=None, max_length=15_000, alias="preferredQualifications"
    )
    responsibilities: str | None = Field(
        default=None, max_length=15_000, alias="responsibilities"
    )
    slug: str | None = Field(default=None, min_length=2, max_length=160)
    screening_questions: list[ScreeningQuestionIn] = Field(
        default_factory=list, alias="screeningQuestions"
    )


class JobUpdateIn(BaseModel):
    """Payload for updating a Draft job."""

    model_config = ConfigDict(populate_by_name=True)

    title: str | None = Field(default=None, min_length=1, max_length=255)
    department: str | None = Field(default=None, min_length=1, max_length=120)
    location: str | None = Field(default=None, min_length=1, max_length=160)
    employment_type: str | None = Field(
        default=None, min_length=1, max_length=64, alias="employmentType"
    )
    description: str | None = Field(default=None, min_length=1)
    required_qualifications: str | None = Field(
        default=None, max_length=15_000, alias="requiredQualifications"
    )
    preferred_qualifications: str | None = Field(
        default=None, max_length=15_000, alias="preferredQualifications"
    )
    responsibilities: str | None = Field(
        default=None, max_length=15_000, alias="responsibilities"
    )
    screening_questions: list[ScreeningQuestionIn] | None = Field(
        default=None, alias="screeningQuestions"
    )


class JobAssignmentsIn(BaseModel):
    """Payload for replacing a job's Hiring Manager assignments."""

    model_config = ConfigDict(populate_by_name=True)

    hiring_manager_ids: list[str] = Field(alias="hiringManagerIds")


class AssignedManagerOut(BaseModel):
    """Assigned Hiring Manager summary."""

    id: str
    name: str
    email: str


class AssignmentActorOut(BaseModel):
    id: str
    name: str


class JobAssignmentChangeOut(BaseModel):
    id: int
    changed_at: datetime = Field(serialization_alias="changedAt")
    changed_by: AssignmentActorOut = Field(serialization_alias="changedBy")
    previous_managers: list[AssignedManagerOut] = Field(serialization_alias="previousManagers")
    assigned_managers: list[AssignedManagerOut] = Field(serialization_alias="assignedManagers")


class JobDetailOut(BaseModel):
    """Full staff view of a job, its assignments, rubric, and screening prompts."""

    model_config = ConfigDict(populate_by_name=True)

    id: str
    slug: str
    title: str
    department: str
    location: str
    employment_type: str = Field(serialization_alias="employmentType")
    description: str
    required_qualifications: str | None = Field(
        default=None, serialization_alias="requiredQualifications"
    )
    preferred_qualifications: str | None = Field(
        default=None, serialization_alias="preferredQualifications"
    )
    responsibilities: str | None = Field(default=None)
    status: str
    published_at: datetime | None = Field(serialization_alias="publishedAt")
    assigned_managers: list[AssignedManagerOut] = Field(
        serialization_alias="assignedManagers"
    )
    screening_questions: list[ScreeningQuestionOut] = Field(
        serialization_alias="screeningQuestions"
    )
    rubric: RubricOut | None
    draft_rubric: RubricOut | None = Field(
        default=None, serialization_alias="draftRubric"
    )
    rubric_history: list[RubricOut] = Field(default_factory=list, serialization_alias="rubricHistory")


class JobPublishOut(BaseModel):
    """Response returned when a job is published."""

    model_config = ConfigDict(populate_by_name=True)

    id: str
    slug: str
    status: str
    public_url: str = Field(serialization_alias="publicUrl")
    published_at: datetime = Field(serialization_alias="publishedAt")
