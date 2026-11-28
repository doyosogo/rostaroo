# Local demo walkthrough

[Back to setup and testing](../README.md)

## Start the demo

1. Install the dependencies from the [local setup guide](../README.md#local-setup). Create the ignored root `.env` from `.env.example` if needed. Keep the default database name `rostaroo` and database role `rostaroo_local` for this demo.
2. In that ignored file, set `ROSTAROO_ENABLE_DEMO_SEED=true` and set `ROSTAROO_DEMO_PASSWORD` to a locally chosen password of 15–128 characters. Use a password dedicated to this local demo.

From the repository root:

```sh
git check-ignore .env
docker compose config --quiet
docker compose up -d --wait db
(cd backend && .venv/bin/alembic upgrade head)
(cd backend && .venv/bin/python -m app.demo_seed)
```

Set the opt-in flag back to `false` afterwards. The command creates all records in one transaction. Running it again preserves the original weeks, passwords and edits. A conflicting synthetic name or email produces a refusal for you to inspect. The seed does not reset data. If the demo was seeded in a previous week, navigate to that week in Rostaroo.

Start the API and frontend in separate terminals from the repository root:

```sh
(cd backend && .venv/bin/python -m uvicorn app.main:app --reload --host 127.0.0.1 --port 8000)
```

```sh
(cd frontend && npm run dev)
```

Open `http://127.0.0.1:5173`. Use a separate browser profile for each account so their cookies remain independent. Use the same hostname in every profile to match the local API configuration.

| Role | Synthetic email |
| --- | --- |
| Owner | `banksia.owner@example.com` |
| Manager | `banksia.manager@example.com` |
| Employee A | `banksia.employee-a@example.com` |
| Employee B | `banksia.employee-b@example.com` |

Each account uses the password set locally before the first successful seed.

## Pre-seeded scenarios

- **Owner or manager** — open Team to find four memberships, then inspect the two employee availability templates. Open Weekly Roster for the Adelaide week containing the first seed date and advance a week to see the draft.
- **Owner or manager** — open time off to see a pending Monday request and an approved Wednesday request in the draft week. Neither date conflicts with its employee's assigned shifts.
- **Owner or manager** — open Shift Change Requests to review the Thursday cover proposal. Employee B has already consented. B has no Thursday availability, so approval requires acknowledging the warning.
- **Employee A** — open My Shifts for the published week. The weekend assignment includes an amended note. Open the personal change history to see the previous note and reason. Employee B cannot see this history.

## Actions for the reviewer

- Approve the pre-seeded cover as the owner. Refresh both employee schedules and check that Thursday transferred and appears in their histories. Review it before proceeding, since approval changes the roster revision.
- Propose a new swap using employee A's Saturday shift. As B, accept and select your Sunday shift. Verify the assignments remain unchanged until an eligible manager approves. Review and acknowledge any availability warnings before approval.
- Approve the pending time-off request and try to schedule that employee on its date in the draft. The server should reject the assignment.
- Use the draft week to review publication and verify the employee profile sees new assignments after refreshing. To practise invitations, register a new synthetic `example.com` address and share its invitation code manually.
