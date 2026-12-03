import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { WeeklyRoster } from './Roster'
import type { RosterDetail, RosterShift, TeamMember } from './api'

afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const worker: TeamMember = {
  id: 'a',
  email: 'banksia.worker@example.com',
  role: 'employee',
}
const other: TeamMember = {
  id: 'b',
  email: 'other@example.com',
  role: 'employee',
}
const monday = '2030-01-07'
const shift: RosterShift = {
  id: 'first',
  assigned_user_id: worker.id,
  assigned_email: worker.email,
  shift_date: monday,
  start: '08:00',
  end: '10:00',
  note: 'Prep',
  availability: 'outside_hours',
}
const roster = {
  id: 'test-roster',
  status: 'draft',
  week_start_date: monday,
  updated_at: '2030-01-07T00:00:00Z',
  shifts: [shift, { ...shift, id: 'second', start: '13:00', end: '15:00' }],
} satisfies RosterDetail

function show(status: 'draft' | 'published') {
  vi.setSystemTime(new Date('2030-01-06T19:00:00Z'))
  const fetchMock = vi.fn<typeof fetch>().mockImplementation(async (url) => {
    const path = String(url)
    let body: unknown
    if (path.endsWith('/availability/team')) {
      body = [
        {
          ...worker,
          availability: {
            days: [
              { weekday: 1, intervals: [{ start: '13:00', end: '15:00' }] },
              { weekday: 2, intervals: [] },
            ],
          },
        },
        { ...other, availability: { days: null } },
      ]
    } else if (path.includes('/time-off?status=approved')) {
      body = [
        {
          status: 'approved',
          requester_email: other.email,
          start_date: '2030-01-08',
          end_date: '2030-01-09',
        },
        {
          status: 'pending',
          requester_email: worker.email,
          start_date: monday,
          end_date: monday,
        },
      ]
    } else if (path.endsWith('/members')) {
      body = [worker, other]
    } else if (path.endsWith(`?week_start_date=${monday}`)) {
      body = [roster]
    } else if (path.endsWith('/test-roster')) {
      body = { ...roster, status }
    } else throw new Error('Unexpected request')
    return new Response(JSON.stringify(body), { status: 200 })
  })
  vi.stubGlobal('fetch', fetchMock)
  render(<WeeklyRoster organisationId="org" onExpired={vi.fn()} />)
  return fetchMock
}

it('maps multiple shifts to the same employee and date while showing availability and approved leave separately', async () => {
  const fetchMock = show('draft')
  const table = await screen.findByRole('table')
  const workerRow = within(table)
    .getByRole('rowheader', { name: /banksia worker/ })
    .closest('tr')!
  const otherRow = within(table)
    .getByRole('rowheader', { name: /other/ })
    .closest('tr')!
  const [workerMonday, workerTuesday] = within(workerRow).getAllByRole('cell')
  const [otherMonday, otherTuesday, otherWednesday] =
    within(otherRow).getAllByRole('cell')

  expect(await within(workerMonday).findByText('08:00–10:00')).toBeTruthy()
  expect(
    within(workerMonday).getByRole('group', { name: /13:00 to 15:00/ }),
  ).toBeTruthy()
  expect(await within(workerMonday).findByText('Available')).toBeTruthy()
  expect(
    within(workerMonday).getAllByText(/Warning: Some or all/),
  ).toHaveLength(2)
  expect(within(workerMonday).queryByText('Approved time off')).toBeNull()
  expect(within(workerTuesday).getByText('Unavailable')).toBeTruthy()
  expect(within(otherMonday).getByText('Not submitted')).toBeTruthy()
  expect(within(otherMonday).queryByText('08:00–10:00')).toBeNull()
  for (const cell of [otherTuesday, otherWednesday]) {
    expect(within(cell).getByText('Approved time off')).toBeTruthy()
    expect(
      within(cell).getByRole<HTMLButtonElement>('button', { name: /Add shift/ })
        .disabled,
    ).toBe(true)
  }
  expect(
    fetchMock.mock.calls.some(([url]) =>
      String(url).endsWith('/time-off?status=approved'),
    ),
  ).toBe(true)

  const picker = screen.getByLabelText<HTMLSelectElement>('Roster day')
  fireEvent.change(picker, { target: { value: '1' } })
  expect(picker.value).toBe('1')
  expect(workerMonday.getAttribute('data-roster-day')).toBe('other')
  expect(workerTuesday.getAttribute('data-roster-day')).toBe('selected')
  fireEvent.click(
    within(workerTuesday).getByRole('button', { name: /Add shift/ }),
  )
  expect(screen.getByLabelText<HTMLSelectElement>('Team member').value).toBe(
    worker.id,
  )
  expect(screen.getByLabelText<HTMLInputElement>('Shift date').value).toBe(
    '2030-01-08',
  )
})

