from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime
from threading import Barrier, Event
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, event, func, select, update
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.api.security import cookie_name
from app.db.session import get_db
from app.main import app
from app.models import (
    Membership,
    Organisation,
    RosterAmendment,
    RosterShift,
    ShiftChangeRequest,
    User,
    WeeklyRoster,
)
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


def publish(client, roster, *, ack=False, reviewed=None, headers=HEADERS):
    payload = {"acknowledge_warnings": ack}
    if reviewed is not None:
        payload["reviewed_updated_at"] = reviewed
    return client.post(f"{roster}/publish", json=payload, headers=headers)


def add_for_publication(client, roster, member):
    result = client.post(
        f"{roster}/shifts", json=shift_for(member, note="Synthetic opening duty"), headers=HEADERS
    )
    assert result.status_code == 201
    return result.json()


@pytest.mark.parametrize("publisher", ["owner", "manager"])
def test_publish_without_warnings_records_metadata_and_keeps_shifts(
    client, draft, test_connection, publisher
):
    org, members, roster = draft
    employee = members["employee"]
    authenticate(client, employee)
    week = {
        "days": [
            {"weekday": day, "intervals": [{"start": "09:00", "end": "14:00"}] if day == 1 else []}
            for day in range(1, 8)
        ]
    }
    assert (
        client.put(
            f"/api/organisations/{org}/availability/me", json=week, headers=HEADERS
        ).status_code
        == 200
    )
    authenticate(client, members[publisher])
    original_shift = add_for_publication(client, roster, employee)
    assert original_shift["availability"] == "within_hours"
    persisted = select(RosterShift.__table__).where(RosterShift.id == UUID(original_shift["id"]))
    before = test_connection.execute(persisted).one()
    revised = client.get(roster).json()["updated_at"]
    result = publish(client, roster, reviewed=revised)
    assert result.status_code == 200
    body = result.json()
    assert body["status"] == "published"
    assert body["published_at"].endswith("Z")
    assert body["published_by_user_id"] == str(members[publisher][0])
    assert body["publisher_email"].endswith("@example.com")
    assert body["shifts"] == [{**original_shift, "availability": None}]
    assert test_connection.execute(persisted).one() == before
    row = test_connection.execute(
        select(WeeklyRoster.__table__).where(WeeklyRoster.id == UUID(body["id"]))
    ).one()
    assert row.published_by_user_id == members[publisher][0]
    assert row.published_at == datetime.fromisoformat(body["published_at"])
    assert client.get(roster).json() == body
    assert (
        client.get(rosters(org), params={"week_start_date": MONDAY}).json()[0]["status"]
        == "published"
    )
    assert create(client, org).json()["status"] == "published"

    authenticate(client, members["manager" if publisher == "owner" else "owner"])
    assert publish(client, roster).json() == body


def test_publication_permissions_empty_drafts_and_acknowledgement(client, draft, test_connection):
    org, members, roster = draft
    assert publish(client, roster, ack=True).status_code == 409
    client.cookies.clear()
    assert publish(client, roster).status_code == 401
    authenticate(client, members["employee"])
    assert publish(client, roster).status_code == 403
    with Session(test_connection, join_transaction_mode="create_savepoint") as db:
        other, outsider = seed_org(db, "owner")
        db.commit()
    authenticate(client, outsider["owner"])
    assert publish(client, roster).status_code == 404
    assert publish(client, roster.replace(str(org), str(other))).status_code == 404

    authenticate(client, members["owner"])
    stale = client.get(roster).json()["updated_at"]
    shift = add_for_publication(client, roster, members["employee"])
    assert shift["availability"] == "not_submitted"
    assert publish(client, roster, headers={"Origin": HEADERS["Origin"]}).status_code == 403
    assert publish(client, roster, reviewed=stale, ack=True).status_code == 409
    response = publish(client, roster)
    assert response.status_code == 409
    assert "acknowledge" in response.json()["detail"]
    assert client.get(roster).json()["published_at"] is None
    assert publish(client, roster, ack=True).json()["status"] == "published"


def test_rechecks_availability_and_refuses_all_published_mutations(client, draft):
    org, members, roster = draft
    shift = add_for_publication(client, roster, members["employee"])
    authenticate(client, members["employee"])
    week = {"days": [{"weekday": day, "intervals": []} for day in range(1, 8)]}
    availability_url = f"/api/organisations/{org}/availability/me"
    assert client.put(availability_url, json=week, headers=HEADERS).status_code == 200
    authenticate(client, members["manager"])
    before = client.get(roster).json()
    assert before["shifts"][0]["availability"] == "unavailable"
    assert publish(client, roster, reviewed=before["updated_at"]).status_code == 409
    published = publish(client, roster, ack=True).json()
    path = f"{roster}/shifts"
    target = f"{path}/{shift['id']}"
    payload = shift_for(members["employee"], "16:00", "18:00")
    assert client.post(path, json=payload, headers=HEADERS).status_code == 409
    assert client.put(target, json=payload, headers=HEADERS).status_code == 409
    assert client.delete(target, headers=HEADERS).status_code == 409
    assert client.get(roster).json() == published


