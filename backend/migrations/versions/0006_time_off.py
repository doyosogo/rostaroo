"""Add full-day membership time-off requests."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import ExcludeConstraint

revision = "0006_time_off"
down_revision = "0005_roster_publication"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.create_table(
        "time_off_requests",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("organisation_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
        sa.Column("start_date", sa.Date(), nullable=False),
        sa.Column("end_date", sa.Date(), nullable=False),
        sa.Column("status", sa.String(9), server_default="pending", nullable=False),
        sa.Column("employee_note", sa.String(200)),
        sa.Column("manager_response", sa.String(200)),
        sa.Column("resolved_at", sa.DateTime(timezone=True)),
        sa.Column("resolved_by_user_id", sa.Uuid(), sa.ForeignKey("users.id")),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.ForeignKeyConstraint(
            ["organisation_id", "user_id"],
            ["organisation_memberships.organisation_id", "organisation_memberships.user_id"],
            ondelete="CASCADE",
        ),
        sa.CheckConstraint(
            "isfinite(start_date) AND isfinite(end_date) AND start_date <= end_date",
            name="ck_time_off_dates",
        ),
        sa.CheckConstraint(
            "(status = 'pending' AND resolved_at IS NULL AND resolved_by_user_id IS NULL AND manager_response IS NULL) OR "
            "(status = 'withdrawn' AND resolved_at IS NOT NULL AND resolved_by_user_id IS NOT NULL AND resolved_by_user_id = user_id AND manager_response IS NULL) OR "
            "(status IN ('approved', 'declined') AND resolved_at IS NOT NULL AND resolved_by_user_id IS NOT NULL AND resolved_by_user_id <> user_id)",
            name="ck_time_off_resolution",
        ),
        ExcludeConstraint(
            ("organisation_id", "="),
            ("user_id", "="),
            (sa.text("daterange(start_date, end_date, '[]')"), "&&"),
            where=sa.text("status IN ('pending', 'approved')"),
            name="ex_time_off_active_overlap",
            using="gist",
        ),
    )
    op.create_index(
        "ix_time_off_org_status", "time_off_requests", ["organisation_id", "status", "start_date"]
    )
    op.create_index(
        "ix_time_off_member", "time_off_requests", ["organisation_id", "user_id", "start_date"]
    )


def downgrade() -> None:
    op.drop_table("time_off_requests")
