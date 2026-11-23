from datetime import datetime
from typing import Annotated, Literal, Self
from uuid import UUID

from pydantic import BaseModel, ConfigDict, Field, model_validator

from app.api.schemas import MembershipRole

WEEKDAYS = range(1, 8)
Weekday = Annotated[int, Field(strict=True, ge=1, le=7)]
StartTime = Annotated[
    str, Field(min_length=5, max_length=5, pattern=r"^(?:[01][0-9]|2[0-3]):[0-5][0-9]$")
]
EndTime = Annotated[
    str, Field(min_length=5, max_length=5, pattern=r"^(?:(?:[01][0-9]|2[0-3]):[0-5][0-9]|24:00)$")
]


def as_minutes(clock: str) -> int:
    hours, minutes = clock.split(":")
    return int(hours) * 60 + int(minutes)


def as_clock(minutes: int) -> str:
    return f"{minutes // 60:02d}:{minutes % 60:02d}"


class TimeInterval(BaseModel):
    model_config = ConfigDict(extra="forbid")

    start: StartTime
    end: EndTime

    @model_validator(mode="after")
    def check_order(self) -> Self:
        if self.start >= self.end:
            raise ValueError("End time must be later than start time on the same day.")
        return self


class AvailabilityDay(BaseModel):
    model_config = ConfigDict(extra="forbid")

    weekday: Weekday
    intervals: Annotated[list[TimeInterval], Field(max_length=1440)]

    @model_validator(mode="after")
    def check_overlap(self) -> Self:
        ordered = sorted(self.intervals, key=lambda interval: interval.start)
        if any(left.end > right.start for left, right in zip(ordered, ordered[1:])):
            raise ValueError("Availability intervals must not overlap.")
        return self


class AvailabilityInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    days: Annotated[list[AvailabilityDay], Field(min_length=7, max_length=7)]

    @model_validator(mode="after")
    def check_week(self) -> Self:
        if {day.weekday for day in self.days} != set(WEEKDAYS):
            raise ValueError("Supply each ISO weekday exactly once.")
        return self


class AvailabilityView(BaseModel):
    timezone: Literal["Australia/Adelaide"] = "Australia/Adelaide"
    # Null marks a week that has never been submitted.
    updated_at: datetime | None
    days: list[AvailabilityDay] | None


class TeamAvailabilityMember(BaseModel):
    id: UUID
    email: str
    role: MembershipRole
    availability: AvailabilityView
