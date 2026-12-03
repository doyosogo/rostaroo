import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import type { Organisation, RosterDetail, RosterShift } from './api'
import { OrganisationDashboard } from './Team'

// Workflow tests isolate the landing-page requests from the workflow under test.
vi.mock('./WorkspaceOverview', () => ({ WorkspaceOverview: () => null }))
vi.mock('./ManagerDashboard', () => ({ ManagerDashboard: () => null }))

// Keep core roster API assertions independent of auxiliary scheduling context.
vi.mock('./RosterContext', () => ({
  useRosterContext: () => ({
    availability: null,
    leave: null,
    loading: false,
    failed: false,
  }),
}))

const organisation: Organisation = {
  id: 'synthetic-organisation',
  name: 'Example Cafe',
  suburb: 'Adelaide',
  state: 'SA',
  role: 'owner',
}
const monday = '2030-01-07'
const member = { id: 'member', email: 'staff@example.com', role: 'employee' }
const draft: RosterDetail = {
  id: 'draft-id',
  status: 'draft',
  week_start_date: monday,
  updated_at: '2030-01-07T00:00:00Z',
  shifts: [],
}
const shift: RosterShift = {
  id: 'shift-id',
  assigned_user_id: member.id,
  assigned_email: member.email,
  shift_date: monday,
  start: '09:00',
  end: '12:00',
  note: null,
  availability: 'within_hours',
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status })
}

