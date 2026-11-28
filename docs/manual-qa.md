# Manual browser QA checklist

[Back to setup and testing](../README.md) · [Demo walkthrough](demo-walkthrough.md)

Use synthetic accounts and separate browser profiles. Record browser, viewport width, account role, expected outcome and observed outcome for any issue. This checklist is for manual execution.

- [ ] **Desktop and mobile** — Check the welcome, team, roster and My Shifts screens at a wide desktop viewport and a narrow phone viewport. Check navigation, menu labels, forms, date selectors and readable roster columns. Confirm actions remain reachable without clipping or unexpected horizontal scrolling.
- [ ] **Keyboard and responsive navigation** — Tab and Shift+Tab through links, menu items, forms and confirmation controls. Check visible focus, logical order, labelled inputs and usable Escape or Cancel behaviour in confirmations.
- [ ] **Registration and login** — Register a synthetic email, verify invalid data and incorrect passwords show understandable feedback, then sign in. Reload and confirm the session persists. Log out, reload and confirm protected views require login.
- [ ] **Organisation onboarding** — Use a fresh owner account to create an Adelaide organisation. Confirm the dashboard shows the correct organisation and role after reload.
- [ ] **Team invitations** — Invite a synthetic employee and accept with the matching account. Try a different account or a revoked code and confirm access is denied. Check the new member appears in Team.
- [ ] **Availability** — Set a weekday available, add adjacent intervals and save. Try overlapping intervals and verify the error preserves the saved data. Check the manager view distinguishes unavailable from not submitted.
- [ ] **Draft roster** — Create a Monday-starting week, add and edit a shift, then confirm one deletion. Verify an overlapping assignment fails and the employee profile cannot see draft shifts.
- [ ] **Publication and schedules** — Publish after reviewing warnings. Verify ordinary edit controls are disabled or absent. Reload in the employee profile and confirm only personal shifts are visible in the correct week.
- [ ] **Time off** — Submit, approve and withdraw separate full-day requests. Verify an existing shift blocks approval and an approved day blocks a new shift.
- [ ] **Published amendments** — Change an assignment with a reason. Verify the revision, management audit and employee history after refresh. Use two management profiles to confirm a stale revision prompts a reload.
- [ ] **Cover and swaps** — Propose cover and a swap. Accept as the selected colleague, choose your own shift for the swap and verify the roster is unchanged before approval. Approve as an eligible manager and verify updated schedules and personal audit history. Try declining and withdrawing separate proposals.
- [ ] **Loading and errors** — Throttle the network during a schedule request and observe loading feedback and disabled duplicate actions. Stop the local API temporarily and confirm the UI distinguishes a failed request from an empty list. Restart it and retry.
