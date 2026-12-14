from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StringConstraints, field_validator

Recommendation = Literal["Recommend Hire", "Do Not Hire", "Need Discussion"]
Rating = Annotated[int, Field(strict=True, ge=1, le=5)]
Criterion = Literal["communication", "craft", "collaboration", "ownership"]
CRITERIA = ("communication", "craft", "collaboration", "ownership")


class ScorecardRating(BaseModel):
    model_config = ConfigDict(extra="forbid")

    criterion: Criterion
    rating: Rating


class ScorecardIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    ratings: list[ScorecardRating] = Field(min_length=4, max_length=4)
    comments: Annotated[str, StringConstraints(strip_whitespace=True, max_length=10_000)] | None = None
    recommendation: Recommendation | None = None

    @field_validator("ratings")
    @classmethod
    def require_each_criterion(cls, ratings: list[ScorecardRating]) -> list[ScorecardRating]:
        if {item.criterion for item in ratings} != set(CRITERIA):
            raise ValueError("Provide exactly one rating for each of the four criteria.")
        return ratings


class ReviewRecordOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: str
    application_id: str = Field(serialization_alias="applicationId")
    author_id: str = Field(serialization_alias="authorId")
    created_at: datetime = Field(serialization_alias="createdAt")


class NoteIn(BaseModel):
    body: Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=10_000)]


class NoteOut(ReviewRecordOut):
    body: str


class ScorecardOut(ReviewRecordOut):
    ratings: list[ScorecardRating]
    comments: str | None
    recommendation: Recommendation | None
