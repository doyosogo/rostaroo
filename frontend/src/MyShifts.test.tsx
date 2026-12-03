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
  expect(feature.getByText(/Tuesday,? 8 January 2030/)).toBeTruthy()
  expect(feature.getByText(/Tomorrow/)).toBeTruthy()
  expect(feature.getByText('18:00–24:00')).toBeTruthy()
  expect(feature.getByText('Close counter')).toBeTruthy()
  expect(screen.getByText('8 h')).toBeTruthy()
  expect(screen.getByText('2 scheduled shifts')).toBeTruthy()
  expect(screen.getAllByText('No shift')).toHaveLength(5)
  const list = screen.getByRole('tab', { name: 'My shifts list' })
  const calendar = screen.getByRole('tab', { name: 'Calendar' })
  list.focus()
  fireEvent.keyDown(list, { key: 'ArrowRight' })
  expect(document.activeElement).toBe(calendar)
  expect(calendar.getAttribute('aria-selected')).toBe('true')
  expect(screen.getByRole('tabpanel', { name: 'Calendar' })).toBeTruthy()
  fireEvent.keyDown(calendar, { key: 'Home' })
  expect(document.activeElement).toBe(list)
  expect(list.getAttribute('aria-selected')).toBe('true')
  fireEvent.click(calendar)
  expect(
    screen.getByRole('list', { name: 'Published assignments by day' })
      .className,
  ).toContain('shifts-calendar')
  fireEvent.click(screen.getByRole('button', { name: 'Availability editor' }))
  expect(open).toHaveBeenCalledOnce()
  fireEvent.click(screen.getByRole('button', { name: 'Next week' }))
  expect(
    await screen.findByText('No published shifts assigned to you this week.'),
  ).toBeTruthy()
  expect(fetchMock.mock.calls[1][0]).toMatch(/week_start_date=2030-01-14$/)
})

it('selects the Monday of a chosen date and keeps multiple shifts on the same day', async () => {
  vi.setSystemTime(new Date('2030-01-06T22:00:00Z'))
  const fetchMock = vi
    .fn()
    .mockResolvedValueOnce(response({ shifts: [], history: [] }))
    .mockResolvedValueOnce(
      response({
        shifts: [
          {
            id: 'first',
            shift_date: '2030-01-16',
            start: '08:00',
            end: '10:30',
            note: 'Prep',
          },
          {
            id: 'second',
            shift_date: '2030-01-16',
            start: '12:00',
            end: '15:15',
            note: 'Service',
          },
        ],
        history: [],
      }),
    )
    .mockResolvedValueOnce(response({ shifts: [], history: [] }))
    .mockResolvedValueOnce(response({ shifts: [], history: [] }))
  vi.stubGlobal('fetch', fetchMock)
  render(<MyShifts organisationId="demo" onExpired={vi.fn()} />)
  const publication = () =>
    within(screen.getByRole('region', { name: 'Roster publication' }))
  expect(await screen.findByText('Publication unconfirmed')).toBeTruthy()
  expect(publication().queryByText('Published')).toBeNull()
  expect(
    screen.getByText('No upcoming published shifts in the selected week.'),
  ).toBeTruthy()
  expect(screen.getAllByText('No shift')).toHaveLength(7)

  const picker = screen.getByRole('button', { name: 'Select week' })
  fireEvent.click(picker)
  fireEvent.change(screen.getByLabelText('Choose a date in the week'), {
    target: { value: '2030-01-16' },
  })
  fireEvent.click(screen.getByRole('button', { name: 'Go to week' }))
  expect(document.activeElement).toBe(picker)
  expect(picker.getAttribute('aria-expanded')).toBe('false')

  expect(await screen.findByText('5 h 45 min')).toBeTruthy()
  expect(publication().getByText('Published')).toBeTruthy()
  expect(screen.getByText('Selected week')).toBeTruthy()
  const days = within(
    screen.getByRole('list', { name: 'Published assignments by day' }),
  )
  const wednesday = days
    .getByRole('heading', { name: 'Wed, 16 Jan' })
    .closest('li')!
  const rows = within(wednesday)
  expect(rows.getByText('08:00–10:30')).toBeTruthy()
  expect(rows.getByText('12:00–15:15')).toBeTruthy()
  expect(rows.getByText('Service')).toBeTruthy()
  expect(fetchMock.mock.calls[1][0]).toMatch(/week_start_date=2030-01-14$/)

  fireEvent.click(screen.getByRole('button', { name: 'This week' }))
  expect(await screen.findByText('Publication unconfirmed')).toBeTruthy()
  expect(fetchMock.mock.calls[2][0]).toMatch(/week_start_date=2030-01-07$/)
  fireEvent.click(screen.getByRole('button', { name: 'Previous week' }))
  expect(await screen.findByText('Publication unconfirmed')).toBeTruthy()
  expect(fetchMock.mock.calls[3][0]).toMatch(/week_start_date=2029-12-31$/)
})
