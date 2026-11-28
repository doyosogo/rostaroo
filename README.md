# Rostaroo

Rostaroo is a workforce management application for Australian hospitality, starting with cafés, restaurants and small businesses in Adelaide, South Australia. Owners and managers will be able to organise their teams and publish weekly rosters. Employees will be able to see upcoming shifts and manage their availability and requests.

## Milestone 09 · Shift cover and swaps

Owners can register, create an organisation and manage their team. Owners and managers can see the team directory and issue or revoke invitations within their permissions. Invited employees and managers can sign in with the invited email, accept a one-time code and see their organisation membership. The health endpoint still runs without PostgreSQL.

Every organisation member can save recurring weekly availability. Owners and managers can view their team's availability and build a date-specific weekly draft roster. They can add, edit and delete shifts, see availability warnings and resolve assignment overlaps. Owners and managers can publish reviewed drafts, and members can read their own published shifts. Members can also request full-day time off, and authorised reviewers can decide requests. Owners and managers can make reasoned amendments to published rosters. Members can view changes that affect their own shifts. Members can request shift cover or direct swaps, with colleague consent and manager approval. Notifications, payroll, time tracking and staff removal are future work.

## Stack and layout

| Area | Tools |
| --- | --- |
| Frontend | React, TypeScript, Vite, Tailwind CSS, Vitest, ESLint and Prettier |
| Backend | Python, FastAPI, Uvicorn, SQLAlchemy, Alembic, Psycopg, Pytest and Ruff |
| Local database | PostgreSQL and Docker Compose |

```text
rostaroo/
├── AGENTS.md
├── README.md
├── .gitignore
├── .env.example
├── compose.yaml
├── frontend/
│   └── src/                 # Account, team and draft roster workflows, API client and tests
└── backend/
    ├── app/
    │   ├── api/             # HTTP routes
    │   ├── core/            # Environment settings
    │   ├── db/              # Database URL and SQLAlchemy base
    │   ├── models/          # Account, membership, availability and roster models
    │   └── services/        # Authentication and roster availability assessment
    ├── migrations/          # Alembic environment and schema revisions
    └── tests/               # API tests
```

## Local setup

You need Git, Node.js 22.13+ in the 22.x line or Node.js 24.x with npm, and Python 3.12. To run PostgreSQL, also have Docker Engine running in an Apple Silicon-compatible Linux VM and the Docker Compose v2 CLI available. The Docker Official PostgreSQL image supports ARM64.

From the repository root, install the frontend and backend dependencies.

```sh
(cd frontend && npm ci)
python3.12 -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements-dev.txt
```

### Run the frontend

```sh
cd frontend
npm run dev
```

Open http://127.0.0.1:5173 to register or log in. The dev server uses a fixed port so it stays aligned with the API's default CORS origins.

### Run the API

In a separate terminal, from the repository root:

```sh
cd backend
.venv/bin/python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000
```

From another terminal:

```sh
curl --fail --silent --show-error http://127.0.0.1:8000/api/health
```

Expected response is `{"status":"ok"}`. Interactive API docs are at http://127.0.0.1:8000/docs. The health route and its tests run without PostgreSQL or a local environment file. To use registration, login and organisations, start PostgreSQL and apply the migrations first.

### Configure and run PostgreSQL

From the repository root, create `.env` from the example if you have not already done so.

```sh
cp -n .env.example .env
docker compose config --quiet
docker compose up -d --wait db
docker compose ps db
(cd backend && .venv/bin/alembic upgrade head && .venv/bin/alembic current)
```

`.env` is ignored by Git. Use the example values only for local development. Compose and FastAPI both read the root file. Shell environment values take precedence in each process.

| Variable | Purpose |
| --- | --- |
| `POSTGRES_DB`, `POSTGRES_USER`, `POSTGRES_PASSWORD` | Initialise a new PostgreSQL volume and configure the backend's connection |
| `POSTGRES_PORT` | Published localhost port, defaulting to `55432`. Change it if another project uses that port |
| `CORS_ORIGINS` | Exact frontend origins as a JSON array. Defaults to `["http://127.0.0.1:5173","http://localhost:5173"]` |
| `SESSION_COOKIE_SECURE` | Defaults to `false` for local HTTP. Use `true` with HTTPS and explicitly configured HTTPS origins |
| `SESSION_TTL_MINUTES` | Fixed session lifetime. Default `480`, allowed range `5` to `720` |
| `VITE_API_ORIGIN` | Optional public API origin in ignored `frontend/.env.local`. Localhost defaults to port `8000` on the same hostname as the frontend. Other hosts default to same-origin API paths |

