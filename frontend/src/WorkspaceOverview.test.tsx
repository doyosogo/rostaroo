import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { Organisation } from './api'
import { OrganisationDashboard } from './Team'

const organisation: Organisation = {
  id: 'test-org',
  name: 'Example Cafe',
  suburb: 'Adelaide',
  state: 'SA',
  role: 'owner',
}

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status })
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('opens and closes mobile navigation and selects a labelled workspace view', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reply([]))
      .mockResolvedValueOnce(reply([]))
      .mockResolvedValueOnce(reply([]))
      .mockResolvedValueOnce(reply([]))
      .mockResolvedValueOnce(reply({ shifts: [] })),
  )
  render(
    <OrganisationDashboard organisation={organisation} onExpired={vi.fn()} />,
  )
  const menu = screen.getByRole('button', { name: 'Menu · Overview' })
  const nav = screen.getByRole('navigation', { name: 'Organisation workspace' })
  expect(
    within(nav)
      .getByRole('button', { name: 'Overview' })
      .getAttribute('aria-current'),
  ).toBe('page')
  expect(menu.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(menu)
  expect(menu.getAttribute('aria-expanded')).toBe('true')
  fireEvent.keyDown(within(nav).getByRole('button', { name: 'My shifts' }), {
    key: 'Escape',
  })
  expect(menu.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(menu)
  await screen.findByText('No roster yet')
  fireEvent.click(menu)
  fireEvent.click(within(nav).getByRole('button', { name: 'My shifts' }))
  expect(menu.getAttribute('aria-expanded')).toBe('false')
  expect(
    within(nav)
      .getByRole('button', { name: 'Hide my shifts' })
      .getAttribute('aria-current'),
  ).toBe('page')
  expect(document.activeElement).toBe(
    nav.ownerDocument.getElementById('workspace-view'),
  )
})

it('loads an employee overview using personal endpoints and shows empty states', async () => {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(reply({ shifts: [] }))
    .mockResolvedValueOnce(reply({ days: null }))
    .mockResolvedValueOnce(reply({ shifts: [] }))
    .mockResolvedValueOnce(reply({ shifts: [] }))
  vi.stubGlobal('fetch', fetchMock)
  render(
    <OrganisationDashboard
      organisation={{ ...organisation, role: 'employee' }}
      onExpired={vi.fn()}
    />,
  )
  expect(screen.getByRole('status').textContent).toBe('Loading overview…')
  expect(
    await screen.findByText(
      'No upcoming published shifts in the three-week view.',
    ),
  ).toBeTruthy()
  expect(screen.getByText('Not submitted yet')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Weekly roster' })).toBeNull()
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
    expect.stringContaining('/my-shifts?'),
    expect.stringContaining('/availability/me'),
    expect.stringContaining('/my-shifts?'),
    expect.stringContaining('/my-shifts?'),
  ])
})

it('reports overview errors and reloads real management data on retry', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reply({}, 500))
      .mockResolvedValueOnce(reply([]))
      .mockResolvedValueOnce(reply([]))
      .mockResolvedValueOnce(reply([]))
      .mockResolvedValueOnce(
        reply([{ id: 'member', email: 'staff@example.com' }]),
      )
      .mockResolvedValueOnce(reply([{ id: 'roster', status: 'published' }]))
      .mockResolvedValueOnce(reply([]))
      .mockResolvedValueOnce(reply([]))
      .mockResolvedValueOnce(
        reply({ id: 'roster', status: 'published', shifts: [] }),
      ),
  )
  render(
    <OrganisationDashboard organisation={organisation} onExpired={vi.fn()} />,
  )
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Could not load the overview.',
  )
  fireEvent.click(screen.getByRole('button', { name: 'Retry overview' }))
  expect(await screen.findByText('Published roster')).toBeTruthy()
  expect(screen.getAllByText('1')).toHaveLength(2)
})

it('skips past Adelaide shifts, stops on the next populated week and opens the existing employee action', async () => {
  // UTC is still Sunday when Adelaide reaches Monday morning.
  vi.setSystemTime(new Date('2030-01-06T22:00:00Z'))
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(
      reply({
        shifts: [
          {
            id: 'past',
            shift_date: '2030-01-07',
            start: '07:00',
            end: '08:00',
          },
        ],
      }),
    )
    .mockResolvedValueOnce(reply({ days: null }))
    .mockResolvedValueOnce(
      reply({
        shifts: [
          {
            id: 'later',
            shift_date: '2030-01-15',
            start: '08:00',
            end: '09:00',
          },
          {
            id: 'next',
            shift_date: '2030-01-14',
            start: '09:00',
            end: '11:30',
            note: 'Coffee counter',
          },
        ],
      }),
    )
    .mockResolvedValueOnce(reply({ shifts: [] }))
  vi.stubGlobal('fetch', fetchMock)
  render(
    <OrganisationDashboard
      organisation={{ ...organisation, role: 'employee' }}
      accountEmail="banksia.worker@example.com"
      onExpired={vi.fn()}
    />,
  )
  expect(
    screen.getByRole('heading', { name: 'Hello, banksia.worker' }),
  ).toBeTruthy()
  expect(screen.getByText(/Monday,? 7 January 2030 · Adelaide/)).toBeTruthy()
  const next = await screen.findByRole('region', {
    name: 'Next published shift',
  })
  expect(within(next).getByText(/Monday,? 14 January 2030/)).toBeTruthy()
  expect(within(next).getByText('09:00–11:30 · 2 h 30 min')).toBeTruthy()
  expect(within(next).getByText('Coffee counter')).toBeTruthy()
  expect(fetchMock).toHaveBeenCalledTimes(3)
  expect(fetchMock.mock.calls[0][0]).toMatch(
    /include_history=false&week_start_date=2030-01-07$/,
  )
  expect(fetchMock.mock.calls[2][0]).toMatch(
    /include_history=false&week_start_date=2030-01-14$/,
  )

  const actions = screen.getByRole('group', { name: 'Quick actions' })
  expect(within(actions).getAllByRole('button')).toHaveLength(4)
  expect(
    within(actions).queryByRole('button', { name: 'Weekly Roster' }),
  ).toBeNull()
  fireEvent.click(within(actions).getByRole('button', { name: 'My Shifts' }))
  expect(await screen.findByRole('heading', { name: 'My shifts' })).toBeTruthy()
})
