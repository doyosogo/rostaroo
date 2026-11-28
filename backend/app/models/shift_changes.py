from datetime import date, datetime
from uuid import UUID, uuid4

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    String,
    text,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.models.accounts import Timestamps

ACTIVE = "status IN ('pending_target', 'pending_manager')"


class ShiftChangeRequest(Timestamps, Base):
    __tablename__ = "shift_change_requests"
    __table_args__ = (
        ForeignKeyConstraint(
            ["roster_id", "organisation_id", "week_start_date"],
            [
                "weekly_rosters.id",
                "weekly_rosters.organisation_id",
                "weekly_rosters.week_start_date",
            ],
            ondelete="RESTRICT",
        ),
        ForeignKeyConstraint(
            ["organisation_id", "requester_id"],
            ["organisation_memberships.organisation_id", "organisation_memberships.user_id"],
        ),
        ForeignKeyConstraint(
            ["organisation_id", "target_id"],
            ["organisation_memberships.organisation_id", "organisation_memberships.user_id"],
        ),
        CheckConstraint(
            "request_type IN ('cover', 'swap') AND requester_id <> target_id AND roster_revision >= 1",
            name="ck_shift_change_parties",
        ),
        CheckConstraint(
            "(target_shift_id IS NULL AND target_snapshot IS NULL) OR "
            "(request_type = 'swap' AND target_shift_id IS NOT NULL AND target_shift_id <> source_shift_id AND target_snapshot IS NOT NULL)",
            name="ck_shift_change_counterpart",
        ),
        CheckConstraint(
            "(status IN ('pending_target', 'pending_manager') AND resolved_at IS NULL AND resolved_by_user_id IS NULL) OR "
            "(status IN ('approved', 'declined', 'withdrawn', 'stale') AND resolved_at IS NOT NULL AND resolved_by_user_id IS NOT NULL)",
            name="ck_shift_change_resolution",
        ),
        CheckConstraint(
            "(status NOT IN ('pending_manager', 'approved') OR "
            "(target_accepted_at IS NOT NULL AND (request_type = 'cover' OR target_shift_id IS NOT NULL))) AND "
            "(status <> 'pending_target' OR (target_accepted_at IS NULL AND target_shift_id IS NULL)) AND "
            "((status = 'approved' AND approved_revision IS NOT NULL AND approved_revision > roster_revision) OR "
            "(status <> 'approved' AND approved_revision IS NULL))",
            name="ck_shift_change_consent",
        ),
        Index(
            "uq_shift_change_active_source",
            "roster_id",
            "roster_revision",
            "source_shift_id",
            unique=True,
            postgresql_where=text(ACTIVE),
        ),
        Index(
            "uq_shift_change_active_target",
            "roster_id",
            "roster_revision",
            "target_shift_id",
            unique=True,
            postgresql_where=text(ACTIVE + " AND target_shift_id IS NOT NULL"),
        ),
        Index("ix_shift_change_outgoing", "organisation_id", "requester_id"),
        Index("ix_shift_change_incoming", "organisation_id", "target_id"),
        Index("ix_shift_change_review", "organisation_id", "status"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    organisation_id: Mapped[UUID]
    roster_id: Mapped[UUID]
    week_start_date: Mapped[date]
    requester_id: Mapped[UUID]
    target_id: Mapped[UUID]
    source_shift_id: Mapped[UUID]
    target_shift_id: Mapped[UUID | None]
    roster_revision: Mapped[int]
    approved_revision: Mapped[int | None]
    request_type: Mapped[str] = mapped_column(String(5))
    status: Mapped[str] = mapped_column(String(15), server_default="pending_target")
    source_snapshot: Mapped[dict] = mapped_column(JSONB(none_as_null=True))
    target_snapshot: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    note: Mapped[str | None] = mapped_column(String(200))
    manager_response: Mapped[str | None] = mapped_column(String(200))
    target_accepted_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    resolved_by_user_id: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