The database is published on `127.0.0.1` and stores data in the `postgres_data` named volume. Compose reports health using `pg_isready`. Initialisation variables apply when the volume is first created. Editing them later requires coordinating changes with the database inside the existing volume.

Use `docker compose stop db` to stop PostgreSQL and keep the data. Revision `0001_accounts` creates the account schema. Revision `0002_invitations` adds the invitations table and preserves existing accounts and memberships. Revision `0003_availability` adds the recurring availability tables and enables the PostgreSQL `btree_gist` extension. Revision `0004_draft_rosters` adds the draft roster and shift tables using the existing `btree_gist` extension. Revision `0005_roster_publication` widens the status column, adds UTC `published_at` and a publisher user foreign key, and requires both publication fields only for published rows. It preserves existing drafts and assignments. Revision `0006_time_off` adds the time-off request table and its constraints. Revision `0007_roster_amendments` adds published revision metadata and the amendment audit table. Existing published rosters start at revision 1 and drafts remain at revision 0. Revision `0008_shift_change_requests` adds the consent and decision history and makes the shift overlap check deferrable for atomic swaps. Use `alembic upgrade head` to apply pending revisions. From `backend/`, run `.venv/bin/alembic check` to compare the live schema with the SQLAlchemy models. Downgrading revisions can remove their data. The publication migration refuses to downgrade once published rosters exist.

### Verify the live database from Terminal 2

After starting the local Docker engine, run the PostgreSQL setup commands above from the repository root. The `ps` output should show `db` as healthy. Then run the following from the same root to verify the application's SQLAlchemy connection and Alembic's live database access:

```sh
(
  cd backend &&
  .venv/bin/python - <<'PY'
from sqlalchemy import create_engine, text
from app.db.config import get_database_url

try:
    engine = create_engine(get_database_url())
    try:
        with engine.connect() as connection:
            if connection.execute(text("SELECT 1")).scalar_one() != 1:
                raise RuntimeError("Unexpected query result")
    finally:
        engine.dispose()
except Exception:
    raise SystemExit("Database connectivity check failed. Check the service and local configuration.")

print("PostgreSQL SELECT 1 passed")
PY
) &&
(
  cd backend &&
  if .venv/bin/alembic current >/dev/null 2>&1; then
    printf '%s\n' 'Alembic live database check passed'
  else
    printf '%s\n' 'Alembic live database check failed' >&2
    exit 1
  fi
)
```

`alembic current` checks the database's revision state without applying migrations. Expect revision `0008_shift_change_requests (head)` when you run `alembic current` without output redirection.

## Authentication and organisation access

| Endpoint | Behaviour |
| --- | --- |
| `POST /api/auth/register` | Normalises the email, validates a 15–128-character password and creates an account with an Argon2id hash |
| `POST /api/auth/login` | Verifies credentials and sets an opaque session cookie |
| `GET /api/auth/me` | Returns the signed-in user's ID and email |
| `POST /api/auth/logout` | Revokes the presented session in PostgreSQL and clears the cookie |
| `POST /api/organisations` | Creates a business with a name, suburb and Australian state or territory, and adds the creator as owner |
| `GET /api/organisations` | Lists organisations for the signed-in user's memberships |
| `GET /api/organisations/{id}` | Returns organisation details and the caller's role when the caller is a member |

The cookie is host-only, HttpOnly and SameSite=Lax. HTTPS mode adds Secure and uses the `__Host-` prefix. The browser holds the random token and PostgreSQL holds its SHA-256 digest and expiry. The server checks expiry on each authenticated request. A fresh login replaces the presented session, and logout revokes that session immediately for subsequent requests. The frontend uses credentialed fetch and keeps no authentication tokens in local storage. For local testing, use the same host spelling across frontend and backend.

