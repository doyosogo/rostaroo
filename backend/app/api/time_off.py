from datetime import UTC, date, datetime
from typing import Annotated, Literal, Self
from uuid import UUID
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, BeforeValidator, ConfigDict, Field, model_validator
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.roster_schemas import CalendarDate
from app.api.schemas import MembershipRole, trimmed
from app.api.security import (
    DB,
    CurrentUser,
    OrganisationRole,
    TeamManagement,
    require_trusted_origin,
)
from app.models import Membership, RosterShift, TimeOffRequest, User, WeeklyRoster
from app.services.scheduling import lock_scheduling_member

router = APIRouter(prefix="/organisations/{organisation_id}/time-off", tags=["time off"])
trusted_origin = [Depends(require_trusted_origin)]
Status = Literal["pending", "approved", "declined", "withdrawn"]
Note = Annotated[str, BeforeValidator(trimmed), Field(max_length=200)] | None
ADELAIDE = ZoneInfo("Australia/Adelaide")


class RequestInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    start_date: CalendarDate
    end_date: CalendarDate
    employee_note: Note = None

    @model_validator(mode="after")
    def ordered_dates(self) -> Self:
        if self.end_date < self.start_date:
            raise ValueError("End date must be on or after the start date.")
        return self


class DecisionInput(BaseModel):
    model_config = ConfigDict(extra="forbid")
    status: Literal["approved", "declined"]
    manager_response: Note = None


