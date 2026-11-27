"""Track published revisions and persistent amendment snapshots."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import JSONB

revision = "0007_roster_amendments"
down_revision = "0006_time_off"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column(
        "weekly_rosters", sa.Column("revision", sa.Integer(), server_default="0", nullable=False)
    )
    op.add_column("weekly_rosters", sa.Column("last_amended_at", sa.DateTime(timezone=True)))
    op.execute("UPDATE weekly_rosters SET revision = 1 WHERE status = 'published'")
    op.create_check_constraint(
        "ck_roster_revision",
        "weekly_rosters",
        "(status = 'draft' AND revision = 0 AND last_amended_at IS NULL) OR "
        "(status = 'published' AND ((revision = 1 AND last_amended_at IS NULL) OR "
        "(revision >= 2 AND last_amended_at IS NOT NULL)))",
    )
    op.create_table(
        "roster_amendments",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("organisation_id", sa.Uuid(), nullable=False),
        sa.Column("roster_id", sa.Uuid(), nullable=False),
        sa.Column("week_start_date", sa.Date(), nullable=False),
        sa.Column("revision", sa.Integer(), nullable=False),
        sa.Column("action", sa.String(6), nullable=False),
        sa.Column("shift_id", sa.Uuid(), nullable=False),
        sa.Column("before", JSONB(none_as_null=True)),
        sa.Column("after", JSONB(none_as_null=True)),
        sa.Column("amended_by_user_id", sa.Uuid(), sa.ForeignKey("users.id"), nullable=False),
        sa.Column("reason", sa.String(200), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.ForeignKeyConstraint(
            ["roster_id", "organisation_id", "week_start_date"],
            [
                "weekly_rosters.id",
                "weekly_rosters.organisation_id",
                "weekly_rosters.week_start_date",
            ],
            ondelete="RESTRICT",
        ),
        sa.UniqueConstraint("roster_id", "revision", name="uq_roster_amendment_revision"),
        sa.CheckConstraint(
            "revision >= 2 AND length(btrim(reason)) > 0", name="ck_roster_amendment_fields"
        ),
        sa.CheckConstraint(
            "(action = 'add' AND before IS NULL AND after IS NOT NULL) OR "
            "(action = 'update' AND before IS NOT NULL AND after IS NOT NULL) OR "
            "(action = 'remove' AND before IS NOT NULL AND after IS NULL)",
            name="ck_roster_amendment_snapshots",
        ),
    )


def downgrade() -> None:
    op.execute("""
        DO $$ BEGIN
            IF EXISTS (SELECT 1 FROM roster_amendments) THEN
                RAISE EXCEPTION 'Cannot downgrade while amendment history exists';
            END IF;
        END $$
    """)
    op.drop_table("roster_amendments")
    op.drop_constraint("ck_roster_revision", "weekly_rosters", type_="check")
    op.drop_column("weekly_rosters", "last_amended_at")
    op.drop_column("weekly_rosters", "revision")
