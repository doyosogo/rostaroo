from uuid import UUID, uuid4

from sqlalchemy import (
    CheckConstraint,
    ForeignKey,
    ForeignKeyConstraint,
    SmallInteger,
    UniqueConstraint,
    text,
)
from sqlalchemy.dialects.postgresql import ExcludeConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.db.base import Base
from app.models.accounts import Timestamps


class WeeklyAvailability(Timestamps, Base):
    __tablename__ = "weekly_availability"
    __table_args__ = (
        ForeignKeyConstraint(
            ["organisation_id", "user_id"],
            ["organisation_memberships.organisation_id", "organisation_memberships.user_id"],
            ondelete="CASCADE",
        ),
        UniqueConstraint("organisation_id", "user_id", name="uq_weekly_availability_membership"),
    )

    id: Mapped[UUID] = mapped_column(primary_key=True, default=uuid4)
    organisation_id: Mapped[UUID]
    user_id: Mapped[UUID]


class AvailabilityInterval(Base):
    __tablename__ = "availability_intervals"
    __table_args__ = (
        CheckConstraint("weekday BETWEEN 1 AND 7", name="ck_availability_weekday"),
        CheckConstraint(
            "start_minute >= 0 AND end_minute <= 1440 AND start_minute < end_minute",
            name="ck_availability_minute_bounds",
        ),
        ExcludeConstraint(
            ("template_id", "="),
            ("weekday", "="),
            (text("int4range(start_minute, end_minute, '[)')"), "&&"),
            name="ex_availability_no_overlap",
            using="gist",
        ),
    )

    template_id: Mapped[UUID] = mapped_column(
        ForeignKey("weekly_availability.id", ondelete="CASCADE"), primary_key=True
    )
    weekday: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    start_minute: Mapped[int] = mapped_column(SmallInteger, primary_key=True)
    end_minute: Mapped[int] = mapped_column(SmallInteger)
