"""Explicit local demo setup. Run from backend with python -m app.demo_seed."""

import os
from datetime import UTC, date, datetime, timedelta
from uuid import UUID, uuid5
from zoneinfo import ZoneInfo

from sqlalchemy import URL, create_engine, or_, select, text
from sqlalchemy.exc import SQLAlchemyError
from sqlalchemy.orm import Session

from app.api.amendments import record_amendment, snapshot
from app.core.config import Settings
from app.db.config import get_database_url
from app.models import (
    AvailabilityInterval,
    Membership,
    Organisation,
    RosterShift,
    ShiftChangeRequest,
    TimeOffRequest,
    User,
    WeeklyAvailability,
    WeeklyRoster,
)
from app.services.auth import PASSWORDS

DEMO_ORG_ID = UUID("79cef04f-f70b-46ce-ab89-ac037f5def3b")
DEMO_NAME = "Banksia Café Demo"
DEMO_ACCOUNTS = (
    ("owner", "owner"),
    ("manager", "manager"),
    ("employee-a", "employee"),
    ("employee-b", "employee"),
)
DEMO_EMAILS = {name: f"banksia.{name}@example.com" for name, _ in DEMO_ACCOUNTS}
DEMO_USERS = {name: uuid5(DEMO_ORG_ID, name) for name, _ in DEMO_ACCOUNTS}


class SeedRefused(Exception):
    pass


def validate_config(settings: Settings) -> str:
    if os.getenv("CI") or os.getenv("GITHUB_ACTIONS") or settings.session_cookie_secure:
        raise SeedRefused("Run the demo seed only in local development, outside CI.")
    if not settings.rostaroo_enable_demo_seed:
        raise SeedRefused("Set ROSTAROO_ENABLE_DEMO_SEED=true explicitly to enable the local seed.")
    secret = settings.rostaroo_demo_password
    password = secret.get_secret_value() if secret else ""
    if not 15 <= len(password) <= 128 or not password.strip():
        raise SeedRefused("Set a local demo password between 15 and 128 characters.")
    return password


def local_demo_url(url: URL) -> URL:
    if (
        url.drivername != "postgresql+psycopg"
        or url.host != "127.0.0.1"
        or url.database != "rostaroo"
        or url.username != "rostaroo_local"
        or url.query
    ):
        raise SeedRefused(
            "The demo seed requires the local rostaroo database and role rostaroo_local."
        )
    # Pin the network address even if libpq environment variables are present.
    return url.set(query={"hostaddr": "127.0.0.1", "sslmode": "disable"})


def verify_database(db: Session, expected_name: str, expected_role: str) -> None:
    identity = db.execute(
        text("SELECT current_database(), current_user, pg_is_in_recovery()")
    ).one()
    if tuple(identity) != (expected_name, expected_role, False):
        raise SeedRefused("The connected database identity does not match the local demo target.")
    # Avoid concurrent runs creating partial or duplicate data.
    db.execute(text("SELECT pg_advisory_xact_lock(820247251)"))


def populate_demo(db: Session, password: str, today: date, now: datetime) -> bool:
    existing = list(
        db.scalars(
            select(User).where(
                or_(User.id.in_(DEMO_USERS.values()), User.email.in_(DEMO_EMAILS.values()))
            )
        )
    )
    organisation = db.get(Organisation, DEMO_ORG_ID)
    if organisation:
        members = {
            member.user_id: member.role
            for member in db.scalars(
                select(Membership).where(Membership.organisation_id == DEMO_ORG_ID)
            )
        }
        expected_roles = {DEMO_USERS[name]: role for name, role in DEMO_ACCOUNTS}
        expected_accounts = {DEMO_USERS[name]: email for name, email in DEMO_EMAILS.items()}
        if (
            organisation.name != DEMO_NAME
            or {user.id: user.email for user in existing} != expected_accounts
            or any(members.get(user_id) != role for user_id, role in expected_roles.items())
        ):
            raise SeedRefused("Demo accounts were changed. Review them before seeding again.")
        return False

    if existing or db.scalar(
        select(Organisation.id).where(Organisation.name == DEMO_NAME).limit(1)
    ):
        raise SeedRefused(
            "Demo names or emails already exist. Review those records before seeding."
        )

    db.add(Organisation(id=DEMO_ORG_ID, name=DEMO_NAME, suburb="Adelaide", state="SA"))
    db.add_all(
        User(id=DEMO_USERS[name], email=email, password_hash=PASSWORDS.hash(password))
        for name, email in DEMO_EMAILS.items()
    )
    db.flush()
    db.add_all(
        Membership(organisation_id=DEMO_ORG_ID, user_id=DEMO_USERS[name], role=role)
        for name, role in DEMO_ACCOUNTS
    )
    db.flush()
    for name, days in (("employee-a", (2, 4, 6)), ("employee-b", (3, 5, 6, 7))):
        template = WeeklyAvailability(organisation_id=DEMO_ORG_ID, user_id=DEMO_USERS[name])
        db.add(template)
        db.flush()
        db.add_all(
            AvailabilityInterval(
                template_id=template.id, weekday=day, start_minute=480, end_minute=960
            )
            for day in days
        )
    seed_schedule(db, today - timedelta(days=today.weekday()), now)
    return True