Mutating routes (POST, PUT and DELETE) require both a browser `Origin` exactly matching the configured allowlist and the `X-Rostaroo-CSRF: 1` header. This header causes a browser to preflight cross-origin calls. CORS only grants credentialed calls from allowed origins. The API checks both headers before mutation, including at login and registration. The header is a marker and contains no credential. TLS and a same-site frontend and API are expected for an HTTPS deployment.

### Database schema

- `users` stores UUIDs, unique normalised emails and Argon2id password hashes.
- `organisations` stores UUIDs, names, suburbs and Australian state or territory codes.
- `organisation_memberships` links users to organisations with a composite primary key and a constrained `owner`, `manager` or `employee` role.
- `auth_sessions` links users to unique token digests and uses indexes for user and expiry lookups.
- `organisation_invitations` links an organisation and creator to an invited email and role. It stores a unique code digest, expiry and acceptance or revocation timestamp.

PostgreSQL stores timestamps as timezone-aware instants.

Onboarding locks the user row before checking whether the user already belongs to an organisation. It writes the organisation and owner membership in one transaction. Organisation lookups always filter by caller membership. A missing or inaccessible organisation returns 404. The schema supports multiple members per organisation. Self-service creation and invitation acceptance allow one organisation per user and use the same user-row lock.

## Team management and invitations

| Role | Permissions |
| --- | --- |
| Owner | See all team members. Create, list and revoke pending employee or manager invitations. |
| Manager | See all team members. Create, list and revoke pending employee invitations for the organisation. |
| Employee | See their own organisation membership. |

| Endpoint | Behaviour |
| --- | --- |
| `GET /api/organisations/{id}/members` | List member emails and roles for owners and managers |
| `POST /api/organisations/{id}/invitations` | Create an invitation from an email and role. The response contains its usable code once |
| `GET /api/organisations/{id}/invitations` | List pending invitations permitted for the caller's role, with expiry dates |
| `POST /api/organisations/{id}/invitations/{invitation_id}/revoke` | Revoke a permitted pending invitation |
| `POST /api/invitations/accept` | Consume a code supplied in the JSON body. The signed-in email must match the invitee |
| `GET /api/organisations` | Retrieve the caller's memberships and current roles |

The server checks membership and role for the requested organisation. An invitation is pending until it is accepted, revoked or reaches its seven-day expiry. An organisation can have one pending invitation per normalised email and cannot invite an existing member. Separate organisations can invite the same address, but the first accepted membership prevents a second join. Acceptance adds the membership and records the redemption in one transaction.

Rostaroo uses 256 random bits for each code and stores only its SHA-256 digest. Codes travel in JSON and the creation response is marked `Cache-Control: no-store`. Codes are shown in the creation view and stay in memory until that view closes or the code is replaced or revoked. Copying places the code on the device clipboard. If a code is lost before it is shared, revoke the pending invitation and issue a fresh one.

### Local invitation walkthrough

1. Apply the migration and start the frontend and API using the commands above.
2. Register with a synthetic `example.com` account and create an organisation.
3. Open **Manage team**, enter a second synthetic email, choose **Employee**, and select **Create invitation**. Copy the code.
4. Open the frontend in another browser profile or private window. Register or log in using the invited email and enter the code under **Join a team**.
5. Verify that the employee sees the organisation and their own role. In the owner window, reopen **Manage team** to refresh the directory and check that the employee appears and the invitation is gone.
6. To test revocation, issue an invitation to another synthetic email, revoke it and try to accept its code using that account.

There is no email delivery. Share codes privately with the intended recipient. Matching the registered address and requiring the code reduces unauthorised redemption, while the address itself remains unverified. Keep this milestone in trusted local development. Email verification, password recovery, rate limiting and automatic cleanup of expired invitation or session rows are future work. Duplicate registration reveals that an address is registered. Role changes, owner transfers and member removal are outside this milestone.

## Weekly availability

Availability repeats each week until the member updates it. It represents the hours they can work and can inform future roster scheduling. Roster managers use this information when choosing shift hours. Each assignment is created separately.

