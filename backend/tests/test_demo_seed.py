from datetime import UTC, datetime, timedelta
from secrets import token_urlsafe

import pytest
from sqlalchemy import URL, and_, func, select
from sqlalchemy.orm import Session

from app import demo_seed
from app.core.config import Settings
from app.models import (
    AuthSession,
    Membership,
    Organisation,
    OrganisationInvitation,
    RosterAmendment,
    RosterShift,
    ShiftChangeRequest,
    TimeOffRequest,
    User,
    WeeklyAvailability,
    WeeklyRoster,
)
from app.services.auth import PASSWORDS


def settings(**overrides):
    return Settings(_env_file=None, **overrides)


def test_seed_requires_opt_in(monkeypatch):
    monkeypatch.delenv("CI", raising=False)
    monkeypatch.delenv("GITHUB_ACTIONS", raising=False)
    with pytest.raises(demo_seed.SeedRefused, match="explicitly"):
        demo_seed.validate_config(settings(rostaroo_enable_demo_seed=False))


def test_seed_requires_password(monkeypatch):
    monkeypatch.delenv("CI", raising=False)
    monkeypatch.delenv("GITHUB_ACTIONS", raising=False)
    with pytest.raises(demo_seed.SeedRefused, match="password"):
        demo_seed.validate_config(
            settings(rostaroo_enable_demo_seed=True, rostaroo_demo_password="")
        )


def test_seed_refuses_secure_profile_and_ci(monkeypatch):
    with pytest.raises(demo_seed.SeedRefused, match="local development"):
        demo_seed.validate_config(settings(session_cookie_secure=True))
    monkeypatch.setenv("CI", "true")
    with pytest.raises(demo_seed.SeedRefused, match="local development"):
        demo_seed.validate_config(settings(rostaroo_enable_demo_seed=True))


@pytest.mark.parametrize(
    "changes",
    [
        {"host": "db.example.com"},
        {"database": "rostaroo_m02_test"},
        {"database": "rostaroo_production"},
        {"username": "postgres"},
        {"query": {"hostaddr": "198.51.100.1"}},
    ],
)
def test_seed_refuses_unapproved_url(changes):
    url = URL.create(
        "postgresql+psycopg", username="rostaroo_local", host="127.0.0.1", database="rostaroo"
    )
    assert demo_seed.local_demo_url(url).query["hostaddr"] == "127.0.0.1"
    with pytest.raises(demo_seed.SeedRefused, match="local rostaroo database"):
        demo_seed.local_demo_url(url.set(**changes))


def test_seed_checks_actual_database(test_connection):
    with Session(test_connection) as db, pytest.raises(demo_seed.SeedRefused, match="identity"):
        demo_seed.verify_database(db, "rostaroo", "rostaroo_local")