def seed_schedule(db: Session, monday: date, now: datetime) -> None:
    owner = DEMO_USERS["owner"]
    employee_a = DEMO_USERS["employee-a"]
    employee_b = DEMO_USERS["employee-b"]
    published = WeeklyRoster(
        organisation_id=DEMO_ORG_ID,
        week_start_date=monday,
        created_by_user_id=owner,
        status="published",
        revision=1,
        published_at=now,
        published_by_user_id=owner,
    )
    draft = WeeklyRoster(
        organisation_id=DEMO_ORG_ID,
        week_start_date=monday + timedelta(days=7),
        created_by_user_id=owner,
    )
    db.add_all([published, draft])
    db.flush()

    def assignment(
        roster: WeeklyRoster, user_id: UUID, weekday: int, start: int, end: int, note: str
    ) -> RosterShift:
        return RosterShift(
            roster_id=roster.id,
            organisation_id=DEMO_ORG_ID,
            week_start_date=roster.week_start_date,
            assigned_user_id=user_id,
            shift_date=roster.week_start_date + timedelta(days=weekday - 1),
            start_minute=start,
            end_minute=end,
            note=note,
        )

    source = assignment(published, employee_a, 4, 540, 780, "Counter service")
    amended = assignment(published, employee_a, 6, 480, 720, "Weekend setup")
    db.add_all(
        [
            source,
            amended,
            assignment(published, employee_b, 7, 600, 900, "Floor service"),
            assignment(draft, employee_a, 2, 480, 780, "Opening and breakfast"),
            assignment(draft, employee_b, 5, 600, 900, "Lunch service"),
        ]
    )
    db.flush()
    before = snapshot(amended)
    amended.note = "Weekend setup and stock check"
    record_amendment(
        db,
        published,
        amended,
        actor_id=owner,
        action="update",
        reason="Include stock check in the weekend setup",
        before=before,
        after=snapshot(amended),
        now=now,
    )
    db.add(
        ShiftChangeRequest(
            organisation_id=DEMO_ORG_ID,
            roster_id=published.id,
            week_start_date=monday,
            requester_id=employee_a,
            target_id=employee_b,
            source_shift_id=source.id,
            roster_revision=published.revision,
            source_snapshot=snapshot(source),
            request_type="cover",
            status="pending_manager",
            target_accepted_at=now,
            note="Could you cover counter service this week?",
        )
    )
    db.add_all(
        [
            TimeOffRequest(
                organisation_id=DEMO_ORG_ID,
                user_id=employee_a,
                start_date=monday + timedelta(days=7),
                end_date=monday + timedelta(days=7),
                employee_note="Unavailable on Monday",
            ),
            TimeOffRequest(
                organisation_id=DEMO_ORG_ID,
                user_id=employee_b,
                start_date=monday + timedelta(days=9),
                end_date=monday + timedelta(days=9),
                status="approved",
                resolved_at=now,
                resolved_by_user_id=owner,
            ),
        ]
    )


def seed_from_config() -> bool:
    password = validate_config(Settings())
    url = local_demo_url(get_database_url())
    engine = create_engine(url, hide_parameters=True)
    try:
        with Session(engine) as db, db.begin():
            verify_database(db, "rostaroo", "rostaroo_local")
            now = datetime.now(UTC)
            return populate_demo(
                db, password, now.astimezone(ZoneInfo("Australia/Adelaide")).date(), now
            )
    finally:
        engine.dispose()


def main() -> None:
    try:
        created = seed_from_config()
    except SeedRefused as exc:
        raise SystemExit(str(exc)) from None
    except (ValueError, RuntimeError, SQLAlchemyError):
        raise SystemExit(
            "Demo seed failed. Check local database settings, health and Alembic migrations."
        ) from None
    print("Demo records created." if created else "Demo records already exist. No changes made.")


if __name__ == "__main__":
    main()
