
from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, model_validator

ApplicationStatus = Literal[
    "Applied",
    "Under Review",
    "Shortlisted",
    "Hired",
    "Rejected",
]

ApplicationSort = Literal[
    "newest",
    "oldest",
    "match_score",
]

MatchState = Literal[
    "Pending",
    "Completed",
    "Failed",
]

CriterionType = Literal[
    "required_skill",
    "preferred_skill",
    "experience",
]

MatchOutcome = Literal["Matched", "Missing"]

JobStatus = Literal["Draft", "Published", "Closed"]


class ApplicantSummaryOut(BaseModel):
    """Application summary displayed in the Applicant Inbox."""

    model_config = ConfigDict(populate_by_name=True)

    id: str
    reference_code: str = Field(
        serialization_alias="referenceCode"
    )
    full_name: str = Field(
        serialization_alias="fullName"
    )
    email: str
    job_id: str = Field(
        serialization_alias="jobId"
    )
    job_title: str = Field(
        serialization_alias="jobTitle"
    )
    status: ApplicationStatus
    submitted_at: datetime = Field(
        serialization_alias="submittedAt"
    )
    match_state: MatchState = Field(
        serialization_alias="matchState"
    )
    match_score: float | None = Field(
        serialization_alias="matchScore",
        ge=0,
        le=100,
    )
    rubric_version: int = Field(
        default=1,
        ge=1,
        serialization_alias="rubricVersion",
    )

    @model_validator(mode="after")
    def validate_match_score(self):
        if self.match_state == "Completed":
            if self.match_score is None:
                raise ValueError(
                    "Completed matching requires a score."
                )
        elif self.match_score is not None:
            raise ValueError(
                "Pending or Failed matching must have a null score."
            )

        return self


class ApplicantListOut(BaseModel):
    """Paginated Applicant Inbox response."""

    model_config = ConfigDict(populate_by_name=True)

    items: list[ApplicantSummaryOut]
    total: int = Field(ge=0)
    page: int = Field(ge=1)
    page_size: int = Field(
        ge=1,
        le=100,
        serialization_alias="pageSize",
    )


class ScreeningAnswerOut(BaseModel):
    """Snapshot of a submitted screening answer."""

    model_config = ConfigDict(populate_by_name=True)

    question_id: str = Field(
        serialization_alias="questionId"
    )
    prompt: str
    answer: str


class CvMetadataOut(BaseModel):
    """Private CV metadata without internal storage information."""

    model_config = ConfigDict(populate_by_name=True)

    filename: str
    size_bytes: int = Field(
        ge=1,
        le=5_000_000,
        serialization_alias="sizeBytes",
    )
    url: str


class CriterionEvidenceOut(BaseModel):
    """Matching evidence for one rubric criterion."""

    model_config = ConfigDict(populate_by_name=True)

    criterion_id: str = Field(
        serialization_alias="criterionId"
    )
    criterion_label: str = Field(
        serialization_alias="criterionLabel"
    )
    criterion_type: CriterionType = Field(
        serialization_alias="criterionType"
    )
    weight_percent: float = Field(
        gt=0,
        le=100,
        serialization_alias="weightPercent",
    )
    outcome: MatchOutcome
    evidence_excerpt: str | None = Field(
        serialization_alias="evidenceExcerpt"
    )
    evidence_not_found: bool = Field(
        serialization_alias="evidenceNotFound"
    )


class ApplicantPermissionsOut(BaseModel):
    """Business permissions for the current authenticated staff user."""

    model_config = ConfigDict(populate_by_name=True)

    can_view_cv: bool = Field(
        serialization_alias="canViewCv"
    )
    can_read_notes: bool = Field(
        serialization_alias="canReadNotes"
    )
    can_add_note: bool = Field(
        serialization_alias="canAddNote"
    )
    can_submit_scorecard: bool = Field(
        serialization_alias="canSubmitScorecard"
    )
    can_update_status: bool = Field(
        serialization_alias="canUpdateStatus"
    )
    allowed_transitions: list[ApplicationStatus] = Field(
        serialization_alias="allowedTransitions"
    )


class MatchingDecisionIn(BaseModel):
    result_id: str = Field(alias="resultId")
    criterion_id: str = Field(alias="criterionId")
    accepted: StrictBool


class MatchingReviewOut(BaseModel):
    resultId: str | None
    queued: bool
    state: Literal["Ready", "Unavailable", "Keyword"]
    suggestions: dict[str, dict[str, str]]
    history: list[dict]


class ApplicantDetailOut(ApplicantSummaryOut):
    """Detailed application response for authorized staff."""

    phone: str
    job_status: JobStatus = Field(
        serialization_alias="jobStatus"
    )
    answers: list[ScreeningAnswerOut]
    cv: CvMetadataOut
    rubric_id: str = Field(
        serialization_alias="rubricId"
    )
    calculated_at: datetime | None = Field(
        serialization_alias="calculatedAt"
    )
    evidence: list[CriterionEvidenceOut]
    matching_review: MatchingReviewOut | None = Field(default=None, serialization_alias="matchingReview")
    permissions: ApplicantPermissionsOut

    @model_validator(mode="after")
    def validate_matching_evidence(self):
        if self.match_state != "Completed" and self.evidence:
            raise ValueError(
                "Pending or Failed matching cannot expose evidence."
            )

        return self


class ApplicationStatusUpdateIn(BaseModel):
    """Explicit request to update an official application status."""

    model_config = ConfigDict(
        populate_by_name=True,
        extra="forbid",
    )

    expected_status: ApplicationStatus = Field(
        alias="expectedStatus"
    )
    status: ApplicationStatus
    confirmed: StrictBool


class ApplicationStatusUpdateOut(BaseModel):
    """Response after a successful official status update."""

    id: str
    status: ApplicationStatus


class StatusHistoryItemOut(BaseModel):
    """A persisted official application status transition."""

    model_config = ConfigDict(populate_by_name=True)

    id: str
    from_status: ApplicationStatus = Field(
        serialization_alias="fromStatus"
    )
    to_status: ApplicationStatus = Field(
        serialization_alias="toStatus"
    )
    changed_by: str = Field(
        serialization_alias="changedBy"
    )
    changed_by_name: str = Field(
        serialization_alias="changedByName"
    )
    changed_at: datetime = Field(
        serialization_alias="changedAt"
    )


class StatusHistoryOut(BaseModel):
    """Status history visible to an authorized staff reviewer."""

    items: list[StatusHistoryItemOut]