function mockWeek(roster?: RosterDetail, members = [member]) {
  const fetchMock = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(json(200, roster ? [roster] : []))
    .mockResolvedValueOnce(json(200, members))
  if (roster) fetchMock.mockResolvedValueOnce(json(200, roster))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function openRoster(role: Organisation['role'] = 'owner') {
  const rendered = render(
    <OrganisationDashboard
      organisation={{ ...organisation, role }}
      onExpired={vi.fn()}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Weekly roster' }))
  return rendered
}

function openMondayEditor() {
  fireEvent.click(
    screen.getByRole('button', {
      name: /Add shift for staff@example.com on Monday/,
    }),
  )
}

function enter(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

beforeEach(() => {
  // Sunday in UTC has already rolled into Monday in Adelaide.
  vi.setSystemTime(new Date('2030-01-06T14:30:00Z'))
})

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('shows the selected Adelaide week with seven days and navigates to the next week', async () => {
  const fetchMock = mockWeek()
    .mockResolvedValueOnce(json(200, []))
    .mockResolvedValueOnce(json(200, [member]))
  openRoster()
  expect(screen.getByRole('status').textContent).toBe('Loading roster…')
  expect(await screen.findByText('No draft for this week.')).toBeTruthy()
  const region = screen.getByRole('region', { name: 'Weekly roster' })
  expect(within(region).getAllByRole('columnheader')).toHaveLength(8)
  expect(
    within(region).getByRole('columnheader', { name: /Monday.*7 Jan/ }),
  ).toBeTruthy()
  expect(
    within(region).getByRole('columnheader', { name: /Sunday.*13 Jan/ }),
  ).toBeTruthy()
  fireEvent.click(within(region).getByRole('button', { name: 'Next week' }))
  expect(
    await within(region).findByText('No draft for this week.'),
  ).toBeTruthy()
  expect(
    within(region).getByRole('columnheader', { name: /Monday.*14 Jan/ }),
  ).toBeTruthy()
  expect(fetchMock.mock.calls[2][0]).toMatch(/week_start_date=2030-01-14$/)
})

it('creates an empty draft and opens its shift editor', async () => {
  const fetchMock = mockWeek()
    .mockResolvedValueOnce(json(201, draft))
    .mockResolvedValueOnce(json(200, draft))
  openRoster()
  fireEvent.click(await screen.findByRole('button', { name: 'Create draft' }))
  expect(await screen.findByText('Draft · Not published')).toBeTruthy()
  expect(screen.getByText('No shifts assigned yet.')).toBeTruthy()
  expect(fetchMock.mock.calls[2][1]).toEqual(
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({ week_start_date: monday }),
    }),
  )
  openMondayEditor()
  expect(screen.getByRole('option', { name: member.email })).toBeTruthy()
  expect(screen.getByLabelText<HTMLSelectElement>('Team member').value).toBe(
    member.id,
  )
  expect(screen.getByLabelText<HTMLInputElement>('Shift date').value).toBe(
    monday,
  )
})

it('validates inputs, previews availability and saves despite an advisory warning', async () => {
  const saved = { ...shift, end: '24:00', availability: 'outside_hours' }
  const fetchMock = mockWeek(draft)
    .mockResolvedValueOnce(json(200, { availability: 'outside_hours' }))
    .mockResolvedValueOnce(json(201, saved))
  openRoster('manager')
  await screen.findByText('No shifts assigned yet.')
  openMondayEditor()
  enter('Team member', '')
  fireEvent.click(screen.getByRole('button', { name: 'Save shift' }))
  expect(screen.getByRole('alert').textContent).toMatch(/Select a team member/)
  enter('Team member', member.id)
  enter('Start time', '24:00')
  enter('End time', '24:00')
  fireEvent.click(screen.getByRole('button', { name: 'Save shift' }))
  expect(screen.getByRole('alert').textContent).toMatch(
    /Only the end can be 24:00/,
  )
  expect(fetchMock).toHaveBeenCalledTimes(3)
  enter('Start time', '09:00')
  fireEvent.click(screen.getByRole('button', { name: 'Check availability' }))
  const warning =
    'Warning: Some or all of this shift falls outside available hours'
  expect(await screen.findByText(warning)).toBeTruthy()
  expect(fetchMock.mock.calls[3][0]).toMatch(/\/shifts\/availability$/)
  fireEvent.click(screen.getByRole('button', { name: 'Save shift' }))
  expect(await screen.findByText('Shift saved.')).toBeTruthy()
  expect(screen.getByText(warning)).toBeTruthy()
  expect(screen.getByText('09:00–24:00')).toBeTruthy()
  expect(fetchMock).toHaveBeenLastCalledWith(
    expect.stringMatching(/\/shifts$/),
    expect.objectContaining({
      method: 'POST',
      credentials: 'include',
      headers: expect.objectContaining({ 'X-Rostaroo-CSRF': '1' }),
    }),
  )
})

it('reloads a saved shift, preserves the editor after a conflict, then edits and deletes the shift', async () => {
  const existing = { ...draft, shifts: [shift] }
  const fetchMock = mockWeek(existing)
    .mockResolvedValueOnce(
      json(409, {
        detail: 'This member already has an overlapping shift on that date.',
      }),
    )
    .mockResolvedValueOnce(json(200, { ...shift, start: '10:00' }))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  const confirm = vi
    .spyOn(window, 'confirm')
    .mockReturnValueOnce(false)
    .mockReturnValueOnce(true)
  openRoster()
  expect(await screen.findByText('09:00–12:00')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /Edit shift for/ }))
  expect(screen.getByLabelText<HTMLInputElement>('Start time').value).toBe(
    '09:00',
  )
  enter('Start time', '10:00')
  fireEvent.click(screen.getByRole('button', { name: 'Save shift' }))
  expect((await screen.findByRole('alert')).textContent).toMatch(
    /overlapping shift/,
  )
  expect(screen.getByLabelText<HTMLInputElement>('Start time').value).toBe(
    '10:00',
  )
  fireEvent.click(screen.getByRole('button', { name: 'Save shift' }))
  expect(await screen.findByText('10:00–12:00')).toBeTruthy()
  expect(fetchMock.mock.calls[4][1]).toMatchObject({ method: 'PUT' })
  fireEvent.click(screen.getByRole('button', { name: /Delete shift for/ }))
  expect(screen.getByText('10:00–12:00')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: /Delete shift for/ }))
  expect(await screen.findByText('Shift deleted.')).toBeTruthy()
  expect(screen.getByText('No shifts assigned yet.')).toBeTruthy()
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(fetchMock.mock.calls[5][1]).toMatchObject({ method: 'DELETE' })
})

