from concurrent.futures import ThreadPoolExecutor
from datetime import date
from threading import Barrier
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, func, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.api.security import cookie_name
from app.db.session import get_db
from app.main import app
from app.models import Membership, Organisation, RosterShift, User, WeeklyRoster
from app.services.auth import DUMMY_HASH, create_session
from app.services.roster_availability import assess_availability

MONDAY = "2030-01-07"
TUESDAY = "2030-01-08"
HEADERS = {"Origin": "http://127.0.0.1:5173", "X-Rostaroo-CSRF": "1"}


def seed_org(db, *roles):
    org = Organisation(name="Synthetic Roster Cafe", suburb="Adelaide", state="SA")
    db.add(org)
    db.flush()
    members = {}
    for role in roles:
        user = User(email=f"{role}-{uuid4().hex}@example.com", password_hash=DUMMY_HASH)
        db.add(user)
        db.flush()
        db.add(Membership(organisation_id=org.id, user_id=user.id, role=role))
        members[role] = (user.id, create_session(db, user, 60))
    return org.id, members


@pytest.fixture
def organisation(test_connection):
    with Session(test_connection, join_transaction_mode="create_savepoint") as db:
        result = seed_org(db, "owner", "manager", "employee")
        db.commit()
    return result


def authenticate(client, member):
    client.cookies.clear()
    client.cookies.set(cookie_name(), member[1])


def rosters(org_id):
    return f"/api/organisations/{org_id}/rosters"


def create(client, org_id, monday=MONDAY):
    return client.post(rosters(org_id), json={"week_start_date": monday}, headers=HEADERS)


def shift_for(member, start="09:00", end="12:00", day=MONDAY, note=""):
    return {
        "assigned_user_id": str(member[0]),
        "shift_date": day,
        "start": start,
        "end": end,
        "note": note,
    }


@pytest.fixture
def draft(client, organisation):
    org_id, members = organisation
    authenticate(client, members["owner"])
    response = create(client, org_id)
    assert response.status_code == 201
    return org_id, members, f"{rosters(org_id)}/{response.json()['id']}"


def test_create_list_open_and_reuse_week_as_manager(client, organisation):
    org_id, members = organisation
    authenticate(client, members["owner"])
    original = create(client, org_id)
    assert original.status_code == 201
    assert original.json()["status"] == "draft"
    assert original.json()["week_start_date"] == MONDAY
    authenticate(client, members["manager"])
    reopened = create(client, org_id)
    assert reopened.status_code == 200
    assert reopened.json() == original.json()
    assert create(client, org_id, "2030-01-14").status_code == 201
    assert client.get(rosters(org_id), params={"week_start_date": MONDAY}).json() == [
        original.json()
    ]
    assert len(client.get(rosters(org_id)).json()) == 2
    detail = client.get(f"{rosters(org_id)}/{original.json()['id']}")
    assert detail.status_code == 200
    assert detail.headers["cache-control"] == "no-store"
    assert detail.json()["shifts"] == []
    assert client.get(rosters(org_id), params={"week_start_date": TUESDAY}).status_code == 422


@pytest.mark.parametrize("value", [TUESDAY, "2030-02-30", f"{MONDAY}T00:00:00", 0])
def test_only_real_monday_calendar_dates_are_accepted(client, organisation, value):
    org_id, members = organisation
    authenticate(client, members["manager"])
    assert create(client, org_id, value).status_code == 422
    assert client.get(rosters(org_id)).json() == []


def test_authentication_permissions_and_csrf(client, draft):
    org_id, members, roster = draft
    shift = client.post(
        f"{roster}/shifts", json=shift_for(members["employee"]), headers=HEADERS
    ).json()
    target = f"{roster}/shifts/{shift['id']}"
    payload = shift_for(members["employee"])
    operations = [
        ("GET", rosters(org_id), None),
        ("GET", roster, None),
        ("POST", rosters(org_id), {"week_start_date": MONDAY}),
        ("POST", f"{roster}/shifts", payload),
        ("POST", f"{roster}/shifts/availability", payload),
        ("PUT", target, payload),
        ("DELETE", target, None),
    ]
    client.cookies.clear()
    for method, path, body in operations:
        assert client.request(method, path, json=body, headers=HEADERS).status_code == 401
    authenticate(client, members["employee"])
    for method, path, body in operations:
        assert client.request(method, path, json=body, headers=HEADERS).status_code == 403
    authenticate(client, members["manager"])
    for method, path, body in operations[2:]:
        assert (
            client.request(
                method, path, json=body, headers={"Origin": HEADERS["Origin"]}
            ).status_code
            == 403
        )
    preflight = client.options(
        target,
        headers={
            "Origin": HEADERS["Origin"],
            "Access-Control-Request-Method": "DELETE",
            "Access-Control-Request-Headers": "content-type,x-rostaroo-csrf",
        },
    )
    assert preflight.status_code == 200


