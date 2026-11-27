"""Record the one-way publication of weekly rosters."""

import sqlalchemy as sa
from alembic import op

revision = "0005_roster_publication"
down_revision = "0004_draft_rosters"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("weekly_rosters", sa.Column("published_at", sa.DateTime(timezone=True)))
    op.add_column("weekly_rosters", sa.Column("published_by_user_id", sa.Uuid()))
    op.create_foreign_key(
        "fk_rosters_publisher", "weekly_rosters", "users", ["published_by_user_id"], ["id"]
    )
    op.drop_constraint("ck_rosters_draft", "weekly_rosters", type_="check")
    op.alter_column("weekly_rosters", "status", existing_type=sa.String(8), type_=sa.String(9))
    op.create_check_constraint(
        "ck_rosters_publication",
        "weekly_rosters",
        "(status = 'draft' AND published_at IS NULL AND published_by_user_id IS NULL) OR "
        "(status = 'published' AND published_at IS NOT NULL AND published_by_user_id IS NOT NULL)",
    )


def downgrade() -> None:
    # Restoring the draft-only constraint fails if publication data exists.
    op.create_check_constraint("ck_rosters_draft", "weekly_rosters", "status = 'draft'")
    op.drop_constraint("ck_rosters_publication", "weekly_rosters", type_="check")
    op.alter_column("weekly_rosters", "status", existing_type=sa.String(9), type_=sa.String(8))
    op.drop_constraint("fk_rosters_publisher", "weekly_rosters", type_="foreignkey")
    op.drop_column("weekly_rosters", "published_by_user_id")
    op.drop_column("weekly_rosters", "published_at")