it('shows a loading error and retries the selected week', async () => {
  const fetchMock = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(json(500, {}))
    .mockResolvedValueOnce(json(200, [member]))
    .mockResolvedValueOnce(json(200, []))
    .mockResolvedValueOnce(json(200, [member]))
  vi.stubGlobal('fetch', fetchMock)
  openRoster()
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Something went wrong. Please try again.',
  )
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('No draft for this week.')).toBeTruthy()
})

it('keeps the draft control and requests out of the employee dashboard', () => {
  const fetchMock = vi.fn<typeof globalThis.fetch>()
  vi.stubGlobal('fetch', fetchMock)
  render(
    <OrganisationDashboard
      organisation={{ ...organisation, role: 'employee' }}
      onExpired={vi.fn()}
    />,
  )
  expect(screen.queryByRole('button', { name: 'Weekly roster' })).toBeNull()
  expect(fetchMock).not.toHaveBeenCalled()
})

const published: RosterDetail = {
  ...draft,
  status: 'published',
  published_at: '2030-01-07T00:00:00Z',
  publisher_email: 'owner@example.com',
  shifts: [{ ...shift, availability: null }],
}

it('requires a separate confirmation and explicit warning acknowledgement before publication', async () => {
  const warned: RosterDetail = {
    ...draft,
    shifts: [{ ...shift, availability: 'outside_hours' }],
  }
  const fetchMock = mockWeek(warned)
    .mockResolvedValueOnce(json(200, warned))
    .mockResolvedValueOnce(json(200, published))
  openRoster('manager')
  expect(await screen.findByText('Draft · Not published')).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Publish roster' }))
  const review = await screen.findByRole('region', {
    name: 'Review publication',
  })
  expect(within(review).getByText('1 assigned shift')).toBeTruthy()
  expect(within(review).getByText(/falls outside available hours/)).toBeTruthy()
  expect(fetchMock.mock.calls[3][1]?.method).toBe('GET')
  const confirm = within(review).getByRole<HTMLButtonElement>('button', {
    name: 'Confirm publication',
  })
  expect(confirm.disabled).toBe(true)
  fireEvent.click(
    within(review).getByRole('checkbox', {
      name: 'I acknowledge the availability warnings.',
    }),
  )
  expect(confirm.disabled).toBe(false)
  fireEvent.click(confirm)
  expect(await screen.findByText('Roster published.')).toBeTruthy()
  expect(fetchMock.mock.calls[4][1]).toEqual(
    expect.objectContaining({
      method: 'POST',
      body: JSON.stringify({
        acknowledge_warnings: true,
        reviewed_updated_at: draft.updated_at,
      }),
      headers: expect.objectContaining({ 'X-Rostaroo-CSRF': '1' }),
    }),
  )
  expect(screen.queryByRole('button', { name: 'Publish roster' })).toBeNull()
  expect(screen.queryByRole('button', { name: /Edit shift for/ })).toBeNull()
})

it('reloads a published roster read-only with publication details', async () => {
  mockWeek(published)
  openRoster()
  expect(
    await screen.findByRole('heading', { name: 'Published roster' }),
  ).toBeTruthy()
  expect(screen.getByText(/by owner@example.com/)).toBeTruthy()
  expect(screen.getByText('09:00–12:00')).toBeTruthy()
  expect(
    screen.queryByRole('button', {
      name: /Add shift|Edit shift|Delete shift|Publish roster/,
    }),
  ).toBeNull()
})

it('keeps the draft visible after a publication conflict and offers another review', async () => {
  const existing = { ...draft, shifts: [shift] }
  mockWeek(existing)
    .mockResolvedValueOnce(json(200, existing))
    .mockResolvedValueOnce(
      json(409, {
        detail:
          'This draft changed. Review the latest roster before publishing.',
      }),
    )
  openRoster()
  fireEvent.click(await screen.findByRole('button', { name: 'Publish roster' }))
  const confirm = await screen.findByRole<HTMLButtonElement>('button', {
    name: 'Confirm publication',
  })
  expect(confirm.disabled).toBe(false)
  fireEvent.click(confirm)
  expect((await screen.findByRole('alert')).textContent).toMatch(
    /This draft changed/,
  )
  expect(
    screen.getByRole('button', { name: 'Review latest draft' }),
  ).toBeTruthy()
  expect(screen.getByText('Draft · Not published')).toBeTruthy()
})