def test_cross_organisation_rosters_shifts_and_assignments(client, draft, test_connection):
    org_id, members, roster = draft
    with Session(test_connection, join_transaction_mode="create_savepoint") as db:
        other_org, others = seed_org(db, "owner", "employee")
        db.commit()
    shifts = f"{roster}/shifts"
    payload = shift_for(others["employee"])
    forbidden = client.post(shifts, json=payload, headers=HEADERS)
    assert forbidden.status_code == 422
    assert forbidden.json()["detail"] == "Select a current member of this organisation."
    payload["assigned_user_id"] = str(uuid4())
    assert client.post(shifts, json=payload, headers=HEADERS).status_code == 422
    own_shift = client.post(shifts, json=shift_for(members["employee"]), headers=HEADERS).json()

    authenticate(client, others["owner"])
    assert client.get(rosters(org_id)).status_code == 404
    assert client.get(roster).status_code == 404
    assert create(client, org_id).status_code == 404
    forged_roster = roster.replace(str(org_id), str(other_org))
    assert client.get(forged_roster).status_code == 404
    assert (
        client.post(
            f"{forged_roster}/shifts", json=shift_for(others["employee"]), headers=HEADERS
        ).status_code
        == 404
    )
    current_roster = create(client, other_org).json()["id"]
    foreign_shift = f"{rosters(other_org)}/{current_roster}/shifts/{own_shift['id']}"
    assert (
        client.put(foreign_shift, json=shift_for(others["employee"]), headers=HEADERS).status_code
        == 404
    )
    assert client.delete(foreign_shift, headers=HEADERS).status_code == 404


def test_manager_adds_edits_and_deletes_shifts(client, draft):
    _, members, roster = draft
    authenticate(client, members["manager"])
    response = client.post(
        f"{roster}/shifts",
        json=shift_for(members["employee"], "21:00", "24:00", note=" Close "),
        headers=HEADERS,
    )
    assert response.status_code == 201
    shift = response.json()
    assert shift["note"] == "Close"
    assert shift["end"] == "24:00"
    assert shift["availability"] == "not_submitted"
    assert client.get(roster).json()["shifts"] == [shift]
    target = f"{roster}/shifts/{shift['id']}"
    updated = client.put(
        target, json=shift_for(members["owner"], "00:00", "09:00", TUESDAY), headers=HEADERS
    )
    assert updated.status_code == 200
    assert updated.json()["assigned_user_id"] == str(members["owner"][0])
    assert updated.json()["shift_date"] == TUESDAY
    assert updated.json()["note"] is None
    assert client.get(roster).json()["shifts"] == [updated.json()]
    assert client.delete(target, headers=HEADERS).status_code == 204
    assert client.get(roster).json()["shifts"] == []
    assert client.delete(target, headers=HEADERS).status_code == 404


@pytest.mark.parametrize(
    "start,end,day",
    [
        ("09:00", "09:00", MONDAY),
        ("22:00", "03:00", MONDAY),
        ("24:00", "24:00", MONDAY),
        ("09:00", "24:01", MONDAY),
        ("9:00", "12:00", MONDAY),
        ("09:00", "12:00", "2030-01-06"),
        ("09:00", "12:00", "2030-01-14"),
    ],
)
def test_invalid_shift_boundaries(client, draft, start, end, day):
    _, members, roster = draft
    response = client.post(
        f"{roster}/shifts", json=shift_for(members["employee"], start, end, day), headers=HEADERS
    )
    assert response.status_code == 422
    assert client.get(roster).json()["shifts"] == []


def test_overlap_returns_conflict_and_keeps_previous_shift(client, draft):
    _, members, roster = draft
    member = members["employee"]
    url = f"{roster}/shifts"
    first = client.post(url, json=shift_for(member, "09:00", "12:00"), headers=HEADERS)
    adjacent = client.post(url, json=shift_for(member, "12:00", "14:00"), headers=HEADERS)
    assert first.status_code == adjacent.status_code == 201
    assert (
        client.post(
            url, json=shift_for(members["manager"], "09:00", "12:00"), headers=HEADERS
        ).status_code
        == 201
    )
    before = client.get(roster).json()
    conflict = client.post(url, json=shift_for(member, "11:00", "13:00"), headers=HEADERS)
    assert conflict.status_code == 409
    assert "overlapping shift" in conflict.json()["detail"]
    target = f"{url}/{adjacent.json()['id']}"
    assert (
        client.put(target, json=shift_for(member, "11:00", "14:00"), headers=HEADERS).status_code
        == 409
    )
    assert (
        client.put(target, json=shift_for(member, "14:00", "13:00"), headers=HEADERS).status_code
        == 422
    )
    assert client.get(roster).json() == before


