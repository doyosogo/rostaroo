from datetime import UTC, datetime
from typing import Literal
from uuid import UUID

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import or_, select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.api.amendments import record_amendment, snapshot
from app.api.availability_schemas import as_minutes
from app.api.roster_schemas import ShiftInput
from app.api.rosters import assignment_status, get_roster_or_404, write_error
from app.api.security import (
    DB,
    CurrentUser,
    OrganisationRole,
    TeamManagement,
    require_trusted_origin,
)
from app.api.shift_change_schemas import (
    ChangeReview,
    ChangeView,
    CreateChange,
    ManagerDecision,
    RequestStatus,
    TargetDecision,
)
from app.models import Membership, RosterShift, ShiftChangeRequest, User, WeeklyRoster
from app.services.scheduling import has_approved_time_off, lock_scheduling_member

router = APIRouter(prefix="/organisations/{organisation_id}/shift-changes", tags=["shift changes"])
csrf = [Depends(require_trusted_origin)]
PENDING = ("pending_target", "pending_manager")


def effective_status(row: ShiftChangeRequest, roster: WeeklyRoster) -> str:
    if row.status in PENDING and (
        roster.status != "published" or row.roster_revision != roster.revision
    ):
        return "stale"
    return row.status


def view(db: Session, row: ShiftChangeRequest, roster: WeeklyRoster) -> ChangeView:
    emails = dict(
        db.execute(
            select(User.id, User.email).where(User.id.in_([row.requester_id, row.target_id]))
        )
        .tuples()
        .all()
    )
    return ChangeView.model_validate(
        {
            **{
                key: getattr(row, key)
                for key in ChangeView.model_fields
                if key not in {"requester_email", "target_email", "status"}
            },
            "status": effective_status(row, roster),
            "requester_email": emails[row.requester_id],
            "target_email": emails[row.target_id],
        }
    )


def scoped(db: Session, organisation_id: UUID, request_id: UUID) -> ShiftChangeRequest:
    row = db.scalar(
        select(ShiftChangeRequest)
        .where(
            ShiftChangeRequest.organisation_id == organisation_id,
            ShiftChangeRequest.id == request_id,
        )
        .execution_options(populate_existing=True)
    )
    if row is None:
        raise HTTPException(404, "Shift change request not found.")
    return row


def resolve(row: ShiftChangeRequest, status: RequestStatus, actor_id: UUID) -> None:
    row.status = status
    row.resolved_at = row.updated_at = datetime.now(UTC)
    row.resolved_by_user_id = actor_id


def require_current(
    db: Session, row: ShiftChangeRequest, roster: WeeklyRoster, actor_id: UUID
) -> None:
    if effective_status(row, roster) == "stale":
        if row.status in PENDING:
            resolve(row, "stale", actor_id)
            db.commit()
        raise HTTPException(
            409,
            "This request is stale because the published roster changed. Reload and submit a new request.",
        )


def require_state(row: ShiftChangeRequest, status: RequestStatus) -> None:
    if row.status != status:
        raise HTTPException(409, "This request is no longer awaiting that action.")


def roster_shift(db: Session, roster: WeeklyRoster, shift_id: UUID, user_id: UUID) -> RosterShift:
    shift = db.scalar(
        select(RosterShift).where(
            RosterShift.roster_id == roster.id,
            RosterShift.id == shift_id,
            RosterShift.assigned_user_id == user_id,
        )
    )
    if shift is None:
        raise HTTPException(404, "Select one of your published shifts in this roster week.")
    return shift


def reserve_shift(db: Session, roster: WeeklyRoster, shift_id: UUID) -> None:
    reserved = db.scalar(
        select(ShiftChangeRequest.id)
        .where(
            ShiftChangeRequest.roster_id == roster.id,
            ShiftChangeRequest.roster_revision == roster.revision,
            ShiftChangeRequest.status.in_(PENDING),
            or_(
                ShiftChangeRequest.source_shift_id == shift_id,
                ShiftChangeRequest.target_shift_id == shift_id,
            ),
        )
        .limit(1)
    )
    if reserved is not None:
        raise HTTPException(409, "This shift is already part of an active request.")