class RequestView(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: UUID
    start_date: date
    end_date: date
    status: Status
    employee_note: str | None
    manager_response: str | None
    created_at: datetime
    resolved_at: datetime | None


class ReviewView(RequestView):
    requester_email: str
    requester_role: MembershipRole


def scoped_request(
    db: Session,
    organisation_id: UUID,
    request_id: UUID,
    user_id: UUID | None = None,
    *,
    lock: bool = False,
) -> TimeOffRequest:
    query = select(TimeOffRequest).where(
        TimeOffRequest.organisation_id == organisation_id, TimeOffRequest.id == request_id
    )
    if user_id is not None:
        query = query.where(TimeOffRequest.user_id == user_id)
    if lock:
        query = query.with_for_update().execution_options(populate_existing=True)
    row = db.scalar(query)
    if row is None:
        raise HTTPException(404, "Time-off request was not found.")
    return row


def resolve(
    row: TimeOffRequest, user_id: UUID, status: Status, response: str | None = None
) -> None:
    if row.status != "pending":
        raise HTTPException(409, "Only pending requests can be resolved.")
    row.status = status
    row.resolved_by_user_id = user_id
    row.resolved_at = row.updated_at = datetime.now(UTC)
    row.manager_response = response or None


@router.post("/me", status_code=201, dependencies=trusted_origin, response_model=RequestView)
def create_request(
    organisation_id: UUID, user: CurrentUser, _role: OrganisationRole, db: DB, payload: RequestInput
) -> TimeOffRequest:
    row = TimeOffRequest(
        organisation_id=organisation_id,
        user_id=user.id,
        start_date=payload.start_date,
        end_date=payload.end_date,
        employee_note=payload.employee_note or None,
    )
    db.add(row)
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        if (
            getattr(getattr(error.orig, "diag", None), "constraint_name", None)
            == "ex_time_off_active_overlap"
        ):
            raise HTTPException(409, "These dates overlap a pending or approved request.") from None
        raise HTTPException(500, "Could not save the request.") from None
    return row


@router.get("/me", response_model=list[RequestView])
def own_requests(
    organisation_id: UUID, user: CurrentUser, _role: OrganisationRole, db: DB
) -> list[TimeOffRequest]:
    return list(
        db.scalars(
            select(TimeOffRequest)
            .where(
                TimeOffRequest.organisation_id == organisation_id, TimeOffRequest.user_id == user.id
            )
            .order_by(TimeOffRequest.created_at.desc(), TimeOffRequest.id)
        )
    )


@router.get("/me/{request_id}", response_model=RequestView)
def own_request(
    organisation_id: UUID, request_id: UUID, user: CurrentUser, _role: OrganisationRole, db: DB
) -> TimeOffRequest:
    return scoped_request(db, organisation_id, request_id, user.id)


@router.post("/me/{request_id}/withdraw", response_model=RequestView, dependencies=trusted_origin)
def withdraw_request(
    organisation_id: UUID, request_id: UUID, user: CurrentUser, _role: OrganisationRole, db: DB
) -> TimeOffRequest:
    row = scoped_request(db, organisation_id, request_id, user.id, lock=True)
    resolve(row, user.id, "withdrawn")
    db.commit()
    return row


@router.get("")
def review_requests(
    organisation_id: UUID,
    user: CurrentUser,
    role: TeamManagement,
    db: DB,
    status: Status | None = None,
    upcoming: bool = False,
) -> list[ReviewView]:
    permitted_roles = ["employee", "manager"] if role == "owner" else ["employee"]
    query = (
        select(TimeOffRequest, User.email, Membership.role)
        .join(
            Membership,
            (Membership.organisation_id == TimeOffRequest.organisation_id)
            & (Membership.user_id == TimeOffRequest.user_id),
        )
        .join(User, User.id == TimeOffRequest.user_id)
        .where(
            TimeOffRequest.organisation_id == organisation_id,
            TimeOffRequest.user_id != user.id,
            Membership.role.in_(permitted_roles),
        )
    )
    if status is not None:
        query = query.where(TimeOffRequest.status == status)
    if upcoming:
        query = query.where(
            TimeOffRequest.status == "approved",
            TimeOffRequest.end_date >= datetime.now(ADELAIDE).date(),
        )
    return [
        ReviewView(
            **RequestView.model_validate(row).model_dump(),
            requester_email=email,
            requester_role=member_role,
        )
        for row, email, member_role in db.execute(
            query.order_by(TimeOffRequest.start_date, TimeOffRequest.id)
        )
    ]


def ensure_no_shifts(db: Session, row: TimeOffRequest) -> None:
    conflicts = db.execute(
        select(RosterShift.shift_date, WeeklyRoster.status)
        .join(WeeklyRoster, WeeklyRoster.id == RosterShift.roster_id)
        .where(
            RosterShift.organisation_id == row.organisation_id,
            RosterShift.assigned_user_id == row.user_id,
            RosterShift.shift_date.between(row.start_date, row.end_date),
        )
        .distinct()
        .order_by(RosterShift.shift_date, WeeklyRoster.status)
    ).all()
    if not conflicts:
        return
    days = ", ".join(f"{day.isoformat()} ({status})" for day, status in conflicts)
    instruction = (
        "Published rosters are read-only through ordinary edits. An authorised manager must amend or remove "
        "the conflicting published assignments through the roster amendment workflow before retrying approval."
        if any(status == "published" for _, status in conflicts)
        else "Remove or reassign the conflicting draft shifts before approving."
    )
    raise HTTPException(409, f"Assigned shifts conflict on {days}. {instruction}")


@router.post("/{request_id}/decision", response_model=RequestView, dependencies=trusted_origin)
def decide_request(
    organisation_id: UUID,
    request_id: UUID,
    user: CurrentUser,
    role: TeamManagement,
    db: DB,
    payload: DecisionInput,
) -> TimeOffRequest:
    row = scoped_request(db, organisation_id, request_id)
    if row.user_id == user.id:
        raise HTTPException(403, "You cannot resolve your own request.")
    member = lock_scheduling_member(db, organisation_id, row.user_id)
    if member is None or member.role not in (
        {"employee", "manager"} if role == "owner" else {"employee"}
    ):
        raise HTTPException(403, "You cannot resolve requests for this role.")
    row = scoped_request(db, organisation_id, request_id, lock=True)
    if row.status != "pending":
        raise HTTPException(409, "Only pending requests can be resolved.")
    if payload.status == "approved":
        ensure_no_shifts(db, row)
    resolve(row, user.id, payload.status, payload.manager_response)
    db.commit()
    return row
