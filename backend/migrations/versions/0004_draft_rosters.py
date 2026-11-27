"""Add weekly draft rosters and assigned shifts."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import ExcludeConstraint

revision = "0004_draft_rosters"
down_revision = "0003_availability"
branch_labels = None
depends_on = None


def timestamps() -> tuple[sa.Column, sa.Column]:
    return (
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
    )


def upgrade() -> None:
    op.create_table(
        "weekly_rosters",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column(
            "organisation_id",
            sa.Uuid(),
            sa.ForeignKey("organisations.id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("week_start_date", sa.Date(), nullable=False),
        sa.Column("status", sa.String(8), server_default="draft", nullable=False),
        sa.Column("created_by_user_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        *timestamps(),
        sa.UniqueConstraint(
            "organisation_id", "week_start_date", name="uq_rosters_organisation_week"
        ),
        sa.UniqueConstraint(
            "id", "organisation_id", "week_start_date", name="uq_rosters_shift_reference"
        ),
        sa.CheckConstraint(
            "isfinite(week_start_date) AND EXTRACT(ISODOW FROM week_start_date) = 1",
            name="ck_rosters_monday",
        ),
        sa.CheckConstraint("status = 'draft'", name="ck_rosters_draft"),
    )
    op.create_table(
        "roster_shifts",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("roster_id", sa.Uuid(), nullable=False),
        sa.Column("organisation_id", sa.Uuid(), nullable=False),
        sa.Column("week_start_date", sa.Date(), nullable=False),
        sa.Column("assigned_user_id", sa.Uuid(), nullable=False),
        sa.Column("shift_date", sa.Date(), nullable=False),
        sa.Column("start_minute", sa.SmallInteger(), nullable=False),
        sa.Column("end_minute", sa.SmallInteger(), nullable=False),
        sa.Column("note", sa.String(200)),
        *timestamps(),
        sa.ForeignKeyConstraint(
            ["roster_id", "organisation_id", "week_start_date"],
            [
                "weekly_rosters.id",
                "weekly_rosters.organisation_id",
                "weekly_rosters.week_start_date",
            ],
            name="fk_roster_shifts_roster_week",
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["organisation_id", "assigned_user_id"],
            ["organisation_memberships.organisation_id", "organisation_memberships.user_id"],
            name="fk_roster_shifts_membership",
        ),
        sa.CheckConstraint(
            "isfinite(shift_date) AND shift_date - week_start_date BETWEEN 0 AND 6",
            name="ck_roster_shifts_week",
        ),
        sa.CheckConstraint(
            "start_minute >= 0 AND end_minute <= 1440 AND start_minute < end_minute",
            name="ck_roster_shifts_minutes",
        ),
        ExcludeConstraint(
            ("organisation_id", "="),
            ("assigned_user_id", "="),
            ("shift_date", "="),
            (sa.text("int4range(start_minute, end_minute, '[)')"), "&&"),
            name="ex_roster_shifts_no_overlap",
            using="gist",
        ),
    )
    op.create_index(
        "ix_roster_shifts_roster_day", "roster_shifts", ["roster_id", "shift_date", "start_minute"]
    )
    op.create_index(
        "ix_roster_shifts_membership", "roster_shifts", ["organisation_id", "assigned_user_id"]
    )


def downgrade() -> None:
    op.drop_table("roster_shifts")
    op.drop_table("weekly_rosters")
