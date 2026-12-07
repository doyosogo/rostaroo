# Rostaroo

<p align="center">
  <img src="docs/screenshots/rostaroo_logo.png" alt="Rostaroo kangaroo logo and wordmark on yellow" width="220">
</p>

Rostaroo is a full-stack portfolio project for cafés and restaurants in Adelaide. It gives owners, managers and employees a shared place to plan weekly rosters, communicate availability and review changes to published shifts.

[![CI status on main](https://github.com/doyosogo/rostaroo/actions/workflows/ci.yml/badge.svg?branch=main)](https://github.com/doyosogo/rostaroo/actions/workflows/ci.yml)

## Live Interactive Demo

**[Launch Rostaroo — Live Demo](https://rostaroo-9zwr.vercel.app/)**

Explore the manager and employee workspaces in your browser. No account, installation or password required.

The Vercel demo runs the React and TypeScript frontend with a local API simulation and synthetic data. Try scheduling, availability, time off, shift cover and swaps. Changes stay in your browser.

This repository contains the complete application, including the React and TypeScript frontend and the Python backend with FastAPI, SQLAlchemy, PostgreSQL, Alembic and server-side authentication.

## Interactive frontend demo

The complete Rostaroo application uses React, FastAPI and PostgreSQL with server-side authentication. The optional portfolio demo runs the same React workspaces with a browser-local simulation of the API. Choose **Explore Manager Demo** or **Explore Employee Demo** to open Banksia Café. No account, API server or database is required.

Switch between profiles to follow an availability update, time-off request or shift change through both workspaces. Employee mode includes three fictional profiles so you can try colleague consent. Changes and the selected profile persist in this browser and origin. **Reset Demo** restores the sample data for the current Adelaide week. Use fictional details in free-text fields. The demo supports selected scheduling rules and sample invitation revocation. New invitations, account registration and organisation setup are unavailable.

Run the demo locally using the frontend dependencies from [Local setup](#local-setup).

```sh
cd frontend
VITE_DEMO_MODE=true npm run dev -- --port 5186
```

Open `http://127.0.0.1:5186`. To preview a production demo build on a free local port, run the following from `frontend`.

```sh
demo_build=$(mktemp -d)
VITE_DEMO_MODE=true npm run build -- --outDir "$demo_build"
python3 -m http.server 5187 --bind 127.0.0.1 --directory "$demo_build"
```

Open `http://127.0.0.1:5187`. Stop the preview with Ctrl+C when finished. Omit `VITE_DEMO_MODE` or set it to `false` for the normal FastAPI-connected application. Vite reads the flag when it starts or builds, so rebuild after changing it.

### Manual Vercel deployment

After review and approval, import this GitHub repository in your existing Vercel account and use a free Hobby project with these settings.

| Setting | Value |
| --- | --- |
| Project name | `rostaroo` |
| Framework preset | Vite |
| Root directory | `frontend` |
| Install command | Vercel default |
| Build command | `npm run build` |
| Output directory | `dist` |
| Environment variable | `VITE_DEMO_MODE=true` for Production and any Preview deployments intended to run the demo |

Workspace navigation uses React state at the root URL. The frontend needs no Vercel rewrites, API routes, backend environment variables or database integration. Keep any previous multi-service Vercel configuration out of the Git revision imported for this deployment. Verify both demo entry actions and browser-local persistence after deploying.

## Product preview

![Manager dashboard for Banksia Café with a published roster and requests awaiting review](docs/screenshots/premium/desktop/manager-dashboard.webp)

Screens captured from the current Rostaroo application with synthetic Banksia Café data in a fresh PostgreSQL database. [Reproduce the gallery locally](docs/demo-walkthrough.md#reproduce-the-readme-gallery).

## Features

- **Team setup** — create an organisation, become its owner and invite staff. Owners can invite employees or managers. Managers can invite employees.
- **Desktop scheduling** — build a weekly draft in an employee-by-day grid. Filter team members, see availability and approved time off, review scheduling warnings and publish assignments.
- **Recurring availability** — staff submit weekly availability. Managers can distinguish available hours, unavailable days and missing submissions.
- **Mobile employee rota** — use bottom navigation to see your next published shift, browse the weekly rota and review changes to your own assignments.
- **Time off and shift changes** — request full-day time off, propose cover or a same-week swap, and review requests before assignments change.

## Desktop experience

### Weekly roster

![Published weekly roster with employee assignments and availability across seven days](docs/screenshots/premium/desktop/weekly-roster.webp)

### My Shifts

![Employee weekly schedule with an upcoming shift, scheduled hours and daily assignments](docs/screenshots/premium/desktop/my-shifts.webp)

<details>
<summary>Public landing and login</summary>

![Rostaroo landing page with café photography and account actions](docs/screenshots/premium/desktop/landing.webp)

![Rostaroo login form with blank fields and café artwork](docs/screenshots/premium/desktop/login.webp)

</details>

<details>
<summary>Team, availability and manager approvals</summary>

![Team directory with four synthetic members and an invitation form](docs/screenshots/premium/desktop/team-management.webp)

![Weekly employee availability with submitted hours and missing days](docs/screenshots/premium/desktop/team-availability.webp)

![Manager view of pending and approved time off](docs/screenshots/premium/desktop/time-off-management.webp)

![Manager queue with consented cover and swap proposals](docs/screenshots/premium/desktop/shift-change-management.webp)

![Manager comparison of original and proposed assignments for a swap](docs/screenshots/premium/desktop/shift-change-review.webp)

</details>

<details>
<summary>Employee availability, time off and shift requests</summary>

![Employee recurring availability editor with saved weekdays and time intervals](docs/screenshots/premium/desktop/my-availability.webp)

![Employee time-off form and pending request history](docs/screenshots/premium/desktop/my-time-off.webp)

![Employee outgoing cover and swap requests with assignment comparisons](docs/screenshots/premium/desktop/cover-and-swaps.webp)

</details>

## Mobile experience

<p>
  <a href="docs/screenshots/premium/mobile/my-shifts.webp"><img src="docs/screenshots/premium/mobile/my-shifts.webp" width="220" alt="Mobile My Shifts with a featured assignment, scheduled hours and bottom navigation"></a>
  <a href="docs/screenshots/premium/mobile/weekly-roster.webp"><img src="docs/screenshots/premium/mobile/weekly-roster.webp" width="220" alt="Mobile manager roster with the day picker set to Thursday"></a>
  <a href="docs/screenshots/premium/mobile/manager-dashboard.webp"><img src="docs/screenshots/premium/mobile/manager-dashboard.webp" width="220" alt="Mobile manager dashboard with roster shortcuts and metrics"></a>
</p>

<details>
<summary>Employee home, calendar and requests</summary>

<p>
  <a href="docs/screenshots/premium/mobile/employee-dashboard.webp"><img src="docs/screenshots/premium/mobile/employee-dashboard.webp" width="220" alt="Employee mobile home with the next published shift and shortcuts"></a>
  <a href="docs/screenshots/premium/mobile/calendar.webp"><img src="docs/screenshots/premium/mobile/calendar.webp" width="220" alt="Mobile personal calendar showing the week's published assignments"></a>
  <a href="docs/screenshots/premium/mobile/my-availability.webp"><img src="docs/screenshots/premium/mobile/my-availability.webp" width="220" alt="Mobile employee availability editor showing saved hours"></a>
</p>

<p>
  <a href="docs/screenshots/premium/mobile/my-time-off.webp"><img src="docs/screenshots/premium/mobile/my-time-off.webp" width="220" alt="Employee mobile time-off history with a pending request"></a>
  <a href="docs/screenshots/premium/mobile/cover-and-swaps.webp"><img src="docs/screenshots/premium/mobile/cover-and-swaps.webp" width="220" alt="Employee mobile outgoing swap with its original and proposed assignments"></a>
</p>

</details>

<details>
<summary>Public pages and manager review on mobile</summary>

<p>
  <a href="docs/screenshots/premium/mobile/landing.webp"><img src="docs/screenshots/premium/mobile/landing.webp" width="220" alt="Rostaroo mobile landing page with registration and login actions"></a>
  <a href="docs/screenshots/premium/mobile/login.webp"><img src="docs/screenshots/premium/mobile/login.webp" width="220" alt="Rostaroo mobile login form with blank fields"></a>
</p>

<p>
  <a href="docs/screenshots/premium/mobile/manager-menu.webp"><img src="docs/screenshots/premium/mobile/manager-menu.webp" width="220" alt="Expanded mobile manager menu with personal and management navigation"></a>
  <a href="docs/screenshots/premium/mobile/shift-change-review.webp"><img src="docs/screenshots/premium/mobile/shift-change-review.webp" width="220" alt="Stacked mobile cover review with original and proposed assignments and decision controls"></a>
</p>

</details>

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
| Local database | PostgreSQL 17 and Docker Compose |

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

## Engineering overview

React renders the role-aware workspace and uses a shared TypeScript API client. FastAPI validates input and checks organisation membership and role before accessing SQLAlchemy models. Passwords use Argon2id. Sessions use HttpOnly cookies, and writes require a trusted origin and the CSRF header.

Alembic versions the PostgreSQL schema. Database constraints prevent overlapping assignments, while transactions and row locks coordinate scheduling writes with approved time off. Version checks reject stale publication or amendment decisions. A cover or swap approval commits the assignment changes and audit entries together. [Architecture and concurrency details](docs/architecture.md)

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

Open http://127.0.0.1:5173 to register or log in. If another project is using port 5173, run `npm run dev -- --port 5174` from `frontend` and open http://127.0.0.1:5174.

The local `.env.example` allows both ports on `127.0.0.1`. If you already have a root `.env`, add `http://127.0.0.1:5174` to its `CORS_ORIGINS` JSON array, keeping the existing origins, and restart the API. Apply the same change to any shell override of `CORS_ORIGINS`. Both frontend ports use the API on port 8000.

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

Use `docker compose stop db` to stop PostgreSQL and retain the data. The current migration head is `0008_shift_change_requests`. To verify the local schema after setup:

```sh
(cd backend && .venv/bin/alembic current --check-heads && .venv/bin/alembic check)
```

## Demo accounts

The optional demo creates **Banksia Café Demo** in the standard local development database. Set `ROSTAROO_ENABLE_DEMO_SEED=true` and a locally chosen `ROSTAROO_DEMO_PASSWORD` of 15–128 characters in the ignored root `.env`, then run:

```sh
(cd backend && .venv/bin/python -m app.demo_seed)
```

Sign in as `banksia.owner@example.com` or `banksia.manager@example.com` to manage the roster, or as `banksia.employee-a@example.com` or `banksia.employee-b@example.com` to check personal shifts and requests. Use the local password you supplied for the first seed. Set the opt-in flag back to `false` after seeding. Reruns preserve the original accounts and roster weeks. The [demo walkthrough](docs/demo-walkthrough.md) lists the accounts and shows where to find the seeded week, cover request and audit history, and how to propose a swap.

## Tests and checks

GitHub Actions runs the frontend and backend checks on pushes to `main`, pull requests targeting it and manual dispatch. Backend CI migrates a fresh PostgreSQL 17 service database, runs the integration suite and checks Alembic for drift. [CI workflow](.github/workflows/ci.yml)

Milestone 26 validation passed **246 automated tests** with zero failures or skips. That includes 102 frontend tests across 11 files and 144 PostgreSQL-backed backend tests. Both npm audits reported zero findings at validation. The normal and demo production builds passed, and static browser acceptance recorded zero attempted API requests in demo mode.

From the repository root:

```sh
cd frontend
npm run typecheck
npm run lint
npm run format:check
npm run test
npm run build
npm audit
npm audit --omit=dev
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

Ordinary onboarding permits one organisation per account. The organisation chooser handles multiple memberships defensively if returned by the API. Invitation listings contain pending invitations, and the manager shift-change queue contains requests with colleague consent. A personal week may have unconfirmed publication when the API returns no evidence. The roster summary has no complete conflict count.

Potential future work includes notifications, account verification and recovery, date-specific availability, and operational monitoring. See the [architecture notes](docs/architecture.md#security-and-operational-limits) for the current security boundaries.
