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
from sqlalchemy.dialects.postgresql import ExcludeConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.models.accounts import Timestamps


class TimeOffRequest(Timestamps, Base):
    __tablename__ = "time_off_requests"
    __table_args__ = (
        ForeignKeyConstraint(
            ["organisation_id", "user_id"],
            ["organisation_memberships.organisation_id", "organisation_memberships.user_id"],
            ondelete="CASCADE",
        ),
        CheckConstraint(
            "isfinite(start_date) AND isfinite(end_date) AND start_date <= end_date",
            name="ck_time_off_dates",
        ),
        CheckConstraint(
            "(status = 'pending' AND resolved_at IS NULL AND resolved_by_user_id IS NULL AND manager_response IS NULL) OR "
            "(status = 'withdrawn' AND resolved_at IS NOT NULL AND resolved_by_user_id IS NOT NULL AND resolved_by_user_id = user_id AND manager_response IS NULL) OR "
            "(status IN ('approved', 'declined') AND resolved_at IS NOT NULL AND resolved_by_user_id IS NOT NULL AND resolved_by_user_id <> user_id)",
            name="ck_time_off_resolution",
        ),
        ExcludeConstraint(
            ("organisation_id", "="),
            ("user_id", "="),
            (text("daterange(start_date, end_date, '[]')"), "&&"),
            where=text("status IN ('pending', 'approved')"),
            name="ex_time_off_active_overlap",
            using="gist",
        ),
        Index("ix_time_off_org_status", "organisation_id", "status", "start_date"),
        Index("ix_time_off_member", "organisation_id", "user_id", "start_date"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    organisation_id: Mapped[UUID]
    user_id: Mapped[UUID]
    start_date: Mapped[date]
    end_date: Mapped[date]
    status: Mapped[str] = mapped_column(String(9), server_default="pending")
    employee_note: Mapped[str | None] = mapped_column(String(200))
    manager_response: Mapped[str | None] = mapped_column(String(200))
    resolved_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True))
    resolved_by_user_id: Mapped[UUID | None] = mapped_column(ForeignKey("users.id"))
