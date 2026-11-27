from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException, Response
from sqlalchemy import select
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.api.availability_schemas import as_clock, as_minutes
from app.api.roster_schemas import (
    RosterInput,
    RosterSummary,
    RosterView,
    ShiftAvailability,
    ShiftInput,
    ShiftView,
    WeekStart,
)
from app.api.security import DB, CurrentUser, TeamManagement, require_trusted_origin
from app.models import Membership, RosterShift, User, WeeklyRoster
from app.services.roster_availability import AvailabilityStatus, assess_availability, load_calendars

router = APIRouter(prefix="/organisations/{organisation_id}/rosters", tags=["draft rosters"])
trusted_origin = [Depends(require_trusted_origin)]
shift_path = "/{roster_id}/shifts"


def get_roster_or_404(
    db: Session, organisation_id: UUID, roster_id: UUID, *, lock: bool = False
) -> WeeklyRoster:
    query = select(WeeklyRoster).where(
        WeeklyRoster.organisation_id == organisation_id,
        WeeklyRoster.id == roster_id,
        WeeklyRoster.status == "draft",
    )
    if lock:
        # Serialize edits to the same weekly draft, including changes to different shifts.
        query = query.with_for_update(key_share=True)
    roster = db.scalar(query)
    if roster is None:
        raise HTTPException(404, "Draft roster was not found.")
    return roster


def get_shift_or_404(db: Session, roster: WeeklyRoster, shift_id: UUID) -> RosterShift:
    shift = db.scalar(
        select(RosterShift).where(RosterShift.roster_id == roster.id, RosterShift.id == shift_id)
    )
    if shift is None:
        raise HTTPException(404, "Shift was not found in this roster.")
    return shift


def shift_view(shift: RosterShift, email: str, availability: AvailabilityStatus) -> ShiftView:
    return ShiftView(
        id=shift.id,
        assigned_user_id=shift.assigned_user_id,
        assigned_email=email,
        shift_date=shift.shift_date,
        start=as_clock(shift.start_minute),
        end=as_clock(shift.end_minute),
        note=shift.note,
        availability=availability,
    )


def write_error(db: Session, error: SQLAlchemyError) -> HTTPException:
    db.rollback()
    if isinstance(error, IntegrityError):
        constraint = getattr(getattr(error.orig, "diag", None), "constraint_name", None)
        if constraint == "ex_roster_shifts_no_overlap":
            return HTTPException(409, "This member already has an overlapping shift on that date.")
        if constraint == "fk_roster_shifts_membership":
            return HTTPException(422, "Select a current member of this organisation.")
    return HTTPException(500, "Could not save the draft roster. Please try again.")


@router.get("")
def list_rosters(
    organisation_id: UUID, _role: TeamManagement, db: DB, week_start_date: WeekStart | None = None
) -> list[RosterSummary]:
    query = select(WeeklyRoster).where(
        WeeklyRoster.organisation_id == organisation_id, WeeklyRoster.status == "draft"
    )
    if week_start_date is not None:
        query = query.where(WeeklyRoster.week_start_date == week_start_date)
    return [
        RosterSummary.model_validate(row)
        for row in db.scalars(query.order_by(WeeklyRoster.week_start_date.desc()))
    ]


@router.post(
    "", status_code=201, dependencies=trusted_origin, responses={200: {"model": RosterSummary}}
)
def create_roster(
    organisation_id: UUID,
    payload: RosterInput,
    response: Response,
    _role: TeamManagement,
    user: CurrentUser,
    db: DB,
) -> RosterSummary:
    try:
        roster = db.scalar(
            insert(WeeklyRoster)
            .values(
                organisation_id=organisation_id,
                week_start_date=payload.week_start_date,
                created_by_user_id=user.id,
            )
            .on_conflict_do_nothing(constraint="uq_rosters_organisation_week")
            .returning(WeeklyRoster)
        )
        if roster is None:
            response.status_code = 200
            roster = db.scalars(
                select(WeeklyRoster).where(
                    WeeklyRoster.organisation_id == organisation_id,
                    WeeklyRoster.week_start_date == payload.week_start_date,
                )
            ).one()
        result = RosterSummary.model_validate(roster)
        db.commit()
    except SQLAlchemyError as error:
        raise write_error(db, error) from None
    return result


