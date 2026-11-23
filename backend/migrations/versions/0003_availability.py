"""Store recurring weekly availability per organisation membership."""

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects.postgresql import ExcludeConstraint

revision = "0003_availability"
down_revision = "0002_invitations"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.execute("CREATE EXTENSION IF NOT EXISTS btree_gist")
    op.create_table(
        "weekly_availability",
        sa.Column("id", sa.Uuid(), primary_key=True),
        sa.Column("organisation_id", sa.Uuid(), nullable=False),
        sa.Column("user_id", sa.Uuid(), nullable=False),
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
        sa.UniqueConstraint("organisation_id", "user_id", name="uq_weekly_availability_membership"),
    )
    op.create_table(
        "availability_intervals",
        sa.Column(
            "template_id",
            sa.Uuid(),
            sa.ForeignKey("weekly_availability.id", ondelete="CASCADE"),
            primary_key=True,
        ),
        sa.Column("weekday", sa.SmallInteger(), primary_key=True),
        sa.Column("start_minute", sa.SmallInteger(), primary_key=True),
        sa.Column("end_minute", sa.SmallInteger(), nullable=False),
        sa.CheckConstraint("weekday BETWEEN 1 AND 7", name="ck_availability_weekday"),
        sa.CheckConstraint(
            "start_minute >= 0 AND end_minute <= 1440 AND start_minute < end_minute",
            name="ck_availability_minute_bounds",
        ),
        ExcludeConstraint(
            ("template_id", "="),
            ("weekday", "="),
            (sa.text("int4range(start_minute, end_minute, '[)')"), "&&"),
            name="ex_availability_no_overlap",
            using="gist",
        ),
    )


def downgrade() -> None:
    op.drop_table("availability_intervals")
    op.drop_table("weekly_availability")
    # The extension may already serve other tables in this database.