def test_my_shifts_is_personal_published_only_and_week_scoped(client, draft, test_connection):
    org, members, roster = draft
    shift = add_for_publication(client, roster, members["employee"])
    other_shift = add_for_publication(client, roster, members["manager"])
    schedule = f"/api/organisations/{org}/my-shifts"
    authenticate(client, members["employee"])
    assert client.get(schedule, params={"week_start_date": MONDAY}).json() == {
        "week_start_date": MONDAY,
        "shifts": [],
    }
    assert client.get(roster).status_code == 403
    assert client.get(rosters(org)).status_code == 403
    assert client.get(schedule, params={"week_start_date": TUESDAY}).status_code == 422
    authenticate(client, members["owner"])
    assert publish(client, roster, ack=True).status_code == 200
    assert client.get(schedule, params={"week_start_date": MONDAY}).json()["shifts"] == []

    authenticate(client, members["employee"])
    saved = client.get(
        schedule, params={"week_start_date": MONDAY, "user_id": str(members["manager"][0])}
    )
    assert saved.headers["cache-control"] == "no-store"
    assert saved.json()["shifts"] == [
        {k: shift[k] for k in ("id", "start", "end", "shift_date", "note")}
    ]
    assert client.get(schedule, params={"week_start_date": "2030-01-14"}).json()["shifts"] == []
    authenticate(client, members["manager"])
    assert (
        client.get(schedule, params={"week_start_date": MONDAY}).json()["shifts"][0]["id"]
        == other_shift["id"]
    )

    with Session(test_connection, join_transaction_mode="create_savepoint") as db:
        _, outsider = seed_org(db, "employee")
        db.commit()
    authenticate(client, outsider["employee"])
    assert client.get(schedule, params={"week_start_date": MONDAY}).status_code == 404
    client.cookies.clear()
    assert client.get(schedule, params={"week_start_date": MONDAY}).status_code == 401
    client.cookies.set(cookie_name(), "invalid-session")
    assert client.get(schedule, params={"week_start_date": MONDAY}).status_code == 401


@pytest.mark.parametrize(
    "status,stamp,revision",
    [("published", None, 1), ("draft", datetime(2030, 1, 7, tzinfo=UTC), 0)],
)
def test_database_rejects_inconsistent_publication_metadata(
    draft, test_connection, status, stamp, revision
):
    _, _, path = draft
    with pytest.raises(IntegrityError) as error, test_connection.begin_nested():
        test_connection.execute(
            update(WeeklyRoster)
            .where(WeeklyRoster.id == UUID(path.rsplit("/", 1)[1]))
            .values(status=status, published_at=stamp, revision=revision)
        )
    assert error.value.orig.diag.constraint_name == "ck_rosters_publication"


def test_database_rejects_unknown_roster_status(draft, test_connection):
    _, _, path = draft
    with pytest.raises(IntegrityError) as error, test_connection.begin_nested():
        test_connection.execute(
            update(WeeklyRoster)
            .where(WeeklyRoster.id == UUID(path.rsplit("/", 1)[1]))
            .values(status="other")
        )
    assert error.value.orig.diag.constraint_name in {"ck_rosters_publication", "ck_roster_revision"}


@pytest.fixture
def committed_draft(test_engine):
    with Session(test_engine) as db:
        org, members = seed_org(db, "owner", "manager", "employee")
        db.commit()

    def independent_db():
        with Session(test_engine, expire_on_commit=False) as db:
            yield db

    app.dependency_overrides[get_db] = independent_db
    try:
        with TestClient(app, base_url="https://testserver") as client:
            authenticate(client, members["owner"])
            created = create(client, org)
            assert created.status_code == 201
            roster = f"{rosters(org)}/{created.json()['id']}"
            shift = add_for_publication(client, roster, members["employee"])
        yield members, roster, shift
    finally:
        app.dependency_overrides.pop(get_db)
        with test_engine.begin() as db:
            db.execute(delete(ShiftChangeRequest).where(ShiftChangeRequest.organisation_id == org))
            db.execute(delete(RosterAmendment).where(RosterAmendment.organisation_id == org))
            db.execute(delete(WeeklyRoster).where(WeeklyRoster.organisation_id == org))
            db.execute(delete(Organisation).where(Organisation.id == org))
            db.execute(delete(User).where(User.id.in_([member[0] for member in members.values()])))


def test_two_concurrent_publications_return_one_result(committed_draft):
    members, roster, _ = committed_draft
    barrier = Barrier(2)

    def run(role):
        with TestClient(app, base_url="https://testserver") as client:
            authenticate(client, members[role])
            barrier.wait(timeout=5)
            return publish(client, roster, ack=True)

    with ThreadPoolExecutor(max_workers=2) as pool:
        jobs = [pool.submit(run, role) for role in ("owner", "manager")]
        responses = [job.result(timeout=10) for job in jobs]
    assert [result.status_code for result in responses] == [200, 200]
    assert responses[0].json() == responses[1].json()


@pytest.mark.parametrize("method", ["POST", "PUT", "DELETE"])
def test_waiting_shift_write_rechecks_status_after_publication(
    test_engine, committed_draft, method
):
    members, roster, shift = committed_draft
    publishing = Event()
    writer_reached_lock = Event()
    release = Event()

    def pause_before_write(conn, cursor, statement, params, context, executemany):
        if statement.startswith("UPDATE weekly_rosters") and "published_at" in statement:
            publishing.set()
            assert release.wait(timeout=10)
        elif "FOR NO KEY UPDATE" in statement and publishing.is_set():
            writer_reached_lock.set()

    def publish_request():
        with TestClient(app, base_url="https://testserver") as client:
            authenticate(client, members["owner"])
            return publish(client, roster, ack=True)

    def mutate_request():
        path = f"{roster}/shifts"
        if method != "POST":
            path += f"/{shift['id']}"
        with TestClient(app, base_url="https://testserver") as client:
            authenticate(client, members["manager"])
            return client.request(
                method, path, headers=HEADERS, json=shift_for(members["employee"], "13:00", "16:00")
            )

    event.listen(test_engine, "before_cursor_execute", pause_before_write)
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            publication = pool.submit(publish_request)
            try:
                assert publishing.wait(timeout=5)
                mutation = pool.submit(mutate_request)
                assert writer_reached_lock.wait(timeout=5)
            finally:
                release.set()
            published = publication.result(timeout=10)
            assert published.status_code == 200
            assert mutation.result(timeout=10).status_code == 409
    finally:
        event.remove(test_engine, "before_cursor_execute", pause_before_write)
    assert published.json()["shifts"] == [{**shift, "availability": None}]


