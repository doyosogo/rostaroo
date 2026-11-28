from datetime import UTC, datetime
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.api.availability_schemas import as_clock
from app.api.roster_schemas import (
    AmendmentInput,
    AmendmentView,
    RosterView,
    ShiftAvailability,
    ShiftInput,
)
from app.api.rosters import (
    apply_shift,
    assignment_status,
    check_assignment_day,
    get_roster_or_404,
    get_shift_or_404,
    roster_view,
    validate_assignment,
    write_error,
)
from app.api.security import DB, CurrentUser, TeamManagement, require_trusted_origin
from app.models import RosterAmendment, RosterShift, User, WeeklyRoster
from app.services.scheduling import lock_scheduling_member

router = APIRouter(
    prefix="/organisations/{organisation_id}/rosters/{roster_id}/amendments",
    tags=["roster amendments"],
)


def require_published(roster: WeeklyRoster) -> None:
    if roster.status != "published":
        raise HTTPException(409, "Only published rosters can be amended.")


def snapshot(shift: RosterShift) -> dict:
    return ShiftInput(
        assigned_user_id=shift.assigned_user_id,
        shift_date=shift.shift_date,
        start=as_clock(shift.start_minute),
        end=as_clock(shift.end_minute),
        note=shift.note,
    ).model_dump(mode="json")


def record_amendment(
    db: Session,
    roster: WeeklyRoster,
    shift: RosterShift,
    *,
    actor_id: UUID,
    action: str,
    reason: str,
    before: dict | None,
    after: dict | None,
    now: datetime,
) -> None:
    roster.revision += 1
    roster.last_amended_at = roster.updated_at = now
    db.add(
        RosterAmendment(
            roster_id=roster.id,
            organisation_id=roster.organisation_id,
            week_start_date=roster.week_start_date,
            revision=roster.revision,
            action=action,
            shift_id=shift.id,
            before=before,
            after=after,
            amended_by_user_id=actor_id,
            reason=reason,
            created_at=now,
        )
    )


@router.get("")
def history(
    organisation_id: UUID, roster_id: UUID, _role: TeamManagement, db: DB
) -> list[AmendmentView]:
    roster = get_roster_or_404(db, organisation_id, roster_id)
    require_published(roster)
    rows = db.execute(
        select(RosterAmendment, User.email)
        .join(User, User.id == RosterAmendment.amended_by_user_id)
        .where(RosterAmendment.roster_id == roster.id)
        .order_by(RosterAmendment.revision.desc())
    )
    return [
        AmendmentView(
            revision=row.revision,
            action=row.action,
            reason=row.reason,
            shift_id=row.shift_id,
            created_at=row.created_at,
            actor_email=email,
            before=row.before,
            after=row.after,
        )
        for row, email in rows
    ]


@router.post("/availability", dependencies=[Depends(require_trusted_origin)])
def preview(
    organisation_id: UUID, roster_id: UUID, payload: ShiftInput, _role: TeamManagement, db: DB
) -> ShiftAvailability:
    roster = get_roster_or_404(db, organisation_id, roster_id)
    require_published(roster)
    validate_assignment(db, roster, payload)
    check_assignment_day(db, roster, payload)
    return ShiftAvailability(availability=assignment_status(db, organisation_id, payload))


@router.post("", status_code=201, dependencies=[Depends(require_trusted_origin)])
def amend(
    organisation_id: UUID,
    roster_id: UUID,
    payload: AmendmentInput,
    _role: TeamManagement,
    user: CurrentUser,
    db: DB,
) -> RosterView:
    try:
        roster = get_roster_or_404(db, organisation_id, roster_id, lock=True)
        require_published(roster)
        if roster.revision != payload.revision:
            raise HTTPException(
                409,
                "This roster revision changed. Reload and review the latest published schedule.",
            )
        if payload.shift_id is None:
            shift = RosterShift(
                roster_id=roster.id,
                organisation_id=organisation_id,
                week_start_date=roster.week_start_date,
            )
            before = None
        else:
            shift = get_shift_or_404(db, roster, payload.shift_id)
            before = snapshot(shift)

        assignees = {shift.assigned_user_id} if before is not None else set()
        if payload.shift is not None:
            validate_assignment(db, roster, payload.shift)
            assignees.add(payload.shift.assigned_user_id)
        # Publication/draft writes use the same roster lock. Approvals lock only one membership.
        for assignee in sorted(assignees):
            if lock_scheduling_member(db, organisation_id, assignee) is None:
                raise HTTPException(422, "Select a current member of this organisation.")

        now = datetime.now(UTC)
        if payload.shift is None:
            db.delete(shift)
            after = None
        else:
            check_assignment_day(db, roster, payload.shift)
            if (
                assignment_status(db, organisation_id, payload.shift) != "within_hours"
                and not payload.acknowledge_warnings
            ):
                raise HTTPException(
                    409, "Review and acknowledge availability warnings before amending."
                )
            apply_shift(roster, shift, payload.shift, now)
            db.add(shift)
            after = snapshot(shift)
        db.flush()
        record_amendment(
            db,
            roster,
            shift,
            actor_id=user.id,
            action=payload.action,
            reason=payload.reason,
            before=before,
            after=after,
            now=now,
        )
        result = roster_view(db, roster)
        db.commit()
    except SQLAlchemyError as error:
        raise write_error(db, error) from None
    return result