function openMyShifts() {
  render(
    <OrganisationDashboard
      organisation={{ ...organisation, role: 'employee' }}
      onExpired={vi.fn()}
    />,
  )
  fireEvent.click(screen.getByRole('button', { name: 'My shifts' }))
}

it('loads personal published shifts, then navigates to a week with no assignments', async () => {
  const fetchMock = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(
      json(200, {
        week_start_date: monday,
        shifts: [
          {
            id: 'personal-shift',
            shift_date: monday,
            start: '09:00',
            end: '12:00',
            note: 'Synthetic opening duty',
          },
        ],
      }),
    )
    .mockResolvedValueOnce(
      json(200, { week_start_date: '2030-01-14', shifts: [] }),
    )
  vi.stubGlobal('fetch', fetchMock)
  openMyShifts()
  expect(screen.getByRole('status').textContent).toBe('Loading your shifts…')
  const days = within(
    await screen.findByRole('list', { name: 'Published assignments by day' }),
  )
  expect(days.getByText('Synthetic opening duty')).toBeTruthy()
  expect(days.getByRole('heading', { name: /Mon, 7 Jan/ })).toBeTruthy()
  expect(days.getByText('09:00–12:00')).toBeTruthy()
  expect(
    screen.queryByRole('button', { name: /Weekly roster|Publish roster/ }),
  ).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Next week' }))
  expect(
    await screen.findByText('No published shifts assigned to you this week.'),
  ).toBeTruthy()
  expect(fetchMock.mock.calls[1][0]).toMatch(
    /\/my-shifts\?include_history=true&week_start_date=2030-01-14$/,
  )
})

it('distinguishes a schedule API error from an empty week and retries', async () => {
  const fetchMock = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(json(500, {}))
    .mockResolvedValueOnce(json(200, { week_start_date: monday, shifts: [] }))
  vi.stubGlobal('fetch', fetchMock)
  openMyShifts()
  expect((await screen.findByRole('alert')).textContent).toMatch(
    /Unable to load your shifts/,
  )
  expect(
    screen.queryByText('No published shifts assigned to you this week.'),
  ).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(
    await screen.findByText('No published shifts assigned to you this week.'),
  ).toBeTruthy()
})

it('reviews a published addition, requires a reason and acknowledges a warning before saving', async () => {
  const original = { ...published, revision: 1 }
  const latest = {
    ...original,
    revision: 2,
    last_amended_at: '2030-01-07T02:00:00Z',
  }
  const fetchMock = mockWeek(original)
    .mockResolvedValueOnce(json(200, { availability: 'outside_hours' }))
    .mockResolvedValueOnce(json(201, latest))
  openRoster('manager')
  fireEvent.click(await screen.findByRole('button', { name: 'Amend roster' }))
  fireEvent.click(screen.getByRole('button', { name: 'Review amendment' }))
  expect(screen.getByRole('alert').textContent).toMatch(/amendment reason/)
  enter('Assignee', member.id)
  enter('Assignment start', '16:00')
  enter('Assignment end', '24:00')
  enter('Amendment reason', 'Synthetic correction')
  fireEvent.click(screen.getByRole('button', { name: 'Review amendment' }))
  const review = await screen.findByRole('region', {
    name: 'Confirm schedule change',
  })
  expect(within(review).getByText(/falls outside available hours/)).toBeTruthy()
  expect(fetchMock.mock.calls[3][0]).toMatch(/amendments\/availability$/)
  const confirm = within(review).getByRole<HTMLButtonElement>('button', {
    name: 'Confirm amendment',
  })
  expect(confirm.disabled).toBe(true)
  fireEvent.click(
    within(review).getByRole('checkbox', { name: /I acknowledge/ }),
  )
  fireEvent.click(confirm)
  expect(await screen.findByText('Amendment saved.')).toBeTruthy()
  expect(screen.getByText('Published revision 2')).toBeTruthy()
  expect(fetchMock.mock.calls[4][1]).toMatchObject({
    method: 'POST',
    credentials: 'include',
  })
  expect(JSON.parse(String(fetchMock.mock.calls[4][1]?.body))).toMatchObject({
    revision: 1,
    action: 'add',
    reason: 'Synthetic correction',
    acknowledge_warnings: true,
  })
})

