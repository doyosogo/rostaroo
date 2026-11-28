from datetime import date, datetime
from uuid import UUID, uuid4

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    Index,
    SmallInteger,
    String,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import ExcludeConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.models.accounts import Timestamps


class WeeklyRoster(Timestamps, Base):
    __tablename__ = "weekly_rosters"
    __table_args__ = (
        UniqueConstraint("organisation_id", "week_start_date", name="uq_rosters_organisation_week"),
        UniqueConstraint(
            "id", "organisation_id", "week_start_date", name="uq_rosters_shift_reference"
        ),
        CheckConstraint(
            "(status = 'draft' AND revision = 0 AND last_amended_at IS NULL) OR "
            "(status = 'published' AND ((revision = 1 AND last_amended_at IS NULL) OR "
            "(revision >= 2 AND last_amended_at IS NOT NULL)))",
            name="ck_roster_revision",
        ),
        CheckConstraint(
            "isfinite(week_start_date) AND EXTRACT(ISODOW FROM week_start_date) = 1",
            name="ck_rosters_monday",
        ),
        CheckConstraint(
            "(status = 'draft' AND published_at IS NULL AND published_by_user_id IS NULL) OR "
            "(status = 'published' AND published_at IS NOT NULL AND published_by_user_id IS NOT NULL)",
            name="ck_rosters_publication",
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    organisation_id: Mapped[UUID] = mapped_column(
        ForeignKey("organisations.id", ondelete="CASCADE")
    )
    week_start_date: Mapped[date]
    status: Mapped[str] = mapped_column(String(9), server_default="draft")
    created_by_user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    revision: Mapped[int] = mapped_column(server_default="0")
    last_amended_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    published_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    published_by_user_id: Mapped[UUID | None] = mapped_column(
        ForeignKey("users.id", name="fk_rosters_publisher")
    )


class RosterShift(Timestamps, Base):
    __tablename__ = "roster_shifts"
    __table_args__ = (
        ForeignKeyConstraint(
            ["roster_id", "organisation_id", "week_start_date"],
            [
                "weekly_rosters.id",
                "weekly_rosters.organisation_id",
                "weekly_rosters.week_start_date",
            ],
            name="fk_roster_shifts_roster_week",
            ondelete="CASCADE",
        ),
        ForeignKeyConstraint(
            ["organisation_id", "assigned_user_id"],
            ["organisation_memberships.organisation_id", "organisation_memberships.user_id"],
            name="fk_roster_shifts_membership",
        ),
        CheckConstraint(
            "isfinite(shift_date) AND shift_date - week_start_date BETWEEN 0 AND 6",
            name="ck_roster_shifts_week",
        ),
        CheckConstraint(
            "start_minute >= 0 AND end_minute <= 1440 AND start_minute < end_minute",
            name="ck_roster_shifts_minutes",
        ),
        ExcludeConstraint(
            ("organisation_id", "="),
            ("assigned_user_id", "="),
            ("shift_date", "="),
            (text("int4range(start_minute, end_minute, '[)')"), "&&"),
            name="ex_roster_shifts_no_overlap",
            deferrable=True,
            initially="IMMEDIATE",
            using="gist",
        ),
        Index("ix_roster_shifts_roster_day", "roster_id", "shift_date", "start_minute"),
        Index("ix_roster_shifts_membership", "organisation_id", "assigned_user_id"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    roster_id: Mapped[UUID]
    organisation_id: Mapped[UUID]
    week_start_date: Mapped[date]
    assigned_user_id: Mapped[UUID]
    shift_date: Mapped[date]
    start_minute: Mapped[int] = mapped_column(SmallInteger)
    end_minute: Mapped[int] = mapped_column(SmallInteger)
    note: Mapped[str | None] = mapped_column(String(200))
