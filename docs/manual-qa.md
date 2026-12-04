# Manual browser QA checklist

[Back to setup and testing](../README.md) · [Demo walkthrough](demo-walkthrough.md)

Use synthetic accounts and separate browser profiles. Record browser, viewport width, account role, expected outcome and observed outcome for any issue. This checklist is for manual execution. For final acceptance, use a freshly migrated, disposable PostgreSQL database and separate API and frontend processes on loopback ports. Do not point acceptance writes at the everyday development database. The [gallery capture setup](demo-walkthrough.md#reproduce-the-readme-gallery) shows how the project starts and cleans up an isolated stack.

Record browser checks separately from API integration and frontend component tests. Use 320, 390, 768, 1024 and 1440 CSS pixels for the principal views. Confirm narrow-width roster controls and any locally scrolling grids remain usable with the keyboard.

- [ ] **Desktop and mobile** — Check the welcome, team, roster and My Shifts screens at a wide desktop viewport and a narrow phone viewport. Check navigation, menu labels, forms, date selectors and readable roster columns. Confirm actions remain reachable without clipping or unexpected horizontal scrolling.
- [ ] **Keyboard and responsive navigation** — Tab and Shift+Tab through links, menu items, forms and confirmation controls. Check visible focus, logical order, labelled inputs and usable Escape or Cancel behaviour in confirmations.
- [ ] **Registration and login** — Register a synthetic email, verify invalid data and incorrect passwords show understandable feedback, then sign in. Reload and confirm the session persists. Log out, reload and confirm protected views require login.
- [ ] **Organisation onboarding** — Use a fresh owner account to create an Adelaide organisation. Confirm the dashboard shows the correct organisation and role after reload.
- [ ] **Team invitations** — Invite a synthetic employee and accept with the matching account. Try a different account or a revoked code and confirm access is denied. Check the new member appears in Team.
- [ ] **Availability** — Set a weekday available, add adjacent intervals and save. Try overlapping intervals and verify the error preserves the saved data. Check the manager view distinguishes unavailable from not submitted.
- [ ] **Draft roster** — Create a Monday-starting week, add and edit a shift, then confirm one deletion. Verify an overlapping assignment fails and the employee profile cannot see draft shifts.
- [ ] **Publication and schedules** — Publish after reviewing warnings. Verify ordinary edit controls are disabled or absent. Reload in the employee profile and confirm only personal shifts are visible in the correct week.
- [ ] **Time off** — Submit, approve and withdraw separate full-day requests. Verify an existing shift blocks approval and an approved day blocks a new shift. Switch between Pending review, All approved and Declined, and confirm resolved requests have no decision buttons. With a published-shift conflict, check that the error lists the affected date and the page explains the amendment step.
- [ ] **Published amendments** — Change an assignment with a reason. Verify the revision, management audit and employee history after refresh. Use two management profiles to confirm a stale revision prompts a reload.
- [ ] **Cover and swaps** — Open Shift cover & swaps in the sidebar or Cover on mobile. Confirm it opens My shift requests with its own week selector. The inline My shift requests control in My Shifts should still open the same workflow. Propose cover and a swap. Accept as the selected colleague, choose your own shift for the swap and verify the roster is unchanged before approval. Approve as an eligible manager and verify updated schedules and personal audit history. Try declining and withdrawing separate proposals. Compare each shift and assignee across Original assignments and After approval. Confirm a warning requires acknowledgement, a blocking conflict still prevents approval, and Escape returns focus to Review request.
- [ ] **Loading and errors** — Throttle the network during a schedule request and observe loading feedback and disabled duplicate actions. Stop the local API temporarily and confirm the UI distinguishes a failed request from an empty list. Restart it and retry.

## Milestone 11 review procedure

- **Source review completed** — authentication and onboarding, role-specific workspace controls, team and invitations, availability, rosters and approvals, My Shifts, time off and shift-change workflows.
- **Automated checks completed** — component tests exercise publication and proposal review focus, Escape and focus restoration, protected draft edits and the expired-session message. See the milestone report for command results.
- **Manual browser and visual checks — NOT EXECUTED.**

Use the demo walkthrough and repeat the checklist above at **320 px**, **390 px**, **768 px** and desktop width. Include a long synthetic email, organisation name and shift note. Check text wrapping, day-card readability, date fields, invitation controls, navigation and action visibility. Repeat the narrow layout on a phone if available.

For the visual review, open your browser's developer tools and enable its responsive/device toolbar. Select a responsive viewport, set its width to **390 CSS px** and check the roster and employee views. Record the viewport width when reporting an issue.

With a keyboard, start at **Skip to main content**. Verify focus stays visible through the workspace controls and that employee navigation excludes manager controls. Open the publication and shift-request review panels. Confirm focus lands on the review heading, Tab reaches the available actions and Escape returns focus to the opener. On a published amendment, return from review and verify the entered reason remains. For confirmations handled by the browser, press Escape and check that no write occurs.

Enter a draft shift without saving. Try changing weeks, hiding the roster or refreshing. Cancel the discard prompt and confirm the input is still present. Save and reload to verify persistence. Use two manager profiles to trigger a stale amendment or shift-change review. Confirm the failure gives a recovery action and the current schedule appears after reloading. Try an expired session and distinguish its login message from a network failure.

## Milestone 13 follow-up — manual browser verification pending

- [ ] **Workspace navigation** — Compare desktop sidebar and 320/390 px bottom navigation. Check the extra manager actions in the mobile menu. Check the active view, role restrictions, Escape and focus return, logout and the discard prompts when leaving an edited roster or availability form.
- [ ] **Live overview** — Compare the team count and roster status with the owner views. Compare the employee’s published shift count and availability status with personal views. Check an unassigned week and an API failure.
- [ ] **Roster and approvals** — Check all seven columns at wide desktop widths and the selected-day grid at mobile widths. Reveal a full email from a short assignment label. Verify original and proposed panels, advisory acknowledgements and blocking conflicts.
- [ ] **Shift requests** — Jump between Create, Incoming and Outgoing. Try a published shift with an active request, then withdraw it and refresh. Confirm the shift becomes selectable again. Exercise consent and manager approval with separate profiles.
- [ ] **Availability** — On a narrow viewport, use two intervals, remove one and try an overlapping interval. Check that labels remain visible, controls are easy to tap and validation is announced.

## Milestone 14 — reference-led review

**Manual browser verification pending.** Use separate synthetic manager and employee profiles and the Banksia demo or a synthetic roster with several team members.

- [ ] **Wide desktop and 1024/768 px** — Verify the employee-by-day roster has seven dated columns, a fixed identity column when the schedule scrolls, and a scrollbar contained within the schedule. Tab to the schedule and scroll it with the keyboard. Reveal the full email from a short label, including two similar labels if possible.
- [ ] **320 and 390 px** — Use the **Roster day** selector to move between dates. Verify the selected day and team names remain visible, time-off and shift text wrap, and the page has no sideways overflow.
- [ ] **Scheduling context** — Compare available hours, an unavailable day, unsubmitted availability and approved time off with their source views. Verify a pending request does not appear as approved. Check that multiple assigned shifts remain visible even with availability warnings. The grid shows approved leave accessible to the current reviewer through the existing time-off endpoint.
- [ ] **Draft and published actions** — In a draft, use Add shift in an employee/date cell and verify the employee and date are preselected. Edit, cancel, delete and review publication. On a published week, use **Amend roster** and **Change history** and verify standard cell editing is unavailable.
- [ ] **Employee home** — Verify the greeting and Adelaide date, next published shift and duration, plus all four tiles. Try an account without a future published shift in the three-week look-ahead and an unavailable API. Confirm the employee can open cover and swaps directly and cannot open management views.
- [ ] **Owner/manager home and focus** — Check the team count and current roster status against their source views. Try the five quick actions. Tab through the dashboard and menu, and check focus return after cancelling a grid editor or publication review.

## Current workspace and rota

**Manual browser verification pending.** Use the synthetic Banksia accounts and existing demo walkthrough.

- [ ] **Desktop** — Check the white sidebar, active navigation pill, account actions and neutral workspace. In Weekly Roster, verify searching and filtering change real member rows, and the pinned member column stays readable while scrolling. Check shift labels, density and Add shift targets at each width.
- [ ] **Draft and published roster** — Open a draft Plus button with the keyboard and verify the selected employee and date. Check published amendment and history controls, multiple shifts per day, advisory warnings and confirmed leave.
- [ ] **Employee mobile** — At 320 px and 390 px, check the workspace header, five fixed bottom actions and safe-area spacing. In Rota, compare the featured card, weekday rows, real hour totals, calendar/list switching and availability shortcut. Navigate weeks and verify the upcoming card omits past shifts and no-shift days are labelled. The rota feature card is scoped to the selected week, while Home looks ahead up to three weeks.
- [ ] **Manager mobile** — Use Schedule, Team, Time Off and Changes from the bottom bar. Open the manager menu for Team Availability and personal tools. Check selected-day editing, focus return and lack of page-wide horizontal overflow.
- [ ] **Accessibility** — Check visible focus, screen-reader labels on icon buttons, announced alerts, browser zoom, keyboard scrolling and that fixed navigation leaves the final controls reachable.