it('keeps published grid cells read-only and exposes the amendment and history controls', async () => {
  show('published')
  const table = await screen.findByRole('table')
  expect(within(table).getByText('08:00–10:00')).toBeTruthy()
  expect(
    within(table).queryByRole('button', {
      name: /Add shift|Edit shift|Delete shift/,
    }),
  ).toBeNull()
  expect(screen.getByRole('button', { name: 'Amend roster' })).toBeTruthy()
  const status = within(screen.getByRole('region', { name: 'Roster status' }))
  expect(status.getByRole('heading', { name: 'Published roster' })).toBeTruthy()
  expect(status.getByRole('button', { name: 'Change history' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Amend roster' }))
  expect(
    screen.getByRole('heading', { name: 'Preparing an amendment' }),
  ).toBeTruthy()
  expect(status.getByText('Published revision 1')).toBeTruthy()
  expect(
    within(table).queryByRole('button', {
      name: /Add shift|Edit shift|Delete shift/,
    }),
  ).toBeNull()
})

it('filters real roster rows by employee search and role while preserving the selected week', async () => {
  show('draft')
  const table = await screen.findByRole('table')
  const search = screen.getByRole('searchbox', { name: 'Search employees' })
  fireEvent.change(search, { target: { value: 'banksia worker' } })
  expect(
    within(table).getByRole('rowheader', { name: /banksia worker/ }),
  ).toBeTruthy()
  expect(within(table).queryByRole('rowheader', { name: /other/ })).toBeNull()
  fireEvent.change(screen.getByLabelText('Filter by role'), {
    target: { value: 'manager' },
  })
  expect(screen.getByText('No team members match these filters.')).toBeTruthy()
  fireEvent.change(screen.getByLabelText('Filter by role'), {
    target: { value: 'employee' },
  })
  expect(
    screen.getByRole('columnheader', { name: /Monday.*7 Jan/ }),
  ).toBeTruthy()
})

it('reports whole-week totals independently of filters and does not invent a conflict count', async () => {
  show('draft')
  const totals = await screen.findByLabelText('Weekly roster totals')
  const metrics = within(totals)
  expect(metrics.getByText('Team members').parentElement?.textContent).toBe(
    'Team members2',
  )
  expect(metrics.getByText('Total scheduled').parentElement?.textContent).toBe(
    'Total scheduled4 h',
  )
  expect(metrics.getByText('Shifts').parentElement?.textContent).toBe('Shifts2')
  expect(metrics.getByText('Conflicts').parentElement?.textContent).toBe(
    'ConflictsUnavailable',
  )
  expect(
    screen.getByRole('heading', { name: 'Draft · Not published' }),
  ).toBeTruthy()
  expect(screen.getByRole('button', { name: 'Publish roster' })).toBeTruthy()
  fireEvent.change(
    screen.getByRole('searchbox', { name: 'Search employees' }),
    { target: { value: 'other' } },
  )
  expect(
    within(screen.getByRole('table')).getAllByRole('rowheader'),
  ).toHaveLength(1)
  expect(metrics.getByText('Total scheduled').parentElement?.textContent).toBe(
    'Total scheduled4 h',
  )
})
