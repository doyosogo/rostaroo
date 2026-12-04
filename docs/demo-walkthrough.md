# Local demo walkthrough

[Back to setup and testing](../README.md)

## Start the demo

1. Install the dependencies from the [local setup guide](../README.md#local-setup). Create the ignored root `.env` from `.env.example` if needed. Keep the default database name `rostaroo` and database role `rostaroo_local` for this demo.
2. If Banksia Café Demo has already been seeded, start PostgreSQL and check migrations, then skip the seed command. For a first seed, set `ROSTAROO_ENABLE_DEMO_SEED=true` and a locally chosen `ROSTAROO_DEMO_PASSWORD` of 15–128 characters in the ignored root `.env`. Use a password dedicated to this local demo.

From the repository root:

```sh
git check-ignore .env
docker compose config --quiet
docker compose up -d --wait db
(cd backend && .venv/bin/alembic upgrade head)
```

For a first seed only, run:

```sh
(cd backend && .venv/bin/python -m app.demo_seed)
```

Set the opt-in flag back to `false` afterwards. The command creates all records in one transaction. Running it again preserves the original weeks, passwords and edits. A conflicting synthetic name or email produces a refusal for you to inspect. The seed does not reset data. The published sample stays in the Adelaide week of the first seed, with its draft in the following week. If it was seeded earlier, start at **This week** and use **Previous week** until the populated published week appears. Use those dates in the employee rota. Home’s upcoming card only considers future shifts in its three-week look-ahead.

Start the API and frontend in separate terminals from the repository root:

```sh
(cd backend && .venv/bin/python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000)
```

```sh
(cd frontend && npm run dev)
```

Open `http://127.0.0.1:5173`. Keep the owner, Employee A and Employee B in separate browser profiles so their cookies remain independent. If you use one profile, log out before switching accounts. Use `127.0.0.1` in every profile to match the local API configuration.

| Role | Synthetic email |
| --- | --- |
| Owner | `banksia.owner@example.com` |
| Manager | `banksia.manager@example.com` |
| Employee A | `banksia.employee-a@example.com` |
| Employee B | `banksia.employee-b@example.com` |

Each account uses the password set locally before the first successful seed.

## Find your way around

Use the desktop sidebar or, on a phone, the bottom navigation. For a manager, **Schedule** opens the day-focused roster and **Changes** opens shift approvals. Team Availability is in the manager menu. For an employee, **Rota** shows personal published assignments and **Cover** opens personal shift requests.

## Pre-seeded scenarios

- **Owner or manager** — open Team to find four memberships, then inspect the two employee availability templates. Open Weekly Roster for the Adelaide week containing the first seed date and advance a week to see the draft.
- **Owner or manager** — open time off to see a pending Monday request and an approved Wednesday request in the draft week. Neither date conflicts with its employee's assigned shifts.
- **Owner or manager** — open Shift Change Requests to review the Thursday cover proposal. Employee B has already consented. B has no Thursday availability, so approval requires acknowledging the warning.
- **Employee A** — open My Shifts for the published week. The weekend assignment includes an amended note. Open the personal change history to see the previous note and reason. Employee B cannot see this history.

## Actions for the reviewer

- Sign in as the owner and check the dashboard navigation, Team, Team Availability and the published roster's Change history. As Employee A, open My Availability and My Shifts. Confirm the published Saturday assignment shows the changed note and personal history.
- Approve the pre-seeded cover as the owner. Refresh both employee schedules and check that Thursday transferred and appears in their histories. Review it before proceeding, since approval changes the roster revision.
- Swaps are created during the walkthrough. Propose a new swap using employee A's Saturday shift. As B, accept and select your Sunday shift. Verify the assignments remain unchanged until an eligible manager approves. Review and acknowledge any availability warnings before approval.
- As Employee A, open My Time Off and verify the Monday request is pending. As the owner, approve it and try to schedule that employee on its date in the draft. The server should reject the assignment. Refresh as Employee A and verify the request now shows Approved.
- Use the draft week to review publication and verify the employee profile sees new assignments after refreshing. To practise invitations, register a new synthetic `example.com` address and share its invitation code manually.

## Reproduce the README gallery

Install the project's frontend and backend dependencies using the [local setup guide](../README.md#local-setup). Start the local Docker engine. The capture script starts its own PostgreSQL 17 container and API on dynamically assigned loopback ports. It applies Alembic migrations, makes a fresh Vite production build in a temporary directory, and serves that build using a separate preview server. On exit it stops those services and removes its temporary build. The capture needs no running development services or local database credentials.

From the repository root, install the screenshot tools into a separate temporary Python environment:

```sh
capture_tools=$(mktemp -d)
python3.12 -m venv "$capture_tools"
"$capture_tools/bin/python" -m pip install 'playwright==1.65.2' 'Pillow==13.0.0'
```

With local Google Chrome installed, run:

```sh
ROSTAROO_CHROMIUM_CHANNEL=chrome "$capture_tools/bin/python" scripts/capture_portfolio.py
```

Alternatively, install Playwright's bundled Chromium and run without the channel override:

```sh
"$capture_tools/bin/python" -m playwright install chromium
"$capture_tools/bin/python" scripts/capture_portfolio.py
```

The script uses fresh browser contexts, sets the timezone to Australia/Adelaide and sets the browser clock to Monday morning of the freshly seeded week so upcoming shifts stay reproducible. The browser uses synthetic accounts from the guarded demo seed. The script generates a disposable password unless `ROSTAROO_DEMO_PASSWORD` is provided through private local environment configuration. It also creates and consents to a swap through the employee UI in the disposable database. It captures the public pages and the populated manager and employee views at 1586 px desktop width and 390 × 844 px mobile size. It writes lossless WebP images to `docs/screenshots/premium/desktop/` and `docs/screenshots/premium/mobile/` after all views are captured. Inspect the regenerated images before including them in a commit.
