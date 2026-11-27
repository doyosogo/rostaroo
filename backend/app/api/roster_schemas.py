import re
from datetime import date, datetime, timedelta
from typing import Annotated, Literal
from uuid import UUID

from pydantic import AfterValidator, BaseModel, BeforeValidator, ConfigDict, Field

from app.api.availability_schemas import TimeInterval
from app.api.schemas import trimmed
from app.services.roster_availability import AvailabilityStatus


def date_only(value: object) -> object:
    if type(value) is date or (
        isinstance(value, str) and re.fullmatch(r"[0-9]{4}-[0-9]{2}-[0-9]{2}", value)
    ):
        return value
    raise ValueError("Use a calendar date in YYYY-MM-DD format.")


def monday(value: date) -> date:
    if value.isoweekday() != 1 or value > date.max - timedelta(days=6):
        raise ValueError("Roster weeks must start on a Monday and contain seven calendar dates.")
    return value


CalendarDate = Annotated[date, BeforeValidator(date_only)]
WeekStart = Annotated[CalendarDate, AfterValidator(monday)]


class RosterInput(BaseModel):
    model_config = ConfigDict(extra="forbid")

    week_start_date: WeekStart


class ShiftInput(TimeInterval):
    assigned_user_id: UUID
    shift_date: CalendarDate
    note: Annotated[str, BeforeValidator(trimmed), Field(max_length=200)] | None = None


class RosterSummary(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: UUID
    week_start_date: date
    status: Literal["draft"]
    updated_at: datetime


class ShiftAvailability(BaseModel):
    availability: AvailabilityStatus


class ShiftView(ShiftInput, ShiftAvailability):
    id: UUID
    assigned_email: str


class RosterView(RosterSummary):
    shifts: list[ShiftView]