it.each(['update', 'remove'] as const)(
  'reviews an existing shift %s before issuing any amendment',
  async (action) => {
    const fetchMock = mockWeek(published)
    if (action === 'update')
      fetchMock.mockResolvedValueOnce(
        json(200, { availability: 'within_hours' }),
      )
    openRoster()
    fireEvent.click(await screen.findByRole('button', { name: 'Amend roster' }))
    enter('Amendment action', action)
    enter('Existing shift', shift.id)
    if (action === 'update') {
      expect(
        screen.getByLabelText<HTMLInputElement>('Assignment start').value,
      ).toBe('09:00')
      enter('Assignment start', '10:00')
    } else {
      expect(screen.queryByLabelText('Assignment start')).toBeNull()
    }
    enter('Amendment reason', 'Synthetic correction')
    fireEvent.click(screen.getByRole('button', { name: 'Review amendment' }))
    const review = await screen.findByRole('region', {
      name: 'Confirm schedule change',
    })
    expect(within(review).getByText(/Before · staff@example.com/)).toBeTruthy()
    expect(fetchMock).toHaveBeenCalledTimes(action === 'update' ? 4 : 3)
  },
)

it('blocks stale confirmation and reloads the latest roster for review', async () => {
  mockWeek(published)
    .mockResolvedValueOnce(
      json(409, {
        detail:
          'This roster revision changed. Reload and review the latest published schedule.',
      }),
    )
    .mockResolvedValueOnce(json(200, { ...published, revision: 2 }))
  openRoster()
  fireEvent.click(await screen.findByRole('button', { name: 'Amend roster' }))
  enter('Amendment action', 'remove')
  enter('Existing shift', shift.id)
  enter('Amendment reason', 'Synthetic correction')
  fireEvent.click(screen.getByRole('button', { name: 'Review amendment' }))
  const confirm = screen.getByRole<HTMLButtonElement>('button', {
    name: 'Confirm amendment',
  })
  fireEvent.click(confirm)
  expect((await screen.findByRole('alert')).textContent).toMatch(
    /revision changed/,
  )
  expect(confirm.disabled).toBe(true)
  const discard = vi
    .spyOn(window, 'confirm')
    .mockReturnValueOnce(false)
    .mockReturnValueOnce(true)
  const reload = screen.getByRole('button', { name: 'Reload published roster' })
  fireEvent.click(reload)
  expect(screen.getByText('Published revision 1')).toBeTruthy()
  expect(confirm.disabled).toBe(true)
  expect(discard).toHaveBeenCalledWith(
    expect.stringMatching(/Discard this amendment/),
  )
  fireEvent.click(reload)
  expect(await screen.findByText('Published revision 2')).toBeTruthy()
  expect(screen.queryByText('Amendment saved.')).toBeNull()
})

it('loads manager history and shows audit details', async () => {
  const { id, ...before } = shift
  mockWeek(published).mockResolvedValueOnce(
    json(200, [
      {
        revision: 2,
        action: 'remove',
        shift_id: id,
        created_at: '2030-01-07T02:00:00Z',
        actor_email: 'owner@example.com',
        reason: 'Synthetic roster correction',
        before,
        after: null,
      },
    ]),
  )
  openRoster()
  fireEvent.click(await screen.findByRole('button', { name: 'Change history' }))
  expect(screen.getByText('Loading change history…')).toBeTruthy()
  expect(await screen.findByText('Revision 2 · remove')).toBeTruthy()
  expect(screen.getByText(/Synthetic roster correction/)).toBeTruthy()
  expect(screen.getByText(/Before · staff@example.com/)).toBeTruthy()
})