def time_off(org):
    return f"/api/organisations/{org}/time-off"


def request_off(client, org, start=MONDAY, end=MONDAY, **extra):
    return client.post(
        f"{time_off(org)}/me",
        json={"start_date": start, "end_date": end, **extra},
        headers=HEADERS,
    )


def decide_off(client, org, request_id, status="approved", **extra):
    return client.post(
        f"{time_off(org)}/{request_id}/decision",
        json={"status": status, **extra},
        headers=HEADERS,
    )


@pytest.mark.parametrize(
    "start,end,fields",
    [
        (TUESDAY, MONDAY, {}),
        ("2030-02-30", "2030-03-01", {}),
        (MONDAY, MONDAY, {"employee_note": "x" * 201}),
        (MONDAY, MONDAY, {"user_id": "untrusted"}),
    ],
)
def test_time_off_rejects_invalid_input(client, organisation, start, end, fields):
    org, members = organisation
    authenticate(client, members["employee"])
    assert request_off(client, org, start, end, **fields).status_code == 422


def test_time_off_lifecycle_overlap_and_history(client, organisation):
    org, members = organisation
    endpoint = time_off(org)
    authenticate(client, members["employee"])
    pending = request_off(client, org, MONDAY, TUESDAY, employee_note="  Synthetic travel  ")
    assert pending.status_code == 201
    row = pending.json()
    assert row["status"] == "pending" and row["resolved_at"] is None
    assert row["employee_note"] == "Synthetic travel"
    assert client.get(f"{endpoint}/me/{row['id']}").json() == row
    assert client.get(f"{endpoint}/me").json() == [row]
    assert request_off(client, org, MONDAY, TUESDAY).status_code == 409
    assert request_off(client, org, TUESDAY, "2030-01-09").status_code == 409
    adjacent = request_off(client, org, "2030-01-09", "2030-01-09")
    assert adjacent.status_code == 201
    withdraw = f"{endpoint}/me/{adjacent.json()['id']}/withdraw"
    assert client.post(withdraw, headers=HEADERS).json()["status"] == "withdrawn"
    assert client.post(withdraw, headers=HEADERS).status_code == 409
    retry = request_off(client, org, "2030-01-09", "2030-01-09")
    assert retry.status_code == 201

    authenticate(client, members["manager"])
    assert decide_off(client, org, adjacent.json()["id"]).status_code == 409
    declined = decide_off(
        client, org, retry.json()["id"], "declined", manager_response="Synthetic decision"
    )
    assert declined.json()["manager_response"] == "Synthetic decision"
    assert declined.json()["status"] == "declined"
    assert decide_off(client, org, retry.json()["id"]).status_code == 409
    approved = decide_off(client, org, row["id"])
    assert approved.status_code == 200 and approved.json()["resolved_at"].endswith("Z")
    assert decide_off(client, org, row["id"]).status_code == 409
    assert client.get(endpoint, params={"status": "approved"}).json()[0]["id"] == row["id"]
    authenticate(client, members["employee"])
    assert request_off(client, org, TUESDAY, TUESDAY).status_code == 409
    assert request_off(client, org, "2030-01-09", "2030-01-09").status_code == 201
    assert client.post(f"{endpoint}/me/{row['id']}/withdraw", headers=HEADERS).status_code == 409


def test_time_off_permissions_and_csrf(client, organisation, test_connection):
    org, members = organisation
    endpoint = time_off(org)
    with Session(test_connection, join_transaction_mode="create_savepoint") as db:
        _, outsider = seed_org(db, "owner")
        db.commit()
    assert client.get(f"{endpoint}/me").status_code == 401
    assert request_off(client, org).status_code == 401
    authenticate(client, members["manager"])
    manager = request_off(client, org).json()
    assert decide_off(client, org, manager["id"]).status_code == 403
    authenticate(client, members["owner"])
    owner = request_off(client, org).json()
    assert decide_off(client, org, owner["id"]).status_code == 403
    assert client.get(f"{endpoint}/me/{manager['id']}").status_code == 404
    assert (
        client.post(f"{endpoint}/me/{manager['id']}/withdraw", headers=HEADERS).status_code == 404
    )
    assert (
        client.post(f"{endpoint}/{manager['id']}/decision", json={"status": "approved"}).status_code
        == 403
    )
    assert [row["id"] for row in client.get(endpoint).json()] == [manager["id"]]
    assert decide_off(client, org, manager["id"]).status_code == 200
    authenticate(client, members["employee"])
    assert client.get(endpoint).status_code == 403
    assert decide_off(client, org, manager["id"]).status_code == 403
    assert client.get(f"{endpoint}/me/{manager['id']}").status_code == 404
    assert (
        client.post(f"{endpoint}/me", json={"start_date": MONDAY, "end_date": MONDAY}).status_code
        == 403
    )
    pending = request_off(client, org).json()
    assert client.post(f"{endpoint}/me/{pending['id']}/withdraw").status_code == 403
    authenticate(client, outsider["owner"])
    assert client.get(endpoint).status_code == 404
    assert client.get(f"{endpoint}/me/{pending['id']}").status_code == 404
    assert decide_off(client, org, pending["id"]).status_code == 404


