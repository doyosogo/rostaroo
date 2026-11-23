from collections.abc import Iterable
from datetime import UTC, datetime
from itertools import groupby
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import and_, delete, select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.api.availability_schemas import (
    WEEKDAYS,
    AvailabilityDay,
    AvailabilityInput,
    AvailabilityView,
    TeamAvailabilityMember,
    TimeInterval,
    as_clock,
    as_minutes,
)
from app.api.security import DB, CurrentUser, TeamManagement, require_trusted_origin
from app.models import AvailabilityInterval, Membership, User, WeeklyAvailability

router = APIRouter(prefix="/organisations/{organisation_id}/availability", tags=["availability"])


def require_membership(
    db: Session, organisation_id: UUID, user_id: UUID, *, lock: bool = False
) -> None:
    query = select(Membership.user_id).where(
        Membership.organisation_id == organisation_id, Membership.user_id == user_id
    )
    if lock:
        # A membership exists even before the first submission, so it serialises all saves.
        query = query.with_for_update(key_share=True)
    if db.scalar(query) is None:
        raise HTTPException(status_code=404, detail="Organisation was not found.")


def availability_view(
    template: WeeklyAvailability | None, intervals: Iterable[AvailabilityInterval | None]
) -> AvailabilityView:
    if template is None:
        return AvailabilityView(updated_at=None, days=None)

    days: dict[int, list[TimeInterval]] = {weekday: [] for weekday in WEEKDAYS}
    for interval in intervals:
        if interval is not None:
            days[interval.weekday].append(
                TimeInterval(
                    start=as_clock(interval.start_minute), end=as_clock(interval.end_minute)
                )
            )
    return AvailabilityView(
        updated_at=template.updated_at.astimezone(UTC),
        days=[AvailabilityDay(weekday=weekday, intervals=items) for weekday, items in days.items()],
    )


@router.get("/me")
def get_own_availability(organisation_id: UUID, user: CurrentUser, db: DB) -> AvailabilityView:
    require_membership(db, organisation_id, user.id)
    rows = db.execute(
        select(WeeklyAvailability, AvailabilityInterval)
        .outerjoin(AvailabilityInterval)
        .where(
            WeeklyAvailability.organisation_id == organisation_id,
            WeeklyAvailability.user_id == user.id,
        )
        .order_by(AvailabilityInterval.weekday, AvailabilityInterval.start_minute)
    ).all()
    template = rows[0][0] if rows else None
    return availability_view(template, (interval for _, interval in rows))


@router.put("/me", dependencies=[Depends(require_trusted_origin)])
def save_own_availability(
    organisation_id: UUID, payload: AvailabilityInput, user: CurrentUser, db: DB
) -> AvailabilityView:
    try:
        require_membership(db, organisation_id, user.id, lock=True)
        template = db.scalar(
            select(WeeklyAvailability).where(
                WeeklyAvailability.organisation_id == organisation_id,
                WeeklyAvailability.user_id == user.id,
            )
        )
        now = datetime.now(UTC)
        if template is None:
            template = WeeklyAvailability(
                organisation_id=organisation_id, user_id=user.id, created_at=now, updated_at=now
            )
            db.add(template)
            db.flush()
        else:
            db.execute(
                delete(AvailabilityInterval).where(AvailabilityInterval.template_id == template.id)
            )
            template.updated_at = now

        intervals = [
            AvailabilityInterval(
                template_id=template.id,
                weekday=day.weekday,
                start_minute=as_minutes(interval.start),
                end_minute=as_minutes(interval.end),
            )
            for day in sorted(payload.days, key=lambda day: day.weekday)
            for interval in sorted(day.intervals, key=lambda interval: interval.start)
        ]
        db.add_all(intervals)
        result = availability_view(template, intervals)
        db.commit()
    except SQLAlchemyError:
        db.rollback()
        raise HTTPException(
            status_code=500, detail="Could not save availability. Please try again."
        ) from None
    return result


@router.get("/team")
def get_team_availability(
    organisation_id: UUID, _role: TeamManagement, db: DB
) -> list[TeamAvailabilityMember]:
    rows = db.execute(
        select(User.id, User.email, Membership.role, WeeklyAvailability, AvailabilityInterval)
        .join(Membership, Membership.user_id == User.id)
        .outerjoin(
            WeeklyAvailability,
            and_(
                WeeklyAvailability.organisation_id == Membership.organisation_id,
                WeeklyAvailability.user_id == Membership.user_id,
            ),
        )
        .outerjoin(AvailabilityInterval)
        .where(Membership.organisation_id == organisation_id)
        .order_by(
            User.email, User.id, AvailabilityInterval.weekday, AvailabilityInterval.start_minute
        )
    )
    members = []
    for (user_id, email, role), records in groupby(
        rows, key=lambda row: (row.id, row.email, row.role)
    ):
        first = next(records)
        intervals = [first[4], *(row[4] for row in records)]
        members.append(
            TeamAvailabilityMember(
                id=user_id,
                email=email,
                role=role,
                availability=availability_view(first[3], intervals),
            )
        )
    return members