def require_party(row: ShiftChangeRequest, user_id: UUID) -> None:
    if user_id not in (row.requester_id, row.target_id):
        raise HTTPException(404, "Shift change request not found.")


@router.get("/colleagues")
def colleagues(
    organisation_id: UUID, user: CurrentUser, _role: OrganisationRole, db: DB
) -> list[dict[str, str]]:
    rows = db.execute(
        select(User.id, User.email)
        .join(Membership, Membership.user_id == User.id)
        .where(Membership.organisation_id == organisation_id, User.id != user.id)
        .order_by(User.email)
    )
    return [{"id": str(user_id), "email": email} for user_id, email in rows]


@router.post("", status_code=201, dependencies=csrf)
def create_request(
    organisation_id: UUID, payload: CreateChange, user: CurrentUser, _role: OrganisationRole, db: DB
) -> ChangeView:
    roster_id = db.scalar(
        select(RosterShift.roster_id).where(
            RosterShift.id == payload.source_shift_id,
            RosterShift.organisation_id == organisation_id,
            RosterShift.assigned_user_id == user.id,
        )
    )
    if roster_id is None:
        raise HTTPException(404, "Select one of your published shifts.")
    roster = get_roster_or_404(db, organisation_id, roster_id, lock=True)
    if roster.status != "published":
        raise HTTPException(404, "Select one of your published shifts.")
    shift = roster_shift(db, roster, payload.source_shift_id, user.id)
    if (
        payload.target_id == user.id
        or db.get(Membership, (organisation_id, payload.target_id)) is None
    ):
        raise HTTPException(422, "Select another member of this organisation.")
    reserve_shift(db, roster, shift.id)
    row = ShiftChangeRequest(
        organisation_id=organisation_id,
        roster_id=roster.id,
        week_start_date=roster.week_start_date,
        requester_id=user.id,
        target_id=payload.target_id,
        source_shift_id=shift.id,
        roster_revision=roster.revision,
        status="pending_target",
        request_type=payload.request_type,
        source_snapshot=snapshot(shift),
        note=payload.note or None,
    )
    db.add(row)
    db.commit()
    return view(db, row, roster)


@router.get("")
def list_personal(
    organisation_id: UUID,
    user: CurrentUser,
    _role: OrganisationRole,
    db: DB,
    direction: Literal["incoming", "outgoing"],
) -> list[ChangeView]:
    party = (
        ShiftChangeRequest.target_id if direction == "incoming" else ShiftChangeRequest.requester_id
    )
    rows = db.execute(
        select(ShiftChangeRequest, WeeklyRoster)
        .join(WeeklyRoster, WeeklyRoster.id == ShiftChangeRequest.roster_id)
        .where(ShiftChangeRequest.organisation_id == organisation_id, party == user.id)
        .order_by(ShiftChangeRequest.created_at.desc(), ShiftChangeRequest.id)
    )
    return [view(db, row, roster) for row, roster in rows]


@router.get("/management")
def list_management(organisation_id: UUID, _role: TeamManagement, db: DB) -> list[ChangeView]:
    rows = db.execute(
        select(ShiftChangeRequest, WeeklyRoster)
        .join(WeeklyRoster, WeeklyRoster.id == ShiftChangeRequest.roster_id)
        .where(
            ShiftChangeRequest.organisation_id == organisation_id,
            ShiftChangeRequest.target_accepted_at.is_not(None),
        )
        .order_by(ShiftChangeRequest.created_at.desc(), ShiftChangeRequest.id)
    )
    return [view(db, row, roster) for row, roster in rows]


@router.get("/{request_id}")
def detail(
    organisation_id: UUID, request_id: UUID, user: CurrentUser, role: OrganisationRole, db: DB
) -> ChangeView:
    row = scoped(db, organisation_id, request_id)
    if role not in ("owner", "manager") or row.target_accepted_at is None:
        require_party(row, user.id)
    return view(db, row, get_roster_or_404(db, organisation_id, row.roster_id))