@pytest.mark.parametrize("published_roster", [False, True])
def test_approval_conflict_preserves_request_and_roster(client, draft, published_roster):
    org, members, roster = draft
    shift = add_for_publication(client, roster, members["employee"])
    if published_roster:
        assert publish(client, roster, ack=True).status_code == 200
    before = client.get(roster).json()
    authenticate(client, members["employee"])
    request = request_off(client, org, "2030-01-06", TUESDAY).json()
    authenticate(client, members["owner"])
    conflict = decide_off(client, org, request["id"])
    assert conflict.status_code == 409
    assert MONDAY in conflict.json()["detail"]
    assert ("read-only" if published_roster else "draft shifts") in conflict.json()["detail"]
    assert client.get(roster).json() == before
    assert client.get(time_off(org)).json()[0]["status"] == "pending"
    if not published_roster:
        assert client.delete(f"{roster}/shifts/{shift['id']}", headers=HEADERS).status_code == 204
        assert decide_off(client, org, request["id"]).status_code == 200


def test_approved_time_off_blocks_add_and_edit_but_preserves_publication(client, draft):
    org, members, roster = draft
    shift = add_for_publication(client, roster, members["employee"])
    authenticate(client, members["employee"])
    off = request_off(client, org, TUESDAY, "2030-01-09").json()
    authenticate(client, members["manager"])
    assert decide_off(client, org, off["id"]).status_code == 200
    before = client.get(roster).json()
    payload = shift_for(members["employee"], day=TUESDAY)
    assert client.post(f"{roster}/shifts", json=payload, headers=HEADERS).status_code == 409
    assert (
        client.put(f"{roster}/shifts/{shift['id']}", json=payload, headers=HEADERS).status_code
        == 409
    )
    assert client.get(roster).json() == before
    assert publish(client, roster, ack=True).status_code == 200


@pytest.mark.parametrize("race", ["approval_first", "assignment_first", "two_decisions"])
def test_time_off_concurrent_transactions(test_engine, committed_draft, race):
    members, roster, _ = committed_draft
    org = UUID(roster.split("/")[3])
    with TestClient(app, base_url="https://testserver") as client:
        authenticate(client, members["employee"])
        off = request_off(client, org, TUESDAY, TUESDAY).json()

    first_holds_lock = Event()
    second_reached_lock = Event()
    release = Event()
    first_statement = (
        "INSERT INTO roster_shifts" if race == "assignment_first" else "UPDATE time_off_requests"
    )

    def pause(conn, cursor, statement, params, context, executemany):
        if statement.startswith(first_statement) and not first_holds_lock.is_set():
            first_holds_lock.set()
            assert release.wait(timeout=10)
        elif (
            first_holds_lock.is_set()
            and "organisation_memberships" in statement
            and "FOR NO KEY UPDATE" in statement
        ):
            second_reached_lock.set()

    def act(operation):
        with TestClient(app, base_url="https://testserver") as client:
            authenticate(client, members["owner" if operation == "approved" else "manager"])
            if operation == "shift":
                return client.post(
                    f"{roster}/shifts",
                    json=shift_for(members["employee"], day=TUESDAY),
                    headers=HEADERS,
                )
            return decide_off(client, org, off["id"], operation)

    first, second = {
        "approval_first": ("approved", "shift"),
        "assignment_first": ("shift", "approved"),
        "two_decisions": ("approved", "declined"),
    }[race]
    event.listen(test_engine, "before_cursor_execute", pause)
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            winner = pool.submit(act, first)
            try:
                assert first_holds_lock.wait(timeout=5)
                blocked = pool.submit(act, second)
                assert second_reached_lock.wait(timeout=5)
            finally:
                release.set()
            assert winner.result(timeout=10).status_code == (201 if first == "shift" else 200)
            assert blocked.result(timeout=10).status_code == 409
    finally:
        event.remove(test_engine, "before_cursor_execute", pause)

    with TestClient(app, base_url="https://testserver") as client:
        authenticate(client, members["employee"])
        assert client.get(f"{time_off(org)}/me/{off['id']}").json()["status"] == (
            "pending" if first == "shift" else "approved"
        )
        authenticate(client, members["owner"])
        assert len(client.get(roster).json()["shifts"]) == (2 if first == "shift" else 1)


def amend_roster(client, roster, action="add", revision=1, **fields):
    data = {"revision": revision, "action": action, "reason": "Synthetic correction", **fields}
    return client.post(f"{roster}/amendments", json=data, headers=HEADERS)


def personal_history(client, org):
    return client.get(
        f"/api/organisations/{org}/my-shifts",
        params={
            "week_start_date": MONDAY,
            "include_history": True,
        },
    ).json()


