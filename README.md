# Rostaroo

Rostaroo is a locally runnable portfolio project for small Australian hospitality teams, starting with cafés and restaurants in Adelaide. It brings weekly scheduling, availability and shift changes into one place so staff and managers can work from the same roster.

## What you can try

- **Team setup** — create an organisation, issue one-time invitations and assign owner, manager and employee access.
- **Availability and rostering** — enter recurring availability, build a weekly draft, review scheduling warnings and publish assignments.
- **Employee schedules** — see your own published shifts and the history of amendments affecting them.
- **Time off and shift changes** — request full-day time off, propose cover or a same-week swap, and review requests before assignments change.
- **Health check** — verify the API starts independently of PostgreSQL.

## Screenshots

Desktop roster and mobile My Shifts screenshots are pending the manual visual review. The [demo walkthrough](docs/demo-walkthrough.md) shows how to open both views locally.

## Reviewer guide

| Document | What it covers |
| --- | --- |
| [Architecture](docs/architecture.md) | Application layers, schema relationships, authentication and concurrency |
| [Demo walkthrough](docs/demo-walkthrough.md) | Synthetic accounts and hands-on scenarios |
| [Workflow and API reference](docs/workflows.md) | Role rules, routes, examples and previous milestone walkthroughs |
| [Manual QA checklist](docs/manual-qa.md) | Desktop, mobile, keyboard and multi-user checks |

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
├── .github/workflows/ci.yml # Pull request and main-branch checks
├── docs/                    # Architecture, API reference, demo and manual QA
├── frontend/
│   └── src/                 # Account, team and draft roster workflows, API client and tests
└── backend/
    ├── app/
    │   ├── demo_seed.py     # Opt-in local demo setup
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

## Demo accounts

The optional demo creates **Banksia Café Demo** in the standard local development database. Set `ROSTAROO_ENABLE_DEMO_SEED=true` and a locally chosen `ROSTAROO_DEMO_PASSWORD` of 15–128 characters in the ignored root `.env`, then run:

```sh
(cd backend && .venv/bin/python -m app.demo_seed)
```

The seed preserves existing demo records on rerun. Set the opt-in flag back to `false` after seeding. See the [demo walkthrough](docs/demo-walkthrough.md) for accounts, prerequisites and sample scenarios.

## Tests and checks

GitHub Actions runs the frontend and backend checks on pushes to `main` and pull requests targeting it. Backend CI migrates a fresh PostgreSQL 17 service database, runs the integration suite and checks Alembic for drift. [CI workflow](.github/workflows/ci.yml)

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

The development requirements require Pytest 9.0.3 or newer in the 9.x line to pick up the fix for insecure temporary-directory handling. [Pytest 9.0.3 release notes](https://docs.pytest.org/en/9.0.x/changelog.html#pytest-9-0-3-2026-04-07)

Earlier milestone audits reported 11 high-severity entries tracing to the development dependency `picomatch@4.0.7`, which Vite, Vitest and TypeScript ESLint use. GitHub withdrew that advisory on 18 November 2026. On 20 November, both the full `npm audit` and `npm audit --omit=dev` reported zero findings with the existing lockfile. The advisory link is kept for the milestone record. Continue running the full audit from `frontend/`. [Withdrawn GitHub advisory](https://github.com/advisories/GHSA-fc5q-39xc-vjpf)

## Current limitations

Rostaroo is a local development and portfolio application. Invitations use manually shared codes. Staff need to refresh or reopen the app to see schedule changes. Availability recurs weekly, shifts use Adelaide wall-clock time, time off is full-day, and swaps stay within one roster week. Rostaroo does not calculate payroll, award compliance or leave entitlements.

Potential future work includes notifications, account verification and recovery, date-specific availability, and operational monitoring. See the [architecture notes](docs/architecture.md#security-and-operational-limits) for the current security boundaries.