@router.post("/{request_id}/target-decision", dependencies=csrf)
def target_decision(
    organisation_id: UUID,
    request_id: UUID,
    payload: TargetDecision,
    user: CurrentUser,
    _role: OrganisationRole,
    db: DB,
) -> ChangeView:
    row = scoped(db, organisation_id, request_id)
    if row.target_id != user.id:
        raise HTTPException(404, "Shift change request not found.")
    roster = get_roster_or_404(db, organisation_id, row.roster_id, lock=True)
    row = scoped(db, organisation_id, request_id)
    require_current(db, row, roster, user.id)
    require_state(row, "pending_target")
    needs_shift = payload.decision == "accept" and row.request_type == "swap"
    if needs_shift != (payload.target_shift_id is not None):
        raise HTTPException(422, "Choose your own shift only when accepting a swap.")
    if payload.decision == "decline":
        resolve(row, "declined", user.id)
    else:
        if payload.target_shift_id is not None:
            counterpart = roster_shift(db, roster, payload.target_shift_id, user.id)
            reserve_shift(db, roster, counterpart.id)
            row.target_shift_id = counterpart.id
            row.target_snapshot = snapshot(counterpart)
        row.status = "pending_manager"
        row.target_accepted_at = row.updated_at = datetime.now(UTC)
    db.commit()
    return view(db, row, roster)


@router.post("/{request_id}/withdraw", dependencies=csrf)
def withdraw(
    organisation_id: UUID, request_id: UUID, user: CurrentUser, _role: OrganisationRole, db: DB
) -> ChangeView:
    row = scoped(db, organisation_id, request_id)
    if row.requester_id != user.id:
        raise HTTPException(404, "Shift change request not found.")
    roster = get_roster_or_404(db, organisation_id, row.roster_id, lock=True)
    row = scoped(db, organisation_id, request_id)
    require_current(db, row, roster, user.id)
    if row.status not in PENDING:
        raise HTTPException(409, "Only pending requests can be withdrawn.")
    resolve(row, "withdrawn", user.id)
    db.commit()
    return view(db, row, roster)


def proposals(row: ShiftChangeRequest) -> list[ShiftInput]:
    assignments = [
        ShiftInput.model_validate({**row.source_snapshot, "assigned_user_id": row.target_id})
    ]
    if row.target_snapshot is not None:
        assignments.append(
            ShiftInput.model_validate({**row.target_snapshot, "assigned_user_id": row.requester_id})
        )
    return assignments


def conflicts(db: Session, row: ShiftChangeRequest, assignments: list[ShiftInput]) -> list[str]:
    exchanged = [row.source_shift_id]
    if row.target_shift_id is not None:
        exchanged.append(row.target_shift_id)
    errors = []
    for proposed in assignments:
        day = proposed.shift_date
        if db.get(Membership, (row.organisation_id, proposed.assigned_user_id)) is None:
            errors.append("An assignee is no longer a member of this organisation.")
        if has_approved_time_off(db, row.organisation_id, proposed.assigned_user_id, day):
            errors.append(f"The proposed assignee has approved time off on {day.isoformat()}.")
        overlap = db.scalar(
            select(RosterShift.id)
            .where(
                RosterShift.organisation_id == row.organisation_id,
                RosterShift.assigned_user_id == proposed.assigned_user_id,
                RosterShift.shift_date == day,
                RosterShift.start_minute < as_minutes(proposed.end),
                RosterShift.end_minute > as_minutes(proposed.start),
                RosterShift.id.not_in(exchanged),
            )
            .limit(1)
        )
        if overlap is not None:
            errors.append(f"The proposed assignee has an overlapping shift on {day.isoformat()}.")
    return errors


