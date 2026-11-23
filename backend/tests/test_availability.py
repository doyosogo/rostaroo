from concurrent.futures import ThreadPoolExecutor
from threading import Barrier
from uuid import uuid4

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import delete, event, func, select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.api.security import cookie_name
from app.db.session import get_db
from app.main import app
from app.models import AvailabilityInterval, Membership, Organisation, User, WeeklyAvailability
from app.services.auth import DUMMY_HASH, create_session

ORIGIN = "http://127.0.0.1:5173"
HEADERS = {"Origin": ORIGIN, "X-Rostaroo-CSRF": "1"}
UNSUBMITTED = {"timezone": "Australia/Adelaide", "updated_at": None, "days": None}


def week(*intervals):
    return {
        "days": [
            {
                "weekday": day,
                "intervals": [{"start": start, "end": end} for start, end in intervals]
                if day == 1
                else [],
            }
            for day in range(1, 8)
        ]
    }


def own(organisation_id):
    return f"/api/organisations/{organisation_id}/availability/me"


def team(organisation_id):
    return f"/api/organisations/{organisation_id}/availability/team"


def create_org(db):
    org = Organisation(name="Example Cafe", suburb="Adelaide", state="SA")
    db.add(org)
    db.flush()
    return org.id


def create_member(db, org_id, role):
    user = User(email=f"{role}-{uuid4().hex}@example.com", password_hash=DUMMY_HASH)
    db.add(user)
    db.flush()
    db.add(Membership(organisation_id=org_id, user_id=user.id, role=role))
    return user.id, create_session(db, user, 60)


def switch_to(client, token):
    client.cookies.clear()
    client.cookies.set(cookie_name(), token)


@pytest.fixture
def organisation(test_connection):
    with Session(test_connection, join_transaction_mode="create_savepoint") as db:
        org_id = create_org(db)
        members = {
            role: create_member(db, org_id, role) for role in ["owner", "manager", "employee"]
        }
        db.commit()
    return org_id, members


@pytest.fixture
def employee(client, organisation):
    org_id, members = organisation
    switch_to(client, members["employee"][1])
    return org_id


def test_authentication_and_csrf(client, organisation):
    org_id, members = organisation
    assert client.get(own(org_id)).status_code == 401
    assert client.get(team(org_id)).status_code == 401
    assert client.put(own(org_id), json=week(), headers=HEADERS).status_code == 401
    switch_to(client, members["employee"][1])
    for headers in [{}, {"Origin": ORIGIN}, {**HEADERS, "Origin": "https://example.invalid"}]:
        assert client.put(own(org_id), json=week(), headers=headers).status_code == 403
    preflight = client.options(
        own(org_id),
        headers={
            "Origin": ORIGIN,
            "Access-Control-Request-Method": "PUT",
            "Access-Control-Request-Headers": "content-type,x-rostaroo-csrf",
        },
    )
    assert preflight.status_code == 200
    assert preflight.headers["access-control-allow-origin"] == ORIGIN
    assert client.get(own(org_id)).json() == UNSUBMITTED


def test_employee_saves_reads_and_resubmits_week(client, employee, test_connection):
    url = own(employee)
    assert client.get(url).json() == UNSUBMITTED
    submitted = week(("17:00", "24:00"), ("00:00", "09:00"), ("09:00", "14:00"))
    saved = client.put(url, json=submitted, headers=HEADERS)
    assert saved.status_code == 200
    assert saved.headers["cache-control"] == "no-store"
    assert (
        saved.json()["days"]
        == week(("00:00", "09:00"), ("09:00", "14:00"), ("17:00", "24:00"))["days"]
    )
    assert saved.json()["timezone"] == "Australia/Adelaide"
    assert saved.json()["updated_at"].endswith("Z")
    assert client.get(url).json() == saved.json()

    first_id = test_connection.scalar(
        select(WeeklyAvailability.id).where(WeeklyAvailability.organisation_id == employee)
    )
    replacement = client.put(url, json=week(), headers=HEADERS)
    assert replacement.status_code == 200
    assert replacement.json()["days"] == week()["days"]
    assert client.get(url).json() == replacement.json()
    assert test_connection.scalars(
        select(WeeklyAvailability.id).where(WeeklyAvailability.organisation_id == employee)
    ).all() == [first_id]
    assert (
        test_connection.scalar(
            select(func.count())
            .select_from(AvailabilityInterval)
            .where(AvailabilityInterval.template_id == first_id)
        )
        == 0
    )


@pytest.mark.parametrize(
    "intervals",
    [
        [("08:00", "12:00"), ("09:00", "10:00")],
        [("09:00", "12:00"), ("09:00", "12:00")],
        [("17:00", "10:00")],
        [("09:00", "09:00")],
        [("24:00", "24:00")],
        [("23:00", "24:01")],
        [("09:60", "12:00")],
        [("9:00", "12:00")],
        [("09:00\n", "12:00")],
    ],
)
def test_invalid_intervals_leave_saved_week_intact(client, employee, intervals):
    url = own(employee)
    saved = client.put(url, json=week(("09:00", "14:00")), headers=HEADERS).json()
    assert client.put(url, json=week(*intervals), headers=HEADERS).status_code == 422
    assert client.get(url).json() == saved


@pytest.mark.parametrize("weekday", [0, 8, "1", True, 2])
def test_invalid_or_duplicate_weekday(client, employee, weekday):
    payload = week()
    payload["days"][0]["weekday"] = weekday
    assert client.put(own(employee), json=payload, headers=HEADERS).status_code == 422