| Endpoint | Behaviour |
| --- | --- |
| `GET /api/organisations/{id}/availability/me` | Read the signed-in member's availability |
| `PUT /api/organisations/{id}/availability/me` | Replace the signed-in member's complete week |
| `GET /api/organisations/{id}/availability/team` | List members by email and role with their availability, for owners and managers |

The `/me` routes use the user ID from the session. All members can edit their own week, and the team endpoint only reads data for the requested organisation. PUT requires the trusted origin and the existing CSRF marker. Concurrent saves for one member are serialised by locking their membership row. Each successful save replaces the entire week, and the last committed one wins.

A row in `weekly_availability` references one organisation membership through its composite key. This row marks a submitted week, even if it has no intervals. Child rows in `availability_intervals` use ISO weekday and minute offsets. They store recurring **Australia/Adelaide** wall-clock times, while creation and update timestamps record UTC instants. Date-specific conversion and daylight-saving decisions belong to future scheduling.

A complete PUT request includes weekdays 1 (Monday) through 7 (Sunday), each exactly once. Intervals use zero-padded `HH:MM`. Starts range from `00:00` to `23:59`. Ends must be later on the same day and may be `24:00`. Split overnight hours into two days. Adjacent intervals are allowed. Overlaps, duplicates and invalid boundaries are rejected by the API and protected by PostgreSQL checks and a range exclusion constraint. The migration role must be able to install `btree_gist` if it is absent.

Example PUT body:

```json
{
  "days": [
    {"weekday": 1, "intervals": [{"start": "09:00", "end": "14:00"}, {"start": "17:00", "end": "24:00"}]},
    {"weekday": 2, "intervals": [{"start": "00:00", "end": "01:00"}]},
    {"weekday": 3, "intervals": []},
    {"weekday": 4, "intervals": []},
    {"weekday": 5, "intervals": []},
    {"weekday": 6, "intervals": []},
    {"weekday": 7, "intervals": []}
  ]
}
```

After a save, the response contains the seven days sorted by weekday, sorted intervals, `timezone` and the UTC `updated_at`. For example, this member submitted a week with no available hours:

```json
{
  "timezone": "Australia/Adelaide",
  "updated_at": "2026-01-01T00:00:00Z",
  "days": [
    {"weekday": 1, "intervals": []},
    {"weekday": 2, "intervals": []},
    {"weekday": 3, "intervals": []},
    {"weekday": 4, "intervals": []},
    {"weekday": 5, "intervals": []},
    {"weekday": 6, "intervals": []},
    {"weekday": 7, "intervals": []}
  ]
}
```

A submitted day with `"intervals": []` is explicitly unavailable. An unsubmitted member returns:

```json
{"timezone":"Australia/Adelaide","updated_at":null,"days":null}
```

### Local availability walkthrough

1. Run the PostgreSQL setup and migration commands above and start the API and frontend.
2. Join the organisation using a synthetic employee account. Open **My availability** and confirm the unsubmitted message.
3. Mark Monday available, add two intervals, and save. Refresh and reopen the editor to confirm the hours persist. Try overlapping intervals and confirm they are rejected.
4. Sign in as the owner in a separate browser profile. Open **Team availability**, expand the employee's entry and check that submitted hours and unavailable days are visible. Check that an unsubmitted member has its own status.
5. Confirm an employee can open **My availability** and has no **Team availability** control.

Recurring availability does not account for time off, public holidays, date-specific exceptions or existing scheduled shifts. The feature does not assess awards, employment requirements or payroll. An ordinary member can update only their own preference.

## Weekly rosters and publication

Owners and managers can open **Weekly roster**, select a Monday-to-Sunday week, and create or open its draft. A shift assigns one current organisation member to one date, with an optional note of up to 200 characters. Drafts stay private to organisation owners and managers. Published rosters are read-only through ordinary shift endpoints. Owners and managers can make changes through **Amend roster**. Assigned shifts appear in each member’s **My shifts** view.