def test_published_amendment_lifecycle_and_personal_filters(client, draft):
    org, members, roster = draft
    employee = members["employee"]
    first = add_for_publication(client, roster, employee)
    original = publish(client, roster, ack=True).json()
    assert original["revision"] == 1
    added = amend_roster(
        client, roster, shift=shift_for(employee, "15:00", "24:00"), acknowledge_warnings=True
    )
    assert added.status_code == 201 and added.json()["revision"] == 2
    new_id = next(shift["id"] for shift in added.json()["shifts"] if shift["id"] != first["id"])
    authenticate(client, members["manager"])
    updated = amend_roster(
        client,
        roster,
        "update",
        2,
        shift_id=first["id"],
        shift=shift_for(members["manager"], "10:00", "13:00", note="Manager duty"),
        acknowledge_warnings=True,
    )
    assert updated.status_code == 201 and updated.json()["revision"] == 3
    removed = amend_roster(client, roster, "remove", 3, shift_id=new_id)
    assert removed.status_code == 201 and removed.json()["revision"] == 4
    assert removed.json()["last_amended_at"].endswith("Z")
    assert removed.json()["status"] == "published"
    for field in ("published_at", "published_by_user_id"):
        assert removed.json()[field] == original[field]
    history = client.get(f"{roster}/amendments").json()
    assert [(event["revision"], event["action"]) for event in history] == [
        (4, "remove"),
        (3, "update"),
        (2, "add"),
    ]
    _, change, created = history
    assert history[0]["before"]["end"] == "24:00" and history[0]["after"] is None
    assert created["before"] is None and created["after"]["start"] == "15:00"
    assert change["before"]["assigned_user_id"] == str(employee[0])
    assert change["after"]["assigned_user_id"] == str(members["manager"][0])
    assert change["actor_email"].startswith("manager-")
    assert change["reason"] == "Synthetic correction"
    assert amend_roster(client, roster, "remove", 3, shift_id=first["id"]).status_code == 409
    assert client.delete(f"{roster}/shifts/{first['id']}", headers=HEADERS).status_code == 409
    assert (
        client.put(
            f"{roster}/shifts/{first['id']}", json=shift_for(employee), headers=HEADERS
        ).status_code
        == 409
    )
    assert (
        client.post(f"{roster}/shifts", json=shift_for(employee), headers=HEADERS).status_code
        == 409
    )
    assert client.get(f"{roster}/amendments").json() == history

    manager = personal_history(client, org)
    assert manager["shifts"][0]["start"] == "10:00"
    assert len(manager["history"]) == 1 and manager["history"][0]["before"] is None
    authenticate(client, employee)
    own = personal_history(client, org)
    assert own["shifts"] == []
    assert [event["revision"] for event in own["history"]] == [4, 3, 2]
    assert own["history"][1]["before"]["start"] == "09:00"
    assert own["history"][1]["after"] is None
    assert (
        "reason" not in own["history"][0] and "assigned_user_id" not in own["history"][0]["before"]
    )
    assert client.get(f"{roster}/amendments").status_code == 403
    authenticate(client, members["owner"])
    assert personal_history(client, org)["history"] == []


def test_amendment_rejections_leave_revision_and_audit_unchanged(client, draft, test_connection):
    org, members, roster = draft
    employee = members["employee"]
    existing = add_for_publication(client, roster, employee)
    assert amend_roster(client, roster, shift=shift_for(employee)).status_code == 409
    original = publish(client, roster, ack=True).json()
    client.cookies.clear()
    assert amend_roster(client, roster, shift=shift_for(employee)).status_code == 401
    authenticate(client, employee)
    assert amend_roster(client, roster, shift=shift_for(employee)).status_code == 403
    off = request_off(client, org, TUESDAY, TUESDAY).json()
    authenticate(client, members["owner"])
    assert decide_off(client, org, off["id"]).status_code == 200
    with Session(test_connection, join_transaction_mode="create_savepoint") as db:
        other, outsider = seed_org(db, "owner")
        db.commit()
    endpoint = f"{roster}/amendments"
    for bad_reason in ("", "   ", "x" * 201, "bad\nnote", None):
        assert (
            amend_roster(client, roster, shift=shift_for(employee), reason=bad_reason).status_code
            == 422
        )
    assert (
        client.post(
            endpoint,
            json={
                "action": "remove",
                "revision": 1,
                "shift_id": existing["id"],
            },
            headers=HEADERS,
        ).status_code
        == 422
    )
    assert client.post(endpoint, json={}, headers={"Origin": HEADERS["Origin"]}).status_code == 403
    assert (
        amend_roster(client, roster, shift=shift_for(employee, "24:00", "24:00")).status_code == 422
    )
    assert (
        amend_roster(client, roster, shift=shift_for(employee, day="2030-01-14")).status_code == 422
    )
    assert (
        amend_roster(
            client, roster, shift=shift_for(outsider["owner"]), acknowledge_warnings=True
        ).status_code
        == 422
    )
    for shift in (shift_for(employee, day=TUESDAY), shift_for(employee, "11:00", "13:00")):
        assert (
            amend_roster(client, roster, shift=shift, acknowledge_warnings=True).status_code == 409
        )
    proposed = shift_for(employee, "14:00", "17:00")
    assert client.post(f"{endpoint}/availability", json=proposed, headers=HEADERS).json() == {
        "availability": "not_submitted"
    }
    assert amend_roster(client, roster, shift=proposed).status_code == 409
    assert client.get(endpoint).json() == []
    assert client.get(roster).json() == original

    authenticate(client, outsider["owner"])
    assert client.get(endpoint).status_code == 404
    assert amend_roster(client, roster, shift=proposed).status_code == 404
    assert (
        amend_roster(client, roster.replace(str(org), str(other)), shift=proposed).status_code
        == 404
    )


def test_audit_insert_failure_rolls_back_shift_and_revision(client, draft, test_connection):
    _, members, roster = draft
    shift = add_for_publication(client, roster, members["employee"])
    original = publish(client, roster, ack=True).json()

    def fail_insert(conn, cursor, statement, params, context, executemany):
        if statement.startswith("INSERT INTO roster_amendments"):
            raise SQLAlchemyError("Synthetic audit failure")

    event.listen(test_connection, "before_cursor_execute", fail_insert)
    try:
        assert amend_roster(client, roster, "remove", shift_id=shift["id"]).status_code == 500
    finally:
        event.remove(test_connection, "before_cursor_execute", fail_insert)
    assert client.get(roster).json() == original
    assert client.get(f"{roster}/amendments").json() == []


