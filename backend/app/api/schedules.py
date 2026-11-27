from uuid import UUID

from fastapi import APIRouter
from sqlalchemy import select

from app.api.availability_schemas import as_clock
from app.api.roster_schemas import PersonalSchedule, PersonalShift, WeekStart
from app.api.security import DB, CurrentUser, OrganisationRole
from app.models import RosterShift, WeeklyRoster

router = APIRouter(prefix="/organisations/{organisation_id}/my-shifts", tags=["my shifts"])


@router.get("")
def my_shifts(
    organisation_id: UUID,
    week_start_date: WeekStart,
    _role: OrganisationRole,
    user: CurrentUser,
    db: DB,
) -> PersonalSchedule:
    shifts = db.scalars(
        select(RosterShift)
        .join(WeeklyRoster, WeeklyRoster.id == RosterShift.roster_id)
        .where(
            WeeklyRoster.organisation_id == organisation_id,
            WeeklyRoster.week_start_date == week_start_date,
            WeeklyRoster.status == "published",
            RosterShift.assigned_user_id == user.id,
        )
        .order_by(RosterShift.shift_date, RosterShift.start_minute, RosterShift.id)
    )
    return PersonalSchedule(
        week_start_date=week_start_date,
        shifts=[
            PersonalShift(
                id=shift.id,
                shift_date=shift.shift_date,
                start=as_clock(shift.start_minute),
                end=as_clock(shift.end_minute),
                note=shift.note,
            )
            for shift in shifts
        ],
    )