| Endpoint | Behaviour |
| --- | --- |
| `GET /api/organisations/{id}/rosters` | List draft and published summaries. Optionally filter by a Monday with `week_start_date=YYYY-MM-DD` |
| `POST /api/organisations/{id}/rosters` | Create the draft for `week_start_date`. Returns 201 for a new draft or 200 with the existing roster in either state |
| `GET /api/organisations/{id}/rosters/{roster_id}` | Retrieve the roster and its ordered shifts. Drafts include current availability status |
| `POST /api/organisations/{id}/rosters/{roster_id}/shifts` | Create an assignment |
| `POST /api/organisations/{id}/rosters/{roster_id}/shifts/availability` | Preview the current availability status for a proposed assignment without saving it |
| `PUT /api/organisations/{id}/rosters/{roster_id}/shifts/{shift_id}` | Replace an assignment's editable fields |
| `DELETE /api/organisations/{id}/rosters/{roster_id}/shifts/{shift_id}` | Delete a draft assignment |
| `POST /api/organisations/{id}/rosters/{roster_id}/publish` | Publish a non-empty draft. Send `acknowledge_warnings: true` when warnings exist. A repeat returns the existing publication with HTTP 200 |
| `GET /api/organisations/{id}/my-shifts?week_start_date=YYYY-MM-DD` | Return only the signed-in member's own published assignments for the selected Monday-start week |

Management routes require an owner or manager of the organisation. My Shifts is available to any authenticated member of that organisation. Its query uses the signed-in user ID and only includes published assignments for that user. A week with no matching assignments returns an empty list, including when there is a draft or the member has no assignments in a published roster. The backend validates the roster and shift IDs within the requested organisation. Cookie authentication, the trusted origin and the existing CSRF header protect writes. During this milestone, a current membership row is the definition of active membership.

### Dates, times and constraints

`weekly_rosters` stores a unique organisation and Monday pair, its creator, status and UTC audit timestamps. `roster_shifts` links to that draft's organisation and week through a composite foreign key, and uses a second composite foreign key for its assigned membership. Carrying both keys on a shift lets PostgreSQL enforce organisation membership and the seven-day date window. A range exclusion constraint prevents overlapping shifts for one member on the same date. Adjacent shifts are accepted. Concurrent create requests use the unique organisation and week constraint, while concurrent edits to the same draft wait on its row lock.

Shift times are Adelaide local wall-clock minutes, like availability. A shift starts and ends within one calendar date. The end must follow the start, and `24:00` is only an ending boundary for that date. Use `00:00` on the next date for a separate shift. Overnight shifts are unsupported as a single assignment. Daylight-saving gaps and repeated hours are treated as wall-clock labels. Rostaroo does not resolve them to instants or calculate elapsed paid hours.

### Advisory availability

The server checks the assigned member's current weekly availability for the shift's weekday. It distinguishes not submitted, unavailable for the day, some or all of the shift outside the available hours, and fully covered. Adjacent availability intervals count as continuous coverage. Draft warnings are recalculated from the current template on roster reload and again at publication. Published calendars show the assignments and publication details. An availability warning allows the save. An overlapping assignment returns HTTP 409 and leaves earlier shifts intact.

### Publication and concurrent edits

Only a draft can transition to published. The API locks the roster row, checks that the draft contains at least one assignment, and rechecks advisory availability. Existing shift foreign keys, dates and overlap constraints continue to apply. The review UI sends the draft's observed `updated_at` as `reviewed_updated_at`, so a shift edit after review requires a fresh review. The API then writes the status, publisher and UTC publication timestamp in one transaction without changing any shifts.

Shift creation, editing and deletion take the same row lock before checking whether writes are allowed. If a shift request was waiting when publication committed, it sees the published status and returns HTTP 409. A publication retry returns the current published roster without changing the original publication metadata. Employees see assignments through one query filtered to their membership and published status.

### Local publication walkthrough

1. Start PostgreSQL, apply the migration with `alembic upgrade head` and start the frontend and API using the commands above.
2. Create a synthetic organisation and invite a synthetic employee. Sign in as the employee and save Monday availability such as 09:00–14:00.
3. Sign in as the owner, open **Weekly roster** and create a draft. Add a Monday shift from 09:00 to 12:00. Reopen that week after refreshing to confirm persistence.
4. Try a second Monday shift from 11:00 to 13:00 for the same member and check the overlap error. Then use **Check availability** for a non-overlapping shift outside the submitted hours and confirm the warning still permits saving.
5. In a separate employee session, open **My shifts** for that week and check that its draft assignments are absent.
6. As the owner or manager, open **Publish roster**, review the whole week and the assigned-shift count, acknowledge any warnings, and choose **Confirm publication**. A published calendar is read-only.
7. In the employee session, choose **Refresh shifts** and check the assigned hours and note. A colleague with no assignments should still see an empty week.

