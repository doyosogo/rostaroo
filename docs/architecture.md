# Architecture

[Back to setup and testing](../README.md)

```mermaid
flowchart LR
    UI["React views and TypeScript API client"] -->|"JSON over HTTP, session cookie"| API["FastAPI routes and permission checks"]
    API --> ORM["Services and SQLAlchemy models"]
    ORM --> DB[("PostgreSQL 17")]
    M["Alembic schema revisions"] --> DB
```

## Application structure

React views in `frontend/src` share workspace navigation across the desktop sidebar and mobile bottom bar. The manager grid combines scoped roster, availability and approved time-off data. The employee home checks the current Adelaide week and at most two following weeks through the personal published-shifts endpoint. The shared API client sends credentials with requests, sets the CSRF header on writes and handles API errors. FastAPI routes in `backend/app/api` validate inputs and resolve the signed-in member before accessing data. SQLAlchemy models describe relationships and constraints. Alembic applies incremental schema changes. Tests use a separately named PostgreSQL database because SQLite would miss the range exclusions and row locking that Rostaroo relies on.

## Frontend-only portfolio demo

The frontend selects its API implementation in `frontend/src/api.ts` at build time. Only `VITE_DEMO_MODE=true` selects the local adapter. Otherwise, `httpApi.ts` uses the original cookie and CSRF transport, including same-origin `/api` on hosted domains unless an API origin is configured. Both implementations share TypeScript signatures and `ApiError` so the workspace components use their existing success and error paths.

| API area | Browser simulation |
| --- | --- |
| Session and organisations | Select a synthetic identity with one Banksia Café membership. Credential and organisation creation operations return an explicit unsupported error. |
| Team | Read synthetic members and pending invitations. Revoke the sample invitation locally. Invitation creation and redemption return an unsupported error. |
| Availability | Read and save a recurring template per profile. Manager reads return team templates. |
| Rosters and personal schedules | Read weeks and roster details, create drafts, preview availability, edit assignments and publish. Read published personal shifts and scoped history. Published amendments advance the roster revision. |
| Time off | Submit or withdraw personal requests. Managers filter eligible requests and decide, subject to existing simulated assignments. |
| Cover and swaps | Create, consent to, decline and withdraw proposals. Managers review consented requests and can approve eligible assignment changes. An approval updates assignments and history together. |

The adapter uses a versioned local storage record. Mutations operate on a copy and write it only after validation succeeds, which lets an unsuccessful swap leave both assignments unchanged. The fixture uses Adelaide-local weeks and keeps the original dates on refresh. Reset regenerates the original sample for the current week. Browser storage is origin-scoped and is editable by the browser owner. The simulated permissions and scheduling checks support the demonstration. The FastAPI application remains the authority for real accounts, permissions, scheduling and database transactions.

## Main relationships

| Data | Relationship and purpose |
| --- | --- |
| Users, organisations and memberships | Membership links a user to an organisation and grants one role. Invitations use digests and a matching email before membership is created. |
| Sessions | Each session belongs to one user. Only the digest of a random opaque token is stored. |
| Availability | A member has one recurring weekly template per organisation. Day and time ranges describe availability in Adelaide wall-clock time. |
| Rosters and shifts | An organisation has one roster per week. A composite foreign key ensures assignments belong to members of that organisation. |
| Time off | Requests belong to an organisation member and cover inclusive calendar dates. Approved time off blocks conflicting assignments. |
| Amendments and shift changes | Amendments record numbered before/after snapshots. Cover and swap requests capture consent, the proposal's roster revision and the final decision. |

## Authentication and data access

Passwords use Argon2id. An HttpOnly, SameSite cookie carries the opaque session token. The server looks up its digest and expiry on authenticated requests and revokes the session on logout. Outside local HTTP development, configured frontend origins require HTTPS and Secure cookies. State-changing requests require an allowed Origin and the custom CSRF header. Route dependencies enforce organisation membership and role on the server. Personal shifts and change history are filtered to the signed-in member. Swap targets select their own eligible shift without exposing their schedule to the requester.

## Scheduling and concurrency

Managers edit a draft, review advisory availability warnings and publish it. Employees can then see their own assignments. A published roster changes only through an explicit amendment or approved shift-change request. The audit trail keeps before-and-after details even when a shift is removed.

```mermaid
flowchart LR
    Draft["Editable weekly draft"] --> Published["Published roster"]
    Published --> Amendment["Manager amendment"]
    Published --> Request["Employee requests cover or swap"]
    Request --> Consent["Colleague consents"]
    Consent --> Review["Manager reviews"]
    Review -->|Eligible approval| Updated["New published revision and audit history"]
    Amendment --> Updated
    Review -->|Decline| Closed["Request resolved"]
```

Colleagues can decline before manager review. An approval still requires a valid roster revision and a successful conflict check.

Database constraints protect membership references, time bounds and shift overlaps. Approval of time off rejects existing assignments on the requested dates. Roster writes take the roster lock before any affected membership locks, and take membership locks in a stable order. Time-off approval uses the same membership lock to coordinate with scheduling writes. A stale roster revision prevents approval against an outdated review. Publication checks the reviewed draft timestamp before publishing. A swap temporarily defers the overlap constraint for its two updates and checks it before committing. Both assignments and their audit entries commit in the same transaction.

## Security and operational limits

The local demo is an explicit command and the seed refuses CI, secure-cookie configurations and database targets outside its local allowlist. The local loopback port must belong to the intended local Compose database. Do not forward it to another environment. CI uses a fresh PostgreSQL service and a dedicated database name. It has no deployment step or dependency on local configuration.

Registration and login currently lack rate limiting and account verification or recovery. The registration duplicate-email response can disclose whether an email is registered to a caller who can submit from an allowed origin. Production operation would need a separate abuse and privacy review. The audit trail is append-only through application endpoints. Privileged database access can still change it.
