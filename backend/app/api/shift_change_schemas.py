from datetime import date, datetime
from typing import Annotated, Literal
from uuid import UUID

from pydantic import BaseModel, BeforeValidator, ConfigDict, Field

from app.api.roster_schemas import ShiftInput
from app.api.schemas import trimmed
from app.services.roster_availability import AvailabilityStatus

RequestStatus = Literal[
    "pending_target", "pending_manager", "approved", "declined", "withdrawn", "stale"
]
ChangeType = Literal["cover", "swap"]
Note = Annotated[str, BeforeValidator(trimmed), Field(max_length=200)] | None


class CreateChange(BaseModel):
    model_config = ConfigDict(extra="forbid")

    request_type: ChangeType
    source_shift_id: UUID
    target_id: UUID
    note: Note = None


class TargetDecision(BaseModel):
    model_config = ConfigDict(extra="forbid")

    decision: Literal["accept", "decline"]
    target_shift_id: UUID | None = None


class ManagerDecision(BaseModel):
    model_config = ConfigDict(extra="forbid")

    decision: Literal["approve", "decline"]
    revision: Annotated[int, Field(strict=True, ge=1)]
    acknowledge_warnings: Annotated[bool, Field(strict=True)] = False
    manager_response: Note = None


class ChangeView(BaseModel):
    id: UUID
    request_type: ChangeType
    status: RequestStatus
    week_start_date: date
    roster_revision: int
    approved_revision: int | None
    requester_id: UUID
    requester_email: str
    target_id: UUID
    target_email: str
    source_shift_id: UUID
    target_shift_id: UUID | None
    source_snapshot: ShiftInput
    target_snapshot: ShiftInput | None
    note: str | None
    manager_response: str | None
    target_accepted_at: datetime | None
    created_at: datetime
    resolved_at: datetime | None


class ChangeReview(BaseModel):
    can_decide: bool
    request: ChangeView
    proposed: list[ShiftInput]
    availability: list[AvailabilityStatus]
    conflicts: list[str]