Review a roster carefully before publishing. Published corrections use the amendment workflow. Unpublishing and notification delivery are future work. Rostering checks approved time off. Public holidays, date-specific availability exceptions, payroll and employment awards are outside the app’s scope.

## Full-day time off

Any member can use **My time off** to request an inclusive range of Adelaide calendar dates, see their history and withdraw a pending request. A same-day request covers one full day. Optional request and decision notes are limited to 200 characters. Keep notes operational and avoid medical or sensitive information.

Requests start **Pending**. The only transitions are **Approved**, **Declined** and **Withdrawn** from Pending. Approved and declined decisions are final, and only the requester can withdraw a pending request. Managers can review employee requests. Owners can review employee and manager requests. Nobody can decide their own request, so owners can submit or withdraw but have no reviewer under the current rules.

| Endpoint under `/api/organisations/{id}/time-off` | Purpose |
| --- | --- |
| `POST /me` | Submit `start_date`, `end_date` and optional `employee_note` |
| `GET /me` or `GET /me/{request_id}` | Read the signed-in member’s history or one request |
| `POST /me/{request_id}/withdraw` | Withdraw a pending personal request |
| `GET /` | Review permitted requests. Filter with `status` or use `upcoming=true` for approved requests ending today or later in Adelaide |
| `POST /{request_id}/decision` | Send `status` of `approved` or `declined` and optional `manager_response` |

The table references the requester’s organisation membership and stores UTC audit and resolution timestamps. A PostgreSQL exclusion constraint prevents overlapping inclusive ranges among pending and approved requests for the same member. Declined and withdrawn requests remain visible in history and their dates can be requested again.

### Scheduling conflicts and concurrency

An approval checks both draft and published assignments for every requested date. Any conflict returns HTTP 409 with the affected dates and roster states and leaves the request pending. Remove or reassign conflicting draft shifts and retry. A published-shift conflict requires a manager to correct or remove the shift through an amendment before retrying approval. Time-off approval never changes an existing assignment. Adding or editing a shift on approved time off also returns 409.

Shift writes lock the roster first, preserving the publication guard, and then lock the assignee’s membership. Decisions lock the requester’s membership before locking their request and checking for assignments. The approval query reads existing shifts without acquiring a roster lock, so a shift write and approval cannot pass each other or form a lock cycle. A concurrent draft shift removal can be followed by a fresh approval attempt if the earlier check still saw it.

### Local walkthrough

1. Apply `alembic upgrade head` and start both apps using the commands above.
2. Use a synthetic employee account to submit a date range. Verify it appears as Pending. As an owner or manager, open **Time-off requests**, approve it and verify the employee sees Approved.
3. Try drafting a shift for that employee on an approved date and confirm the conflict. Then submit a new request covering an existing assignment and confirm that approval is blocked.
4. Remove a conflicting draft shift and retry approval. Repeat with a published assignment. Resolve that conflict through a published amendment before retrying approval.
5. Submit another request, decline it as the reviewer, and withdraw a separate pending request as its requester.

Time off does not modify recurring availability. It records date-specific scheduling decisions. Rostaroo does not calculate leave entitlements, public holidays, award compliance, payroll or legally defined employment benefits.

## Published roster amendments

Open a published week in **Weekly roster** and choose **Amend roster**. Select Add, Update or Remove. Update can change the assignee, date, time or note. Enter a reason of 1 to 200 characters, review the before and after assignments, acknowledge any availability warning and confirm. The published revision increases once per successful amendment. The roster stays published, and the original publication time and publisher are retained.