it('refreshes the personal schedule and renders a removed assignment in personal history', async () => {
  const personal = {
    id: 'personal-shift',
    shift_date: monday,
    start: '09:00',
    end: '12:00',
    note: null,
  }
  vi.stubGlobal(
    'fetch',
    vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(
        json(200, { week_start_date: monday, shifts: [personal], history: [] }),
      )
      .mockResolvedValueOnce(
        json(200, {
          week_start_date: monday,
          shifts: [],
          history: [
            {
              revision: 2,
              created_at: '2030-01-07T02:00:00Z',
              before: personal,
              after: null,
            },
          ],
        }),
      ),
  )
  openMyShifts()
  const days = within(
    await screen.findByRole('list', { name: 'Published assignments by day' }),
  )
  expect(days.getByText('09:00–12:00')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Amend roster' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh shifts' }))
  expect(
    await screen.findByText('No published shifts assigned to you this week.'),
  ).toBeTruthy()
  expect(screen.getByText('Assignment removed')).toBeTruthy()
  expect(
    within(
      screen.getByRole('region', { name: 'Roster publication' }),
    ).getByText('Published'),
  ).toBeTruthy()
  expect(
    screen.getByText('Your published schedule changed this week.'),
  ).toBeTruthy()
})

it('focuses the publication review and returns to Publish on Escape without writing', async () => {
  const fetchMock = mockWeek(draft).mockResolvedValueOnce(json(200, draft))
  openRoster()
  const opener = await screen.findByRole('button', { name: 'Publish roster' })
  opener.focus()
  fireEvent.click(opener)
  const heading = await screen.findByRole('heading', {
    name: 'Review publication',
  })
  expect(document.activeElement).toBe(heading)
  fireEvent.keyDown(heading, { key: 'Escape' })
  expect(
    screen.queryByRole('heading', { name: 'Review publication' }),
  ).toBeNull()
  expect(document.activeElement).toBe(
    screen.getByRole('button', { name: 'Publish roster' }),
  )
  expect(fetchMock).toHaveBeenCalledTimes(4)
})

it('preserves draft shift input when cancelling navigation and restores focus on discard', async () => {
  const fetchMock = mockWeek(draft)
  const discard = vi
    .spyOn(window, 'confirm')
    .mockReturnValueOnce(false)
    .mockReturnValueOnce(false)
    .mockReturnValueOnce(true)
  openRoster()
  const opener = await screen.findByRole('button', {
    name: /Add shift for staff@example.com on Monday/,
  })
  fireEvent.click(opener)
  const input = screen.getByLabelText<HTMLInputElement>('Start time')
  expect(document.activeElement).toBe(screen.getByLabelText('Team member'))
  enter('Start time', '09:00')

  const leave = new Event('beforeunload', { cancelable: true })
  window.dispatchEvent(leave)
  expect(leave.defaultPrevented).toBe(true)
  fireEvent.click(screen.getByRole('button', { name: 'Next week' }))
  fireEvent.click(screen.getByRole('button', { name: 'Hide weekly roster' }))
  expect(input.value).toBe('09:00')
  expect(fetchMock).toHaveBeenCalledTimes(3)

  fireEvent.click(screen.getByRole('button', { name: 'Cancel' }))
  expect(discard).toHaveBeenCalledTimes(3)
  expect(screen.queryByLabelText('Start time')).toBeNull()
  expect(document.activeElement).toBe(opener)
})

it('shows shift hours and lets the reviewer reveal the full email behind the short identity', async () => {
  mockWeek(
    {
      ...draft,
      shifts: [
        {
          ...shift,
          assigned_email: 'banksia.employee-a@example.com',
          note: 'Coffee counter',
        },
      ],
    },
    [{ ...member, email: 'banksia.employee-a@example.com' }],
  )
  openRoster()
  const hours = await screen.findByText('09:00–12:00')
  const card = hours.closest('tr')!
  const display = within(card).getByText('banksia employee a')
  const identity = display.closest('details')!
  expect(identity.open).toBe(false)
  fireEvent.click(display)
  expect(identity.open).toBe(true)
  expect(within(card).getByText('banksia.employee-a@example.com')).toBeTruthy()
  expect(within(card).getByText('Coffee counter')).toBeTruthy()
})
