from collections import defaultdict
from collections.abc import Sequence
from datetime import date
from typing import Literal
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import AvailabilityInterval, WeeklyAvailability

AvailabilityStatus = Literal["not_submitted", "unavailable", "outside_hours", "within_hours"]
AvailabilityCalendar = dict[int, list[tuple[int, int]]]


def load_calendars(
    db: Session, organisation_id: UUID, user_ids: set[UUID]
) -> dict[UUID, AvailabilityCalendar]:
    calendars: dict[UUID, AvailabilityCalendar] = {}
    if not user_ids:
        return calendars

    rows = db.execute(
        select(
            WeeklyAvailability.user_id,
            AvailabilityInterval.weekday,
            AvailabilityInterval.start_minute,
            AvailabilityInterval.end_minute,
        )
        .outerjoin(AvailabilityInterval)
        .where(
            WeeklyAvailability.organisation_id == organisation_id,
            WeeklyAvailability.user_id.in_(user_ids),
        )
        .order_by(AvailabilityInterval.start_minute)
    )
    for user_id, weekday, start, end in rows:
        calendar = calendars.setdefault(user_id, defaultdict(list))
        if weekday is not None:
            calendar[weekday].append((start, end))
    return calendars


def assess_availability(
    calendar: AvailabilityCalendar | None, shift_date: date, start: int, end: int
) -> AvailabilityStatus:
    if calendar is None:
        return "not_submitted"
    intervals = calendar.get(shift_date.isoweekday(), [])
    return assess_interval(start, end, intervals)


def assess_interval(
    start: int, end: int, intervals: Sequence[tuple[int, int]]
) -> AvailabilityStatus:
    if not intervals:
        return "unavailable"

    # Advance through consecutive coverage. A gap anywhere in the shift is a warning.
    covered_until = start
    for available_start, available_end in intervals:
        if available_start > covered_until:
            break
        covered_until = max(covered_until, available_end)
        if covered_until >= end:
            return "within_hours"
    return "outside_hours"