def test_concurrent_amendments_same_revision_only_commit_once(committed_draft):
    members, roster, shift = committed_draft
    with TestClient(app, base_url="https://testserver") as client:
        authenticate(client, members["owner"])
        assert publish(client, roster, ack=True).status_code == 200

    barrier = Barrier(2)

    def remove(role):
        with TestClient(app, base_url="https://testserver") as client:
            authenticate(client, members[role])
            barrier.wait(timeout=5)
            return amend_roster(client, roster, "remove", shift_id=shift["id"])

    with ThreadPoolExecutor(max_workers=2) as pool:
        results = [pool.submit(remove, role) for role in ("owner", "manager")]
        assert sorted(job.result(timeout=10).status_code for job in results) == [201, 409]
    with TestClient(app, base_url="https://testserver") as client:
        authenticate(client, members["owner"])
        assert client.get(roster).json()["revision"] == 2
        assert len(client.get(f"{roster}/amendments").json()) == 1


@pytest.mark.parametrize("approval_first", [True, False])
def test_amendment_and_time_off_approval_serialize(test_engine, committed_draft, approval_first):
    members, roster, _ = committed_draft
    org = UUID(roster.split("/")[3])
    with TestClient(app, base_url="https://testserver") as client:
        authenticate(client, members["owner"])
        assert publish(client, roster, ack=True).status_code == 200
        authenticate(client, members["employee"])
        off = request_off(client, org, TUESDAY, TUESDAY).json()["id"]

    first_statement = "UPDATE time_off_requests" if approval_first else "INSERT INTO roster_shifts"
    waiting, competing, release = Event(), Event(), Event()

    def pause(conn, cursor, statement, params, context, executemany):
        if statement.startswith(first_statement) and not waiting.is_set():
            waiting.set()
            assert release.wait(timeout=10)
        elif (
            waiting.is_set()
            and "organisation_memberships" in statement
            and "FOR NO KEY UPDATE" in statement
        ):
            competing.set()

    def operation(approve):
        with TestClient(app, base_url="https://testserver") as client:
            authenticate(client, members["owner"])
            if approve:
                return decide_off(client, org, off)
            return amend_roster(
                client,
                roster,
                shift=shift_for(members["employee"], day=TUESDAY),
                acknowledge_warnings=True,
            )

    event.listen(test_engine, "before_cursor_execute", pause)
    try:
        with ThreadPoolExecutor(max_workers=2) as pool:
            winner = pool.submit(operation, approval_first)
            try:
                assert waiting.wait(timeout=5)
                loser = pool.submit(operation, not approval_first)
                assert competing.wait(timeout=5)
            finally:
                release.set()
            assert winner.result(timeout=10).status_code == (200 if approval_first else 201)
            assert loser.result(timeout=10).status_code == 409
    finally:
        event.remove(test_engine, "before_cursor_execute", pause)


def test_time_off_approval_succeeds_after_published_amendment(client, draft):
    org, members, roster = draft
    shift = add_for_publication(client, roster, members["employee"])
    publication = publish(client, roster, ack=True)
    assert publication.status_code == 200
    original = publication.json()

    authenticate(client, members["employee"])
    request = request_off(client, org)
    assert request.status_code == 201
    request_id = request.json()["id"]

    authenticate(client, members["manager"])
    conflict = decide_off(client, org, request_id)
    assert conflict.status_code == 409
    assert f"{MONDAY} (published)" in conflict.json()["detail"]
    assert "amend or remove" in conflict.json()["detail"]
    assert client.get(roster).json() == original

    removal = amend_roster(client, roster, "remove", original["revision"], shift_id=shift["id"])
    assert removal.status_code == 201
    amended = removal.json()
    assert amended["revision"] == original["revision"] + 1
    assert amended["status"] == "published"
    assert amended["shifts"] == []
    for field in ("published_at", "published_by_user_id", "publisher_email"):
        assert amended[field] == original[field]

    history_url = f"{roster}/amendments"
    history = client.get(history_url).json()
    assert len(history) == 1
    assert history[0]["action"] == "remove"
    assert history[0]["shift_id"] == shift["id"]
    assert history[0]["before"]["shift_date"] == MONDAY
    assert history[0]["after"] is None

    approved = decide_off(client, org, request_id)
    assert approved.status_code == 200
    assert approved.json()["status"] == "approved"
    assert client.get(history_url).json() == history
    assert client.get(roster).json() == amended


def changes_url(org):
    return f"/api/organisations/{org}/shift-changes"


def propose_change(client, org, source, target, request_type="cover"):
    return client.post(
        changes_url(org),
        json={
            "request_type": request_type,
            "source_shift_id": source,
            "target_id": str(target),
            "note": "Synthetic schedule request",
        },
        headers=HEADERS,
    )


def target_reply(client, org, request, target_shift=None, decision="accept"):
    return client.post(
        f"{changes_url(org)}/{request}/target-decision",
        headers=HEADERS,
        json={
            "decision": decision,
            "target_shift_id": target_shift,
        },
    )


def manager_reply(client, org, request, *, revision=1, ack=True, decision="approve"):
    return client.post(
        f"{changes_url(org)}/{request}/manager-decision",
        headers=HEADERS,
        json={
            "decision": decision,
            "revision": revision,
            "acknowledge_warnings": ack,
        },
    )


def setup_change(client, draft, *, swap=False):
    org, members, roster = draft
    owner, source_user, target = (members[role] for role in ("owner", "employee", "manager"))
    authenticate(client, owner)
    source = add_for_publication(client, roster, source_user)
    target_shift = add_for_publication(client, roster, target) if swap else None
    original = publish(client, roster, ack=True).json()
    authenticate(client, source_user)
    response = propose_change(client, org, source["id"], target[0], "swap" if swap else "cover")
    assert response.status_code == 201
    row = response.json()
    assert row["status"] == "pending_target" and row["target_snapshot"] is None
    return row, original, source, target_shift