def test_seed_creates_coherent_demo_and_preserves_existing_data(test_connection, capsys, caplog):
    password = token_urlsafe(24)
    now = datetime(2030, 1, 8, tzinfo=UTC)
    with Session(test_connection) as db:
        other = Organisation(name="Unrelated synthetic café", suburb="Adelaide", state="SA")
        owner = User(
            email="unrelated.seed@example.com", password_hash=PASSWORDS.hash(token_urlsafe(24))
        )
        db.add_all([other, owner])
        db.flush()
        db.add(Membership(organisation_id=other.id, user_id=owner.id, role="owner"))
        db.flush()
        existing_roster = WeeklyRoster(
            organisation_id=other.id,
            week_start_date=now.date() - timedelta(days=1),
            created_by_user_id=owner.id,
        )
        existing_invitation = OrganisationInvitation(
            organisation_id=other.id,
            invited_email="unrelated.invited@example.com",
            invited_role="employee",
            token_digest="0" * 64,
            created_at=now,
            created_by_user_id=owner.id,
            expires_at=now + timedelta(days=7),
        )
        db.add_all([existing_roster, existing_invitation])
        db.flush()

        assert demo_seed.populate_demo(db, password, now.date(), now)
        db.flush()
        users = list(db.scalars(select(User).where(User.id.in_(demo_seed.DEMO_USERS.values()))))
        assert {user.email for user in users} == set(demo_seed.DEMO_EMAILS.values())
        assert all(user.password_hash.startswith("$argon2id$") for user in users)
        assert all(PASSWORDS.verify(user.password_hash, password) for user in users)

        org = demo_seed.DEMO_ORG_ID
        assert db.get(Organisation, org).state == "SA"
        roles = dict(
            db.execute(
                select(Membership.user_id, Membership.role).where(Membership.organisation_id == org)
            ).all()
        )
        assert roles == {demo_seed.DEMO_USERS[name]: role for name, role in demo_seed.DEMO_ACCOUNTS}
        assert (
            db.scalar(
                select(func.count())
                .select_from(WeeklyAvailability)
                .where(WeeklyAvailability.organisation_id == org)
            )
            == 2
        )
        rosters = list(db.scalars(select(WeeklyRoster).where(WeeklyRoster.organisation_id == org)))
        assert {roster.status for roster in rosters} == {"draft", "published"}
        assert len({roster.week_start_date for roster in rosters}) == 2
        assert (
            db.scalar(
                select(func.count())
                .select_from(RosterShift)
                .where(RosterShift.organisation_id == org)
            )
            == 5
        )
        assert (
            db.scalar(
                select(func.count())
                .select_from(RosterAmendment)
                .where(RosterAmendment.organisation_id == org)
            )
            == 1
        )
        assert (
            db.scalar(
                select(ShiftChangeRequest).where(ShiftChangeRequest.organisation_id == org)
            ).status
            == "pending_manager"
        )
        assert (
            db.scalar(
                select(func.count())
                .select_from(TimeOffRequest)
                .where(TimeOffRequest.organisation_id == org)
            )
            == 2
        )
        assert (
            db.scalar(
                select(RosterShift.id)
                .join(
                    TimeOffRequest,
                    and_(
                        TimeOffRequest.organisation_id == RosterShift.organisation_id,
                        TimeOffRequest.user_id == RosterShift.assigned_user_id,
                        RosterShift.shift_date.between(
                            TimeOffRequest.start_date, TimeOffRequest.end_date
                        ),
                    ),
                )
                .where(RosterShift.organisation_id == org)
            )
            is None
        )
        assert db.scalar(select(AuthSession.id).where(AuthSession.user_id.in_(roles))) is None
        assert (
            db.scalar(
                select(OrganisationInvitation.id).where(
                    OrganisationInvitation.organisation_id == org
                )
            )
            is None
        )

        existing_roster_id = existing_roster.id
        existing_invitation_id = existing_invitation.id
        original_hashes = {user.id: user.password_hash for user in users}
        published = next(roster for roster in rosters if roster.status == "published")
        db.scalar(
            select(RosterShift).where(RosterShift.roster_id == published.id).limit(1)
        ).note = "Edited locally"
        db.flush()
        assert not demo_seed.populate_demo(
            db, token_urlsafe(24), now.date() + timedelta(days=7), now
        )
        db.expire_all()
        assert {user.id: user.password_hash for user in users} == original_hashes
        assert db.scalar(select(RosterShift.id).where(RosterShift.note == "Edited locally"))
        assert (
            db.scalar(
                select(func.count())
                .select_from(WeeklyRoster)
                .where(WeeklyRoster.organisation_id == org)
            )
            == 2
        )
        assert db.get(WeeklyRoster, existing_roster_id).organisation_id == other.id
        assert db.get(OrganisationInvitation, existing_invitation_id).organisation_id == other.id

        output = capsys.readouterr()
        assert password not in output.out + output.err + caplog.text
        assert all(
            value not in output.out + output.err + caplog.text for value in original_hashes.values()
        )


def test_seed_refuses_existing_account_collision(test_connection):
    with Session(test_connection) as db:
        email = demo_seed.DEMO_EMAILS["owner"]
        db.add(User(email=email, password_hash=PASSWORDS.hash(token_urlsafe(24))))
        db.flush()
        now = datetime.now(UTC)
        with pytest.raises(demo_seed.SeedRefused, match="already exist"):
            demo_seed.populate_demo(db, token_urlsafe(24), now.date(), now)
        assert db.get(Organisation, demo_seed.DEMO_ORG_ID) is None