@router.get("/{request_id}/review")
def review(
    organisation_id: UUID, request_id: UUID, user: CurrentUser, _role: TeamManagement, db: DB
) -> ChangeReview:
    row = scoped(db, organisation_id, request_id)
    if row.target_accepted_at is None:
        raise HTTPException(404, "Shift change request not found.")
    roster = get_roster_or_404(db, organisation_id, row.roster_id)
    assignments = proposals(row)
    status = effective_status(row, roster)
    errors = ["The roster revision changed. This request is stale."] if status == "stale" else []
    if status == "pending_manager":
        errors = conflicts(db, row, assignments)
    return ChangeReview(
        request=view(db, row, roster),
        proposed=assignments,
        availability=[assignment_status(db, organisation_id, item) for item in assignments],
        conflicts=errors,
        can_decide=status == "pending_manager" and user.id not in (row.requester_id, row.target_id),
    )


def exchange(
    db: Session,
    roster: WeeklyRoster,
    row: ShiftChangeRequest,
    assignments: list[ShiftInput],
    actor: UUID,
    acknowledge: bool,
) -> None:
    for user_id in sorted((row.requester_id, row.target_id)):
        if lock_scheduling_member(db, roster.organisation_id, user_id) is None:
            raise HTTPException(409, "An assignee is no longer a member of this organisation.")

    source = roster_shift(db, roster, row.source_shift_id, row.requester_id)
    shifts = [source]
    originals = [row.source_snapshot]
    if row.target_shift_id is not None:
        shifts.append(roster_shift(db, roster, row.target_shift_id, row.target_id))
        originals.append(row.target_snapshot)
    if any(snapshot(shift) != before for shift, before in zip(shifts, originals, strict=True)):
        resolve(row, "stale", actor)
        db.commit()
        raise HTTPException(409, "An assignment changed. Submit a new request.")

    hard_errors = conflicts(db, row, assignments)
    if hard_errors:
        raise HTTPException(409, " ".join(hard_errors))
    if not acknowledge and any(
        assignment_status(db, roster.organisation_id, item) != "within_hours"
        for item in assignments
    ):
        raise HTTPException(409, "Review and acknowledge availability warnings before approving.")

    now = datetime.now(UTC)
    if len(shifts) == 2:
        db.execute(text("SET CONSTRAINTS ex_roster_shifts_no_overlap DEFERRED"))
    for shift, proposed, before in zip(shifts, assignments, originals, strict=True):
        shift.assigned_user_id = proposed.assigned_user_id
        shift.updated_at = now
        record_amendment(
            db,
            roster,
            shift,
            actor_id=actor,
            action="update",
            reason=f"Approved shift {row.request_type} request {row.id}",
            before=before,
            after=snapshot(shift),
            now=now,
        )
    db.flush()
    if len(shifts) == 2:
        db.execute(text("SET CONSTRAINTS ex_roster_shifts_no_overlap IMMEDIATE"))
    row.approved_revision = roster.revision


@router.post("/{request_id}/manager-decision", dependencies=csrf)
def manager_decision(
    organisation_id: UUID,
    request_id: UUID,
    payload: ManagerDecision,
    _role: TeamManagement,
    user: CurrentUser,
    db: DB,
) -> ChangeView:
    try:
        row = scoped(db, organisation_id, request_id)
        if user.id in (row.requester_id, row.target_id):
            raise HTTPException(403, "A participant cannot decide their own shift change.")
        roster = get_roster_or_404(db, organisation_id, row.roster_id, lock=True)
        row = scoped(db, organisation_id, request_id)
        require_current(db, row, roster, user.id)
        require_state(row, "pending_manager")
        if payload.revision != roster.revision:
            raise HTTPException(409, "The roster revision changed. Reload before deciding.")
        if payload.decision == "approve":
            exchange(db, roster, row, proposals(row), user.id, payload.acknowledge_warnings)
        resolve(row, "approved" if payload.decision == "approve" else "declined", user.id)
        row.manager_response = payload.manager_response or None
        db.commit()
        return view(db, row, roster)
    except SQLAlchemyError as error:
        raise write_error(db, error) from None
