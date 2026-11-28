"""Persist shift change requests and allow atomic assignment exchanges."""

from alembic import op

revision = "0008_shift_change_requests"
down_revision = "0007_roster_amendments"
branch_labels = None
depends_on = None

OVERLAP = """
ALTER TABLE roster_shifts ADD CONSTRAINT ex_roster_shifts_no_overlap
EXCLUDE USING gist (
    organisation_id WITH =, assigned_user_id WITH =, shift_date WITH =,
    int4range(start_minute, end_minute, '[)') WITH &&
)
"""


def upgrade() -> None:
    op.execute("ALTER TABLE roster_shifts DROP CONSTRAINT ex_roster_shifts_no_overlap")
    op.execute(OVERLAP + " DEFERRABLE INITIALLY IMMEDIATE")
    op.execute("""
CREATE TABLE shift_change_requests (
    id UUID NOT NULL,
    organisation_id UUID NOT NULL,
    roster_id UUID NOT NULL,
    week_start_date DATE NOT NULL,
    requester_id UUID NOT NULL,
    target_id UUID NOT NULL,
    source_shift_id UUID NOT NULL,
    target_shift_id UUID,
    roster_revision INTEGER NOT NULL,
    approved_revision INTEGER,
    request_type VARCHAR(5) NOT NULL,
    status VARCHAR(15) DEFAULT 'pending_target' NOT NULL,
    source_snapshot JSONB NOT NULL,
    target_snapshot JSONB,
    note VARCHAR(200),
    manager_response VARCHAR(200),
    target_accepted_at TIMESTAMP WITH TIME ZONE,
    resolved_at TIMESTAMP WITH TIME ZONE,
    resolved_by_user_id UUID,
    created_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    updated_at TIMESTAMP WITH TIME ZONE DEFAULT now() NOT NULL,
    PRIMARY KEY (id),
    FOREIGN KEY(roster_id, organisation_id, week_start_date) REFERENCES weekly_rosters (id, organisation_id, week_start_date) ON DELETE RESTRICT,
    FOREIGN KEY(organisation_id, requester_id) REFERENCES organisation_memberships (organisation_id, user_id),
    FOREIGN KEY(organisation_id, target_id) REFERENCES organisation_memberships (organisation_id, user_id),
    CONSTRAINT ck_shift_change_parties CHECK (request_type IN ('cover', 'swap') AND requester_id <> target_id AND roster_revision >= 1),
    CONSTRAINT ck_shift_change_counterpart CHECK ((target_shift_id IS NULL AND target_snapshot IS NULL) OR (request_type = 'swap' AND target_shift_id IS NOT NULL AND target_shift_id <> source_shift_id AND target_snapshot IS NOT NULL)),
    CONSTRAINT ck_shift_change_resolution CHECK ((status IN ('pending_target', 'pending_manager') AND resolved_at IS NULL AND resolved_by_user_id IS NULL) OR (status IN ('approved', 'declined', 'withdrawn', 'stale') AND resolved_at IS NOT NULL AND resolved_by_user_id IS NOT NULL)),
    CONSTRAINT ck_shift_change_consent CHECK ((status NOT IN ('pending_manager', 'approved') OR (target_accepted_at IS NOT NULL AND (request_type = 'cover' OR target_shift_id IS NOT NULL))) AND (status <> 'pending_target' OR (target_accepted_at IS NULL AND target_shift_id IS NULL)) AND ((status = 'approved' AND approved_revision IS NOT NULL AND approved_revision > roster_revision) OR (status <> 'approved' AND approved_revision IS NULL))),
    FOREIGN KEY(resolved_by_user_id) REFERENCES users (id)
)
    """)
    op.execute("""
CREATE INDEX ix_shift_change_incoming ON shift_change_requests (organisation_id, target_id)
    """)
    op.execute("""
CREATE INDEX ix_shift_change_outgoing ON shift_change_requests (organisation_id, requester_id)
    """)
    op.execute("""
CREATE INDEX ix_shift_change_review ON shift_change_requests (organisation_id, status)
    """)
    op.execute("""
CREATE UNIQUE INDEX uq_shift_change_active_source ON shift_change_requests (roster_id, roster_revision, source_shift_id) WHERE status IN ('pending_target', 'pending_manager')
    """)
    op.execute("""
CREATE UNIQUE INDEX uq_shift_change_active_target ON shift_change_requests (roster_id, roster_revision, target_shift_id) WHERE status IN ('pending_target', 'pending_manager') AND target_shift_id IS NOT NULL
    """)


def downgrade() -> None:
    op.drop_table("shift_change_requests")
    op.execute("ALTER TABLE roster_shifts DROP CONSTRAINT ex_roster_shifts_no_overlap")
    op.execute(OVERLAP)