def test_advisory_availability_preview_and_existing_roster_refresh(client, draft):
    org_id, members, roster = draft
    attendee = members["employee"]
    endpoint = f"{roster}/shifts"
    missing = client.post(endpoint, json=shift_for(attendee, "09:00", "14:00"), headers=HEADERS)
    assert missing.json()["availability"] == "not_submitted"
    authenticate(client, attendee)
    template = {
        "days": [
            {
                "weekday": day,
                "intervals": [
                    {"start": "09:00", "end": "12:00"},
                    {"start": "12:00", "end": "14:00"},
                ]
                if day == 1
                else [],
            }
            for day in range(1, 8)
        ]
    }
    assert (
        client.put(
            f"/api/organisations/{org_id}/availability/me", json=template, headers=HEADERS
        ).status_code
        == 200
    )
    authenticate(client, members["owner"])
    assert client.get(roster).json()["shifts"][0]["availability"] == "within_hours"
    payload = shift_for(attendee, "14:00", "15:00")
    preview = client.post(f"{endpoint}/availability", json=payload, headers=HEADERS)
    assert preview.json() == {"availability": "outside_hours"}
    assert len(client.get(roster).json()["shifts"]) == 1
    outside = client.post(endpoint, json=payload, headers=HEADERS)
    assert outside.status_code == 201 and outside.json()["availability"] == "outside_hours"
    unavailable = client.post(endpoint, json=shift_for(attendee, day=TUESDAY), headers=HEADERS)
    assert unavailable.status_code == 201 and unavailable.json()["availability"] == "unavailable"


@pytest.mark.parametrize(
    "calendar,start,end,status",
    [
        (None, 540, 600, "not_submitted"),
        ({}, 540, 600, "unavailable"),
        ({1: [(540, 600), (600, 700)]}, 540, 700, "within_hours"),
        ({1: [(540, 600), (601, 700)]}, 540, 700, "outside_hours"),
        ({1: [(540, 600)]}, 539, 560, "outside_hours"),
        ({1: [(540, 600)]}, 570, 610, "outside_hours"),
    ],
)
def test_availability_assessment(calendar, start, end, status):
    assert assess_availability(calendar, date.fromisoformat(MONDAY), start, end) == status


@pytest.mark.parametrize(
    "overrides,constraint",
    [
        ({"start_minute": 600, "end_minute": 720}, "ex_roster_shifts_no_overlap"),
        ({"shift_date": date(2030, 1, 14)}, "ck_roster_shifts_week"),
        ({"end_minute": 1441}, "ck_roster_shifts_minutes"),
        ({"assigned_user_id": uuid4()}, "fk_roster_shifts_membership"),
        (
            {"week_start_date": date(2030, 1, 14), "shift_date": date(2030, 1, 14)},
            "fk_roster_shifts_roster_week",
        ),
    ],
)
def test_database_enforces_shift_safeguards(client, draft, test_connection, overrides, constraint):
    org_id, members, roster = draft
    attendee = members["employee"]
    assert (
        client.post(f"{roster}/shifts", json=shift_for(attendee), headers=HEADERS).status_code
        == 201
    )
    values = {
        "id": uuid4(),
        "roster_id": UUID(roster.rsplit("/", 1)[1]),
        "organisation_id": org_id,
        "week_start_date": date.fromisoformat(MONDAY),
        "assigned_user_id": attendee[0],
        "shift_date": date.fromisoformat(MONDAY),
        "start_minute": 780,
        "end_minute": 840,
    }
    with pytest.raises(IntegrityError) as error, test_connection.begin_nested():
        test_connection.execute(RosterShift.__table__.insert().values(values | overrides))
    assert error.value.orig.diag.constraint_name == constraint


def test_simultaneous_open_and_conflicting_shift_assignments(test_engine):
    def independent_db():
        with Session(test_engine, expire_on_commit=False) as db:
            yield db

    with Session(test_engine) as db:
        org_id, members = seed_org(db, "owner", "manager", "employee")
        db.commit()
    app.dependency_overrides[get_db] = independent_db

    def concurrent(method, path, body):
        barrier = Barrier(2)

        def send(role):
            with TestClient(app, base_url="https://testserver") as client:
                authenticate(client, members[role])
                barrier.wait(timeout=5)
                return client.request(method, path, json=body, headers=HEADERS)

        with ThreadPoolExecutor(max_workers=2) as workers:
            jobs = [workers.submit(send, role) for role in ("owner", "manager")]
            return [job.result(timeout=10) for job in jobs]

    try:
        drafts = concurrent("POST", rosters(org_id), {"week_start_date": MONDAY})
        assert sorted(result.status_code for result in drafts) == [200, 201]
        assert drafts[0].json() == drafts[1].json()
        roster_id = UUID(drafts[0].json()["id"])
        responses = concurrent(
            "POST", f"{rosters(org_id)}/{roster_id}/shifts", shift_for(members["employee"])
        )
        assert sorted(result.status_code for result in responses) == [201, 409]
        with test_engine.connect() as db:
            assert (
                db.scalar(
                    select(func.count())
                    .select_from(WeeklyRoster)
                    .where(WeeklyRoster.organisation_id == org_id)
                )
                == 1
            )
            assert (
                db.scalar(
                    select(func.count())
                    .select_from(RosterShift)
                    .where(RosterShift.roster_id == roster_id)
                )
                == 1
            )
    finally:
        app.dependency_overrides.pop(get_db)
        with test_engine.begin() as db:
            db.execute(delete(WeeklyRoster).where(WeeklyRoster.organisation_id == org_id))
            db.execute(delete(Organisation).where(Organisation.id == org_id))
            db.execute(delete(User).where(User.id.in_([member[0] for member in members.values()])))