@pytest.mark.parametrize("swap", [False, True])
def test_shift_change_consent_exchange_and_audit(client, draft, swap):
    org, members, roster = draft
    row, original, source, target_shift = setup_change(client, draft, swap=swap)
    request_id = row["id"]
    base = changes_url(org)
    assert client.get(base, params={"direction": "outgoing"}).json() == [row]
    assert client.get(base, params={"direction": "incoming"}).json() == []
    assert propose_change(client, org, source["id"], members["manager"][0]).status_code == 409
    assert target_reply(client, org, request_id).status_code == 404
    assert manager_reply(client, org, request_id).status_code == 403

    authenticate(client, members["owner"])
    assert client.get(f"{base}/management").json() == []
    assert manager_reply(client, org, request_id).status_code == 409
    assert client.get(roster).json() == original

    authenticate(client, members["manager"])
    assert client.get(base, params={"direction": "incoming"}).json() == [row]
    if swap:
        assert target_reply(client, org, request_id, source["id"]).status_code == 404
        assert target_reply(client, org, request_id).status_code == 422
    accepted = target_reply(client, org, request_id, target_shift["id"] if target_shift else None)
    assert accepted.status_code == 200 and accepted.json()["status"] == "pending_manager"
    assert accepted.json()["target_accepted_at"]
    assert target_reply(client, org, request_id).status_code == 409
    assert manager_reply(client, org, request_id).status_code == 403

    authenticate(client, members["owner"])
    assert client.get(roster).json() == original
    review = client.get(f"{base}/{request_id}/review").json()
    assert review["conflicts"] == []
    assert review["availability"] == ["not_submitted"] * (2 if swap else 1)
    assert manager_reply(client, org, request_id, revision=2).status_code == 409
    assert manager_reply(client, org, request_id, ack=False).status_code == 409
    approved = manager_reply(client, org, request_id)
    assert approved.status_code == 200 and approved.json()["status"] == "approved"
    final = client.get(roster).json()
    assert final["revision"] == (3 if swap else 2) == approved.json()["approved_revision"]
    for key in ("publisher_email", "published_at", "published_by_user_id"):
        assert final[key] == original[key]
    after = {item["id"]: item for item in final["shifts"]}
    assert after[source["id"]] == {
        **source,
        "assigned_user_id": str(members["manager"][0]),
        "assigned_email": row["target_email"],
        "availability": None,
    }
    if target_shift:
        assert after[target_shift["id"]] == {
            **target_shift,
            "assigned_user_id": str(members["employee"][0]),
            "assigned_email": row["requester_email"],
            "availability": None,
        }
    audit = client.get(f"{roster}/amendments").json()
    assert len(audit) == (2 if swap else 1)
    assert all(item["action"] == "update" and request_id in item["reason"] for item in audit)
    assert manager_reply(client, org, request_id).status_code == 409
    assert client.get(f"{roster}/amendments").json() == audit
    assert personal_history(client, org)["history"] == []

    authenticate(client, members["employee"])
    employee = personal_history(client, org)
    assert [item["id"] for item in employee["shifts"]] == (
        [target_shift["id"]] if target_shift else []
    )
    assert len(employee["history"]) == (2 if swap else 1)
    assert all((item["before"] is None) != (item["after"] is None) for item in employee["history"])


def test_shift_changes_privacy_and_terminal_states(client, draft, test_connection):
    org, members, roster = draft
    row, original, source, _ = setup_change(client, draft)
    base = changes_url(org)
    with Session(test_connection, join_transaction_mode="create_savepoint") as db:
        _, outsider = seed_org(db, "owner")
        db.commit()

    client.cookies.clear()
    assert client.get(f"{base}/{row['id']}").status_code == 401
    authenticate(client, outsider["owner"])
    assert client.get(f"{base}/{row['id']}").status_code == 404
    assert client.get(f"{base}/colleagues").status_code == 404
    authenticate(client, members["employee"])
    assert propose_change(client, org, source["id"], outsider["owner"][0]).status_code == 422
    assert client.get(f"{base}/management").status_code == 403
    assert client.post(base, json={}, headers={"Origin": HEADERS["Origin"]}).status_code == 403
    assert (
        client.post(f"{base}/{row['id']}/withdraw", headers=HEADERS).json()["status"] == "withdrawn"
    )
    assert client.post(f"{base}/{row['id']}/withdraw", headers=HEADERS).status_code == 409

    row = propose_change(client, org, source["id"], members["manager"][0]).json()
    authenticate(client, members["manager"])
    assert propose_change(client, org, source["id"], members["employee"][0]).status_code == 404
    assert target_reply(client, org, row["id"], decision="decline").json()["status"] == "declined"
    assert target_reply(client, org, row["id"]).status_code == 409
    authenticate(client, members["employee"])
    row = propose_change(client, org, source["id"], members["manager"][0]).json()
    authenticate(client, members["manager"])
    assert target_reply(client, org, row["id"]).status_code == 200
    authenticate(client, members["owner"])
    declined = manager_reply(client, org, row["id"], decision="decline")
    assert declined.status_code == 200 and declined.json()["status"] == "declined"
    assert manager_reply(client, org, row["id"]).status_code == 409
    assert client.get(roster).json() == original


@pytest.mark.parametrize("blocker", ["overlap", "time_off"])
def test_shift_change_conflicts_are_hard_errors(client, draft, blocker):
    org, members, roster = draft
    source = add_for_publication(client, roster, members["employee"])
    if blocker == "overlap":
        add_for_publication(client, roster, members["manager"])
    else:
        authenticate(client, members["manager"])
        off = request_off(client, org).json()["id"]
        authenticate(client, members["owner"])
        assert decide_off(client, org, off).status_code == 200
    original = publish(client, roster, ack=True).json()
    authenticate(client, members["employee"])
    row = propose_change(client, org, source["id"], members["manager"][0]).json()
    authenticate(client, members["manager"])
    assert target_reply(client, org, row["id"]).status_code == 200
    authenticate(client, members["owner"])
    error = "overlapping shift" if blocker == "overlap" else "approved time off"
    assert error in client.get(f"{changes_url(org)}/{row['id']}/review").json()["conflicts"][0]
    response = manager_reply(client, org, row["id"])
    assert response.status_code == 409 and error in response.json()["detail"]
    assert client.get(roster).json() == original
    assert client.get(f"{roster}/amendments").json() == []