| Endpoint | Purpose |
| --- | --- |
| `POST /api/organisations/{id}/rosters/{roster_id}/amendments` | Apply a published correction. Send `revision`, `action`, `reason`, the `shift_id` for update or remove, the `shift` for add or update, and `acknowledge_warnings` when needed |
| `POST /api/organisations/{id}/rosters/{roster_id}/amendments/availability` | Preview availability for the proposed shift |
| `GET /api/organisations/{id}/rosters/{roster_id}/amendments` | Review the roster's management audit history |
| `GET /api/organisations/{id}/my-shifts?week_start_date=YYYY-MM-DD&include_history=true` | Return the caller’s current published shifts and personal change history for that week |

Management routes require an owner or manager of the organisation. Writes and previews use the existing cookie session and CSRF checks. Hard conflicts include overlaps, invalid times or dates, invalid organisation membership and approved time off. Availability warnings require acknowledgement. An outdated revision returns HTTP 409 and requires the manager to reload and review before trying again.

### Audit and locking

The audit table holds one row per roster revision, with actor, reason, UTC time and minimal before and after snapshots. Snapshots record assignment IDs and scheduling details. The audit event has no foreign key to the live shift, so a removed assignment stays in history. The application exposes no audit edit or delete endpoint. Direct privileged SQL can still alter the history, so it is not tamper-proof. The audit foreign key protects the parent roster from deletion while events exist. Downgrading the migration is blocked while any amendment events exist.

The transaction locks the roster row before comparing revisions, then locks affected memberships in a consistent order. Time-off approval uses the same membership lock. The shift write, audit insert and revision update commit together. The personal schedule with history holds a shared roster lock while reading current assignments and history, so it cannot combine data from opposite sides of one amendment.

Employees see only their side of each affected assignment. A reassignment appears as a removal to the old assignee and an addition to the new assignee. Personal history omits manager reasons, actor identities and other assignees' details. Current and removed personal assignments retain their own date, time and note. Keep shift notes and amendment reasons operational and avoid sensitive details.

### Local verification

1. Start PostgreSQL, run `alembic upgrade head` and start the two apps as above. Use synthetic accounts.
2. Publish a roster with a shift assigned to an employee. In an employee session, confirm the shift in **My shifts**.
3. As a manager, amend the shift’s hours and supply a reason. Check the revision and **Change history**, then refresh the employee view and check the new hours.
4. Reassign or remove the shift. Refresh both employees’ views as applicable to check their personal histories. Try a stale amendment in another manager session or an assignment during approved time off and verify rejection.

There are no automatic notifications. Employees must reopen or refresh Rostaroo to see changes. Managers still need to communicate schedule changes to staff. Approved cover and swap requests use the same amendment audit trail. Rostaroo does not calculate payroll or Australian award compliance.

## Shift cover and swaps

Under **My shifts → My shift requests**, choose one of your published assignments, a colleague and either **Cover** or **Swap**. An optional note can describe the request. The colleague can decline or accept. For a swap, the colleague chooses one of their own published assignments in the same roster week when accepting. Requesters see the proposal and the counterpart the colleague chose. The colleague directory contains names represented by account emails and IDs. It contains no schedules.

An accepted request waits for a manager to review the original and proposed assignments, eligibility conflicts and availability warnings. Only an owner or manager in the organisation can lodge the final decision, and neither participant can give that decision. A confirmed approval transfers the covered shift or exchanges the two swap assignees. Dates, hours and assignment notes stay with their original shifts.

| State | Meaning |
| --- | --- |
| Pending target | The requester has proposed the change. The colleague can accept or decline. |
| Pending manager | The colleague consented. A manager can approve or decline. |
| Approved | The exchange and audit records committed. |
| Declined | The colleague or a manager declined. |
| Withdrawn | The requester cancelled before final approval. |
| Stale | The published revision changed. A new request and renewed consent are required. |

Terminal states cannot be reversed. Both pending states allow withdrawal by the requester. A pending request tied to an older revision appears as stale on reads, and an attempted transition records the stale outcome and returns HTTP 409. Even an amendment to another shift in the same week invalidates pending requests for that revision. This keeps consent tied to a single reviewed published roster.

### API

All paths below are relative to `/api/organisations/{id}/shift-changes`.