@router.get("/{roster_id}")
def read_roster(
    organisation_id: UUID, roster_id: UUID, _role: TeamManagement, db: DB
) -> RosterView:
    roster = get_roster_or_404(db, organisation_id, roster_id)
    rows = db.execute(
        select(RosterShift, User.email)
        .join(User, User.id == RosterShift.assigned_user_id)
        .where(RosterShift.roster_id == roster.id)
        .order_by(RosterShift.shift_date, RosterShift.start_minute, RosterShift.id)
    ).all()
    calendars = load_calendars(db, organisation_id, {shift.assigned_user_id for shift, _ in rows})
    return RosterView(
        **RosterSummary.model_validate(roster).model_dump(),
        shifts=[
            shift_view(
                shift,
                email,
                assess_availability(
                    calendars.get(shift.assigned_user_id),
                    shift.shift_date,
                    shift.start_minute,
                    shift.end_minute,
                ),
            )
            for shift, email in rows
        ],
    )


def validate_assignment(db: Session, roster: WeeklyRoster, payload: ShiftInput) -> str:
    if not 0 <= (payload.shift_date - roster.week_start_date).days <= 6:
        raise HTTPException(422, "Choose a shift date within this roster week.")
    email = db.scalar(
        select(User.email)
        .join(Membership, Membership.user_id == User.id)
        .where(
            Membership.organisation_id == roster.organisation_id,
            User.id == payload.assigned_user_id,
        )
    )
    if email is None:
        raise HTTPException(422, "Select a current member of this organisation.")
    return email


def assignment_status(
    db: Session, organisation_id: UUID, payload: ShiftInput
) -> AvailabilityStatus:
    calendar = load_calendars(db, organisation_id, {payload.assigned_user_id}).get(
        payload.assigned_user_id
    )
    return assess_availability(
        calendar, payload.shift_date, as_minutes(payload.start), as_minutes(payload.end)
    )


@router.post(f"{shift_path}/availability", dependencies=trusted_origin)
def preview_availability(
    organisation_id: UUID,
    roster_id: UUID,
    payload: ShiftInput,
    _role: TeamManagement,
    db: DB,
) -> ShiftAvailability:
    roster = get_roster_or_404(db, organisation_id, roster_id)
    validate_assignment(db, roster, payload)
    return ShiftAvailability(availability=assignment_status(db, organisation_id, payload))


def save_shift(
    db: Session, roster: WeeklyRoster, shift: RosterShift, payload: ShiftInput
) -> ShiftView:
    email = validate_assignment(db, roster, payload)
    shift.assigned_user_id = payload.assigned_user_id
    shift.shift_date = payload.shift_date
    shift.start_minute = as_minutes(payload.start)
    shift.end_minute = as_minutes(payload.end)
    shift.note = payload.note or None
    now = datetime.now(UTC)
    shift.updated_at = roster.updated_at = now
    if shift.id is None:
        shift.created_at = now
    db.add(shift)
    try:
        db.flush()
        status = assignment_status(db, roster.organisation_id, payload)
        result = shift_view(shift, email, status)
        db.commit()
    except SQLAlchemyError as error:
        raise write_error(db, error) from None
    return result


@router.post(shift_path, status_code=201, dependencies=trusted_origin)
def add_shift(
    organisation_id: UUID, roster_id: UUID, payload: ShiftInput, _role: TeamManagement, db: DB
) -> ShiftView:
    roster = get_roster_or_404(db, organisation_id, roster_id, lock=True)
    shift = RosterShift(
        roster_id=roster.id,
        organisation_id=roster.organisation_id,
        week_start_date=roster.week_start_date,
    )
    return save_shift(db, roster, shift, payload)


@router.put(f"{shift_path}/{{shift_id}}", dependencies=trusted_origin)
def update_shift(
    organisation_id: UUID,
    roster_id: UUID,
    shift_id: UUID,
    payload: ShiftInput,
    _role: TeamManagement,
    db: DB,
) -> ShiftView:
    roster = get_roster_or_404(db, organisation_id, roster_id, lock=True)
    return save_shift(db, roster, get_shift_or_404(db, roster, shift_id), payload)


@router.delete(f"{shift_path}/{{shift_id}}", status_code=204, dependencies=trusted_origin)
def remove_shift(
    organisation_id: UUID, roster_id: UUID, shift_id: UUID, _role: TeamManagement, db: DB
) -> None:
    roster = get_roster_or_404(db, organisation_id, roster_id, lock=True)
    db.delete(get_shift_or_404(db, roster, shift_id))
    roster.updated_at = datetime.now(UTC)
    try:
        db.commit()
    except SQLAlchemyError as error:
        raise write_error(db, error) from None