def test_complete_week_required_and_user_override_rejected(client, employee):
    payload = week()
    assert (
        client.put(own(employee), json={"days": payload["days"][:-1]}, headers=HEADERS).status_code
        == 422
    )
    assert (
        client.put(
            own(employee), json={**payload, "user_id": str(uuid4())}, headers=HEADERS
        ).status_code
        == 422
    )


def test_permissions_and_member_independence(client, organisation, test_connection):
    org_id, members = organisation
    with Session(test_connection, join_transaction_mode="create_savepoint") as db:
        other_employee, second_token = create_member(db, org_id, "employee")
        other_org = create_org(db)
        _, outsider_token = create_member(db, other_org, "owner")
        db.commit()

    employee_id, employee_token = members["employee"]
    switch_to(client, employee_token)
    first = week(("09:00", "14:00"))
    second = week(("17:00", "22:00"))
    assert client.put(own(org_id), json=first, headers=HEADERS).status_code == 200
    assert client.get(team(org_id)).status_code == 403
    # The API exposes only /me for individual reads and writes.
    private_path = f"/api/organisations/{org_id}/availability/{other_employee}"
    assert client.get(private_path).status_code == 404
    assert client.put(private_path, headers=HEADERS, json=second).status_code == 404
    assert client.get(own(other_org)).status_code == 404
    assert client.put(own(other_org), json=second, headers=HEADERS).status_code == 404

    switch_to(client, second_token)
    assert client.get(own(org_id)).json() == UNSUBMITTED
    assert client.put(own(org_id), json=second, headers=HEADERS).status_code == 200

    switch_to(client, employee_token)
    assert client.get(own(org_id)).json()["days"] == first["days"]
    for role in ["owner", "manager"]:
        switch_to(client, members[role][1])
        response = client.get(team(org_id))
        assert response.status_code == 200
        rows = {row["id"]: row for row in response.json()}
        assert set(rows) == {str(member[0]) for member in members.values()} | {str(other_employee)}
        assert rows[str(employee_id)]["availability"]["days"] == first["days"]
        assert rows[str(other_employee)]["availability"]["days"] == second["days"]
        assert rows[str(members[role][0])]["availability"] == UNSUBMITTED
        assert rows[str(members[role][0])]["role"] == role
        assert set(rows[str(employee_id)]) == {"id", "email", "role", "availability"}
        assert client.put(own(org_id), json=week(), headers=HEADERS).status_code == 200

    switch_to(client, outsider_token)
    assert client.get(team(org_id)).status_code == 404


@pytest.mark.parametrize(
    "weekday,start,end", [(1, 570, 700), (1, 540, 600), (0, 450, 510), (7, -1, 60), (7, 1400, 1441)]
)
def test_database_rejects_invalid_or_overlapping_intervals(
    client, employee, test_connection, weekday, start, end
):
    assert (
        client.put(own(employee), json=week(("09:00", "14:00")), headers=HEADERS).status_code == 200
    )
    template_id = test_connection.scalar(
        select(WeeklyAvailability.id).where(WeeklyAvailability.organisation_id == employee)
    )
    with pytest.raises(IntegrityError), test_connection.begin_nested():
        test_connection.execute(
            AvailabilityInterval.__table__.insert().values(
                template_id=template_id, weekday=weekday, start_minute=start, end_minute=end
            )
        )


def test_database_write_error_rolls_back_replacement(client, employee, test_connection):
    url = own(employee)
    saved = client.put(url, json=week(("09:00", "14:00")), headers=HEADERS).json()

    def fail_interval_insert(conn, cursor, statement, parameters, context, executemany):
        if statement.startswith("INSERT INTO availability_intervals"):
            raise SQLAlchemyError("Synthetic database failure")

    event.listen(test_connection, "before_cursor_execute", fail_interval_insert)
    try:
        response = client.put(url, json=week(("15:00", "20:00")), headers=HEADERS)
        assert response.status_code == 500
        assert "Synthetic" not in response.text
    finally:
        event.remove(test_connection, "before_cursor_execute", fail_interval_insert)
    assert client.get(url).json() == saved


def test_concurrent_first_saves_produce_one_complete_template(test_engine):
    def isolated_db():
        with Session(test_engine, expire_on_commit=False) as session:
            yield session

    with Session(test_engine) as db:
        org_id = create_org(db)
        user_id, token = create_member(db, org_id, "employee")
        db.commit()

    app.dependency_overrides[get_db] = isolated_db
    try:
        first = week(("06:00", "08:00"), ("09:00", "12:00"))
        second = week(("09:00", "22:00"))
        second["days"][6]["intervals"] = [{"start": "23:00", "end": "24:00"}]
        start = Barrier(2)

        def save(payload):
            with TestClient(app, base_url="https://testserver") as client:
                switch_to(client, token)
                start.wait(timeout=5)
                return client.put(own(org_id), json=payload, headers=HEADERS)

        with ThreadPoolExecutor(max_workers=2) as workers:
            jobs = [workers.submit(save, payload) for payload in [first, second]]
            responses = [job.result(timeout=10) for job in jobs]
        assert [response.status_code for response in responses] == [200, 200]
        assert [response.json()["days"] for response in responses] == [
            first["days"],
            second["days"],
        ]

        with TestClient(app, base_url="https://testserver") as client:
            switch_to(client, token)
            assert client.get(own(org_id)).json()["days"] in [first["days"], second["days"]]
        with test_engine.connect() as connection:
            assert (
                connection.scalar(
                    select(func.count())
                    .select_from(WeeklyAvailability)
                    .where(WeeklyAvailability.organisation_id == org_id)
                )
                == 1
            )
    finally:
        app.dependency_overrides.pop(get_db)
        with test_engine.begin() as connection:
            connection.execute(delete(Organisation).where(Organisation.id == org_id))
            connection.execute(delete(User).where(User.id == user_id))