| Endpoint | Purpose |
| --- | --- |
| `GET /colleagues` | List minimal organisation member identities for selection |
| `POST /` | Propose a cover or swap for your own published shift |
| `GET /?direction=incoming` or `outgoing` | List requests involving the signed-in member in that role |
| `GET /{request_id}` | Read a request as a participant, or as a manager after colleague consent |
| `POST /{request_id}/target-decision` | Accept or decline as the selected colleague. A swap acceptance supplies the colleague’s own shift ID |
| `POST /{request_id}/withdraw` | Withdraw a pending outgoing request |
| `GET /management` and `GET /{request_id}/review` | List and review consented requests as a manager |
| `POST /{request_id}/manager-decision` | Approve or decline using the reviewed revision. Approval with availability warnings requires acknowledgement |

Write endpoints use the existing cookie session and CSRF checks. The server scopes requests and assignments to the organisation and takes identity from the session.

### Storage, approval and audit

Migration `0008_shift_change_requests` adds a table linked to the published roster and both memberships. It retains scheduling snapshots and shift IDs even if an assignment is later removed. Matching active requests are reserved under the roster lock, with partial unique indexes protecting source and counterpart slots at each revision.

Approval locks the roster first and the two memberships in a consistent order. This coordinates with ordinary roster amendments and uses the same membership lock as time-off approval. Within the transaction it checks consent, revision, ownership, overlapping shifts, approved time off and availability. A two-way exchange briefly defers PostgreSQL’s overlap constraint, then validates it immediately after both writes. The constraint remains immediate for other writes.

The request, assignments, revision and audit rows commit together. A cover adds one amendment revision. A swap adds two consecutive revisions, one for each assignment, in the same transaction. Each audit entry references the approved request, and the request stores the final revision. The original publication timestamp and publisher are retained. Employee history uses the existing personal amendment filter.

### Local walkthrough

1. Apply `alembic upgrade head`, start both apps and use synthetic accounts. Create an organisation with two employees and publish a week with a shift for each.
2. As employee A, open **My shifts → My shift requests**. Propose a swap with employee B. As B, select one of your own shifts in that week and accept. Both schedules should still show the original assignments.
3. As the owner, open **Shift change requests**, review the proposal, acknowledge any availability warnings and confirm approval. Refresh both personal schedules and check their change histories.
4. Repeat with a cover request and check that only the selected assignment transfers. To check stale handling, amend a roster after consent and retry the old approval. Create a new request for the new revision.

There are no notifications. Staff must reopen or refresh Rostaroo to see requests and schedule changes. Cross-week swaps, partial coverage, payroll, Australian awards and leave entitlements are outside this workflow.

## Tests and checks

From the repository root:

```sh
cd frontend
npm run typecheck
npm run lint
npm run format:check
npm run test
npm run build
```

From the repository root in a separate shell:

```sh
cd backend
.venv/bin/python -m pytest
.venv/bin/ruff check .
.venv/bin/ruff format --check .
```

### PostgreSQL integration tests

With the development Compose service running, provision a separate empty PostgreSQL database once from the repository root. If you already have the dedicated database from Milestone 02, reuse it and skip `createdb`. Use a dedicated name matching `rostaroo_*_test`.

```sh
docker compose exec -T db sh -c 'createdb --username "$POSTGRES_USER" --maintenance-db "$POSTGRES_DB" rostaroo_m02_test'
(cd backend && ROSTAROO_TEST_DATABASE=rostaroo_m02_test .venv/bin/python -m pytest)
```

The tests reuse the configured local PostgreSQL host, port and role but explicitly select the test database. They reject the development database name and databases with unexpected tables. The suite applies Alembic and checks schema consistency. Most tests roll back their writes with an outer transaction. The concurrency test uses independent transactions and removes only the synthetic rows it creates. When the test database name is unset, only the tests that require PostgreSQL are skipped.

## Development dependency security note

Earlier milestone audits reported 11 high-severity entries tracing to the development dependency `picomatch@4.0.7`, which Vite, Vitest and TypeScript ESLint use. GitHub withdrew that advisory on 18 November 2026. On 20 November, both the full `npm audit` and `npm audit --omit=dev` reported zero findings with the existing lockfile. The advisory link is kept for the milestone record. Continue running the full audit from `frontend/`. [Withdrawn GitHub advisory](https://github.com/advisories/GHSA-fc5q-39xc-vjpf)
