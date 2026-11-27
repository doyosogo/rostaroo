from datetime import date
from uuid import UUID

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Membership, TimeOffRequest


def lock_scheduling_member(db: Session, organisation_id: UUID, user_id: UUID) -> Membership | None:
    # The same membership row guards approved time off and incoming assignments.
    return db.scalar(
        select(Membership)
        .where(Membership.organisation_id == organisation_id, Membership.user_id == user_id)
        .with_for_update(key_share=True)
    )


def has_approved_time_off(db: Session, organisation_id: UUID, user_id: UUID, day: date) -> bool:
    return (
        db.scalar(
            select(TimeOffRequest.id)
            .where(
                TimeOffRequest.organisation_id == organisation_id,
                TimeOffRequest.user_id == user_id,
                TimeOffRequest.status == "approved",
                TimeOffRequest.start_date <= day,
                TimeOffRequest.end_date >= day,
            )
            .limit(1)
        )
        is not None
    )
