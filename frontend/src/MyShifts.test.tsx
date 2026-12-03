import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { MyShifts } from './MyShifts'
import { OrganisationDashboard } from './Team'
import type { Organisation } from './api'

vi.mock('./WorkspaceOverview', () => ({ WorkspaceOverview: () => null }))
vi.mock('./ManagerDashboard', () => ({ ManagerDashboard: () => null }))

const organisation: Organisation = {
  id: 'demo',
  name: 'Banksia Café',
  suburb: 'Adelaide',
  state: 'SA',
  role: 'employee',
}

function response(value: unknown) {
  return new Response(JSON.stringify(value))
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
  vi.useRealTimers()
})

it('offers role-aware bottom navigation and moves focus to the selected rota', async () => {
  vi.stubGlobal('fetch', vi.fn().mockResolvedValue(response({ shifts: [] })))
  render(
    <OrganisationDashboard organisation={organisation} onExpired={vi.fn()} />,
  )
  const bar = within(
    screen.getByRole('navigation', { name: 'Mobile workplace navigation' }),
  )
  expect(bar.getAllByRole('button')).toHaveLength(5)
  expect(
    bar.getByRole('button', { name: 'Home' }).getAttribute('aria-current'),
  ).toBe('page')
  expect(bar.queryByRole('button', { name: 'Schedule' })).toBeNull()
  const rota = bar.getByRole('button', { name: 'Rota' })
  fireEvent.click(rota)
  expect(rota.getAttribute('aria-current')).toBe('page')
  expect(document.activeElement).toBe(
    screen.getByRole('region', { name: 'My shifts workspace' }),
  )
  expect(
    await screen.findByText('No published shifts assigned to you this week.'),
  ).toBeTruthy()
})

it('offers managers mobile access to schedule, team and approvals', () => {
  render(
    <OrganisationDashboard
      organisation={{ ...organisation, role: 'manager' }}
      onExpired={vi.fn()}
    />,
  )
  const bar = within(
    screen.getByRole('navigation', { name: 'Mobile workplace navigation' }),
  )
  for (const name of ['Schedule', 'Team', 'Time Off', 'Changes']) {
    expect(bar.getByRole('button', { name })).toBeTruthy()
  }
  expect(
    screen.getByRole('navigation', { name: 'Organisation workspace' }),
  ).toBeTruthy()
})

it('shows tomorrow in Adelaide, totals published hours and supports calendar and week selection', async () => {
  vi.setSystemTime(new Date('2030-01-06T22:00:00Z'))
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(
      response({
        shifts: [
          {
            id: 'past',
            shift_date: '2030-01-07',
            start: '06:00',
            end: '08:00',
            note: null,
          },
          {
            id: 'next day',
            shift_date: '2030-01-08',
            start: '18:00',
            end: '24:00',
            note: 'Close counter',
          },
        ],
      }),
    )
    .mockResolvedValueOnce(response({ shifts: [] }))
  vi.stubGlobal('fetch', fetchMock)
  const open = vi.fn()
  render(
    <MyShifts
      organisationId="demo"
      workplace="Banksia Café"
      onAvailability={open}
      onExpired={vi.fn()}
    />,
  )
  const feature = within(
    await screen.findByRole('region', {
      name: 'Next published shift in selected week',
    }),
  )
  expect(feature.getByText(/Tomorrow.*8 Jan/)).toBeTruthy()
  expect(feature.getByText('18:00–24:00')).toBeTruthy()
  expect(feature.getByText('Close counter')).toBeTruthy()
  expect(screen.getByText('8 h')).toBeTruthy()
  expect(screen.getByText('2', { selector: 'strong' })).toBeTruthy()
  expect(screen.getAllByText('No shift')).toHaveLength(5)
  const calendar = screen.getByRole('button', { name: 'Calendar' })
  fireEvent.click(calendar)
  expect(calendar.getAttribute('aria-pressed')).toBe('true')
  fireEvent.click(screen.getByRole('button', { name: 'Availability editor' }))
  expect(open).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: 'Next week' }))
  expect(
    await screen.findByText('No published shifts assigned to you this week.'),
  ).toBeTruthy()
  expect(fetchMock.mock.calls[1][0]).toMatch(/week_start_date=2030-01-14$/)
})
