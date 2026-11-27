from concurrent.futures import ThreadPoolExecutor
from datetime import UTC, date, datetime
from threading import Barrier, Event
from uuid import UUID, uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, event, func, select, update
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
    "status,stamp",
    [("published", None), ("draft", datetime(2030, 1, 7, tzinfo=UTC)), ("other", None)],
)
def test_database_rejects_inconsistent_publication_metadata(draft, test_connection, status, stamp):
    _, _, path = draft
    with pytest.raises(IntegrityError) as error, test_connection.begin_nested():
        test_connection.execute(
            update(WeeklyRoster)
            .where(WeeklyRoster.id == UUID(path.rsplit("/", 1)[1]))
            .values(status=status, published_at=stamp)
        )
    assert error.value.orig.diag.constraint_name == "ck_rosters_publication"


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
