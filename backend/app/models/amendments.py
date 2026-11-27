from datetime import date, datetime
from uuid import UUID, uuid4

from sqlalchemy import (
    CheckConstraint,
    DateTime,
    ForeignKey,
    ForeignKeyConstraint,
    String,
    UniqueConstraint,
    func,
)
from sqlalchemy.dialects.postgresql import JSONB
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base


class RosterAmendment(Base):
    __tablename__ = "roster_amendments"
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
        UniqueConstraint("roster_id", "revision", name="uq_roster_amendment_revision"),
        CheckConstraint(
            "revision >= 2 AND length(btrim(reason)) > 0", name="ck_roster_amendment_fields"
        ),
        CheckConstraint(
            "(action = 'add' AND before IS NULL AND after IS NOT NULL) OR "
            "(action = 'update' AND before IS NOT NULL AND after IS NOT NULL) OR "
            "(action = 'remove' AND before IS NOT NULL AND after IS NULL)",
            name="ck_roster_amendment_snapshots",
        ),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    organisation_id: Mapped[UUID]
    roster_id: Mapped[UUID]
    week_start_date: Mapped[date]
    revision: Mapped[int]
    action: Mapped[str] = mapped_column(String(6))
    shift_id: Mapped[UUID]
    before: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    after: Mapped[dict | None] = mapped_column(JSONB(none_as_null=True))
    amended_by_user_id: Mapped[UUID] = mapped_column(ForeignKey("users.id"))
    reason: Mapped[str] = mapped_column(String(200))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), server_default=func.now())
