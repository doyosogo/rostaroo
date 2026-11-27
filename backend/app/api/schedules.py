from uuid import UUID

from fastapi import APIRouter
from sqlalchemy import or_, select

from app.api.availability_schemas import as_clock
from app.api.roster_schemas import PersonalAmendment, PersonalSchedule, PersonalShift, WeekStart
from app.api.security import DB, CurrentUser, OrganisationRole
from app.models import RosterAmendment, RosterShift, WeeklyRoster

router = APIRouter(prefix="/organisations/{organisation_id}/my-shifts", tags=["my shifts"])


@router.get("", response_model_exclude_unset=True)
def my_shifts(
    organisation_id: UUID,
    week_start_date: WeekStart,
    _role: OrganisationRole,
    user: CurrentUser,
    db: DB,
    include_history: bool = False,
) -> PersonalSchedule:
    roster_id = None
    if include_history:
        # Keep current shifts and history coherent during an amendment.
        roster_id = db.scalar(
            select(WeeklyRoster.id)
            .where(
                WeeklyRoster.organisation_id == organisation_id,
                WeeklyRoster.week_start_date == week_start_date,
                WeeklyRoster.status == "published",
            )
            .with_for_update(read=True)
        )
        if roster_id is None:
            return PersonalSchedule(week_start_date=week_start_date, shifts=[], history=[])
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
    schedule = PersonalSchedule(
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
    if include_history:
        member = str(user.id)
        rows = db.scalars(
            select(RosterAmendment)
            .where(
                RosterAmendment.roster_id == roster_id,
                or_(
                    RosterAmendment.before["assigned_user_id"].astext == member,
                    RosterAmendment.after["assigned_user_id"].astext == member,
                ),
            )
            .order_by(RosterAmendment.revision.desc())
        )

        def personal(data: dict | None, shift_id: UUID) -> PersonalShift | None:
            if data is None or data["assigned_user_id"] != member:
                return None
            return PersonalShift.model_validate({**data, "id": shift_id})

        schedule.history = [
            PersonalAmendment(
                revision=row.revision,
                created_at=row.created_at,
                before=personal(row.before, row.shift_id),
                after=personal(row.after, row.shift_id),
            )
            for row in rows
        ]
    return schedule