def test_shift_change_rollback_and_stale_amendment(client, draft, test_connection):
    org, members, roster = draft
    row, original, source, target_shift = setup_change(client, draft, swap=True)
    authenticate(client, members["manager"])
    assert target_reply(client, org, row["id"], target_shift["id"]).status_code == 200
    authenticate(client, members["owner"])

    def fail_audit(conn, cursor, statement, params, context, executemany):
        if statement.startswith("INSERT INTO roster_amendments"):
            raise SQLAlchemyError("Synthetic audit failure")

    event.listen(test_connection, "before_cursor_execute", fail_audit)
    try:
        assert manager_reply(client, org, row["id"]).status_code == 500
    finally:
        event.remove(test_connection, "before_cursor_execute", fail_audit)
    assert client.get(roster).json() == original
    assert client.get(f"{roster}/amendments").json() == []
    assert client.get(f"{changes_url(org)}/{row['id']}").json()["status"] == "pending_manager"
    change = amend_roster(
        client,
        roster,
        "update",
        1,
        shift_id=source["id"],
        shift=shift_for(members["employee"], "09:00", "13:00"),
        acknowledge_warnings=True,
    )
    assert change.status_code == 201
    assert manager_reply(client, org, row["id"]).status_code == 409
    assert client.get(f"{changes_url(org)}/{row['id']}").json()["status"] == "stale"
    assert len(client.get(f"{roster}/amendments").json()) == 1


@pytest.mark.parametrize("competing_amendment", [False, True])
def test_shift_change_serializes_concurrent_writes(committed_draft, competing_amendment):
    members, roster, source = committed_draft
    org = UUID(roster.split("/")[3])
    with TestClient(app, base_url="https://testserver") as client:
        authenticate(client, members["owner"])
        assert publish(client, roster, ack=True).status_code == 200
        authenticate(client, members["employee"])
        row = propose_change(client, org, source["id"], members["manager"][0]).json()
        authenticate(client, members["manager"])
        assert target_reply(client, org, row["id"]).status_code == 200

    barrier = Barrier(2)

    def run(amendment):
        with TestClient(app, base_url="https://testserver") as client:
            authenticate(client, members["owner"])
            barrier.wait(timeout=5)
            if amendment:
                return amend_roster(client, roster, "remove", shift_id=source["id"])
            return manager_reply(client, org, row["id"])

    with ThreadPoolExecutor(max_workers=2) as pool:
        approval = pool.submit(run, False)
        rival = pool.submit(run, competing_amendment)
        statuses = sorted(
            [approval.result(timeout=10).status_code, rival.result(timeout=10).status_code]
        )
    assert statuses == ([201, 409] if competing_amendment and statuses[0] == 201 else [200, 409])
    with TestClient(app, base_url="https://testserver") as client:
        authenticate(client, members["owner"])
        assert client.get(roster).json()["revision"] == 2
        assert len(client.get(f"{roster}/amendments").json()) == 1


def test_manager_approves_two_employees_and_cannot_reserve_a_counterpart_twice(
    client,
    draft,
    test_connection,
):
    org, members, roster = draft
    with Session(test_connection, join_transaction_mode="create_savepoint") as db:
        colleague = User(email=f"colleague-{uuid4().hex}@example.com", password_hash=DUMMY_HASH)
        db.add(colleague)
        db.flush()
        db.add(Membership(organisation_id=org, user_id=colleague.id, role="employee"))
        colleague_account = (colleague.id, create_session(db, colleague, 60))
        db.commit()

    source = add_for_publication(client, roster, members["employee"])
    counterpart = add_for_publication(client, roster, colleague_account)
    assert publish(client, roster, ack=True).status_code == 200
    authenticate(client, members["employee"])
    request = propose_change(client, org, source["id"], colleague_account[0], "swap").json()
    authenticate(client, colleague_account)
    competing = propose_change(client, org, counterpart["id"], members["employee"][0]).json()
    assert target_reply(client, org, request["id"], counterpart["id"]).status_code == 409
    assert (
        client.post(f"{changes_url(org)}/{competing['id']}/withdraw", headers=HEADERS).status_code
        == 200
    )
    assert target_reply(client, org, request["id"], counterpart["id"]).status_code == 200
    assert propose_change(client, org, counterpart["id"], members["employee"][0]).status_code == 409
    authenticate(client, members["manager"])
    assert client.get(f"{changes_url(org)}/{request['id']}/review").json()["can_decide"]
    assert manager_reply(client, org, request["id"]).json()["status"] == "approved"


def test_manager_requester_cannot_approve_their_own_change(client, draft):
    org, members, roster = draft
    shift = add_for_publication(client, roster, members["manager"])
    assert publish(client, roster, ack=True).status_code == 200
    authenticate(client, members["manager"])
    row = propose_change(client, org, shift["id"], members["employee"][0]).json()
    authenticate(client, members["employee"])
    assert target_reply(client, org, row["id"]).status_code == 200
    authenticate(client, members["manager"])
    assert not client.get(f"{changes_url(org)}/{row['id']}/review").json()["can_decide"]
    assert manager_reply(client, org, row["id"]).status_code == 403
    authenticate(client, members["owner"])
    assert manager_reply(client, org, row["id"]).status_code == 200
