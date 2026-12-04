import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
  waitFor,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { ManagerDashboard } from './ManagerDashboard'
import { OrganisationDashboard } from './Team'
import type { Organisation } from './api'

const organisation: Organisation = {
  id: 'cafe',
  name: 'Example Café',
  suburb: 'Adelaide',
  state: 'SA',
  role: 'manager',
}

const monday = '2030-01-07'
const roster = { id: 'week', status: 'published', week_start_date: monday }
const members = [
  { id: 'member', email: 'alex.smith@example.com', role: 'employee' },
  { id: 'second', email: 'josie@example.com', role: 'employee' },
  { id: 'manager', email: 'manager@example.com', role: 'manager' },
]
const timeOff = {
  id: 'leave',
  requester_email: members[0].email,
  requester_role: 'employee',
  start_date: monday,
  end_date: monday,
  status: 'pending',
}
const change = {
  id: 'cover',
  requester_email: members[0].email,
  target_email: members[1].email,
  request_type: 'cover',
  status: 'pending_manager',
}

function mockDashboard(overrides: Record<string, unknown> = {}) {
  const paths: Record<string, unknown> = {
    '/members': members,
    [`/rosters?week_start_date=${monday}`]: [roster],
    '/rosters/week': {
      ...roster,
      shifts: [
        {
          id: 'first',
          assigned_user_id: 'member',
          shift_date: monday,
          start: '09:00',
          end: '12:00',
        },
        {
          id: 'second',
          assigned_user_id: 'member',
          shift_date: monday,
          start: '13:00',
          end: '16:00',
        },
      ],
    },
    '/time-off?status=pending': [timeOff],
    '/shift-changes/management': [
      change,
      { ...change, id: 'swap', request_type: 'swap' },
      { ...change, id: 'participant', target_email: members[2].email },
      { ...change, id: 'resolved', status: 'approved' },
    ],
    ...overrides,
  }
  const fetchMock = vi.fn<typeof fetch>(async (input) => {
    const path = String(input).split('/organisations/cafe')[1]
    return Object.hasOwn(paths, path)
      ? Response.json(paths[path])
      : Response.json({}, { status: 404 })
  })
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function dashboard() {
  const onOpen = vi.fn()
  render(
    <ManagerDashboard
      organisation={organisation}
      accountEmail={members[2].email}
      onOpen={onOpen}
      onExpired={vi.fn()}
    />,
  )
  return onOpen
}

beforeEach(() => vi.setSystemTime(new Date('2030-01-06T22:00:00Z')))
afterEach(() => {
  cleanup()
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

it('exposes the four quick actions in order and sends each to its workspace destination', async () => {
  mockDashboard()
  const onOpen = dashboard()
  const actions = within(
    screen.getByRole('group', { name: 'Quick actions' }),
  ).getAllByRole('button')
  expect(actions.map((action) => action.getAttribute('aria-label'))).toEqual([
    'Weekly Roster',
    'Team',
    'Time-Off Requests',
    'Shift Changes',
  ])
  for (const action of actions) {
    action.focus()
    expect(document.activeElement).toBe(action)
    fireEvent.click(action)
  }
  expect(onOpen.mock.calls).toEqual([
    ['roster'],
    ['team'],
    ['time-off-requests'],
    ['shift-changes'],
  ])
  await screen.findByRole('table')
})

it('renders real metrics, multiple shifts in the same cell, and actionable requests', async () => {
  const fetchMock = mockDashboard()
  const onOpen = dashboard()
  expect(screen.getByRole('status').textContent).toBe('Loading overview…')
  const preview = await screen.findByRole('table', {
    name: 'This week’s roster',
  })
  expect(within(preview).getAllByRole('columnheader')).toHaveLength(8)
  const assigned = within(preview).getByRole('row', { name: /alex smith/ })
  const mondayCell = within(assigned).getAllByRole('cell')[0]
  expect(mondayCell.textContent).toContain('09:00–12:00')
  expect(mondayCell.textContent).toContain('13:00–16:00')
  expect(within(assigned).getAllByText('No shift')).toHaveLength(6)
  expect(screen.getByText('Team members').parentElement?.textContent).toBe(
    'Team members3',
  )
  expect(screen.getByText('Published roster').parentElement?.textContent).toBe(
    'Published roster1This week',
  )
  expect(
    screen.getByText('Shift changes', { selector: 'dt' }).parentElement
      ?.textContent,
  ).toBe('Shift changes2Awaiting review')
  expect(screen.getByText('7 Jan – 13 Jan 2030 · Adelaide time')).toBeTruthy()
  expect(fetchMock).toHaveBeenCalledTimes(5)
  const requests = within(
    screen.getByRole('region', { name: 'Action required' }),
  )
  expect(requests.getAllByRole('button')).toHaveLength(3)
  fireEvent.click(
    requests.getByRole('button', {
      name: /time-off request.*7 Jan 2030.*pending/i,
    }),
  )
  fireEvent.click(
    requests.getByRole('button', {
      name: /shift cover request.*awaiting review/i,
    }),
  )
  fireEvent.click(requests.getByRole('button', { name: /shift swap request/i }))
  fireEvent.click(screen.getByRole('button', { name: 'View roster' }))
  expect(onOpen.mock.calls).toEqual([
    ['time-off-requests', 'leave'],
    ['shift-changes', 'cover'],
    ['shift-changes', 'swap'],
    ['roster'],
  ])
})

it('shows an unpublished draft and an empty review queue without fetching draft assignments', async () => {
  const fetchMock = mockDashboard({
    [`/rosters?week_start_date=${monday}`]: [{ ...roster, status: 'draft' }],
    '/time-off?status=pending': [],
    '/shift-changes/management': [{ ...change, status: 'pending_target' }],
  })
  dashboard()
  expect(
    await screen.findByText('No published roster for this week.'),
  ).toBeTruthy()
  expect(screen.getByText('Published roster').parentElement?.textContent).toBe(
    'Published roster0Draft this week',
  )
  expect(screen.getByText('You’re all caught up.')).toBeTruthy()
  expect(screen.queryByRole('table')).toBeNull()
  expect(fetchMock).toHaveBeenCalledTimes(4)
})

it('opens the exact time-off request and keeps accessible navigation in sync', async () => {
  mockDashboard({ '/time-off': [timeOff] })
  render(
    <OrganisationDashboard
      organisation={organisation}
      accountEmail={members[2].email}
      onExpired={vi.fn()}
    />,
  )
  const nav = screen.getByRole('navigation', { name: 'Organisation workspace' })
  const overview = within(nav).getByRole('button', { name: 'Overview' })
  expect(overview.getAttribute('aria-current')).toBe('page')
  expect(screen.getByRole('img', { name: 'Rostaroo' })).toBeTruthy()
  fireEvent.click(
    await screen.findByRole('button', {
      name: /time-off request.*7 Jan 2030/i,
    }),
  )
  const heading = await screen.findByRole('heading', {
    name: 'alex.smith@example.com · employee',
  })
  expect(document.activeElement).toBe(heading)
  expect(overview.getAttribute('aria-current')).toBeNull()
  const active = within(nav).getByRole('button', { name: 'Time-off requests' })
  expect(active.getAttribute('aria-current')).toBe('page')
  expect(active.getAttribute('aria-controls')).toBe('workspace-view')
})

it('opens the selected shift change in the existing manager review flow', async () => {
  const selected = {
    ...change,
    id: 'swap',
    request_type: 'swap',
    week_start_date: monday,
    roster_revision: 1,
    source_snapshot: {
      shift_date: monday,
      start: '09:00',
      end: '12:00',
      assigned_user_id: 'member',
      assigned_email: members[0].email,
    },
  }
  const fetchMock = mockDashboard({
    '/shift-changes/management': [selected],
    '/shift-changes/swap/review': {
      request: selected,
      can_decide: true,
      proposed: [],
      availability: [],
      conflicts: [],
    },
  })
  render(
    <OrganisationDashboard
      organisation={organisation}
      accountEmail={members[2].email}
      onExpired={vi.fn()}
    />,
  )
  fireEvent.click(
    await screen.findByRole('button', { name: /shift swap request/i }),
  )
  const heading = await screen.findByRole('heading', {
    name: 'Proposed assignments',
  })
  expect(document.activeElement).toBe(heading)
  expect(
    fetchMock.mock.calls.some(([url]) => String(url).endsWith('/swap/review')),
  ).toBe(true)
})

it('hands an expired manager session back to the authentication flow', async () => {
  mockDashboard().mockResolvedValueOnce(Response.json({}, { status: 401 }))
  const onExpired = vi.fn()
  render(
    <ManagerDashboard
      organisation={organisation}
      onOpen={vi.fn()}
      onExpired={onExpired}
    />,
  )
  await waitFor(() => expect(onExpired).toHaveBeenCalledOnce())
  expect(screen.queryByRole('alert')).toBeNull()
})
