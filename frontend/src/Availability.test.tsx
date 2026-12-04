import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { Organisation, WeeklyAvailability } from './api'
import { OrganisationDashboard } from './Team'

// Workflow tests isolate the landing-page requests from the workflow under test.
vi.mock('./WorkspaceOverview', () => ({ WorkspaceOverview: () => null }))
vi.mock('./ManagerDashboard', () => ({ ManagerDashboard: () => null }))

const organisation: Organisation = {
  id: 'synthetic-organisation',
  name: 'Example Cafe',
  suburb: 'Adelaide',
  state: 'SA',
  role: 'employee',
}
const notSubmitted: WeeklyAvailability = {
  timezone: 'Australia/Adelaide',
  updated_at: null,
  days: null,
}
const submitted: WeeklyAvailability = {
  ...notSubmitted,
  updated_at: '2026-01-01T00:00:00Z',
  days: Array.from({ length: 7 }, (_, index) => ({
    weekday: index + 1,
    intervals: index === 0 ? [{ start: '09:00', end: '24:00' }] : [],
  })),
}

function response(status: number, data: unknown) {
  return new Response(JSON.stringify(data), { status })
}

function dashboard(role: Organisation['role'] = 'employee') {
  render(
    <OrganisationDashboard
      organisation={{ ...organisation, role }}
      onExpired={vi.fn()}
    />,
  )
}

function stubOwn(availability: WeeklyAvailability = notSubmitted) {
  const fetchMock = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(response(200, availability))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

async function openEditor() {
  dashboard()
  fireEvent.click(screen.getByRole('button', { name: 'My availability' }))
  await screen.findByRole('group', { name: 'Monday' })
}

function edit(name: string, value: string) {
  fireEvent.change(screen.getByRole('textbox', { name }), { target: { value } })
}

function save() {
  fireEvent.click(screen.getByRole('button', { name: 'Save availability' }))
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('loads the seven-day editor and distinguishes an unsubmitted week', async () => {
  stubOwn()
  dashboard()
  expect(screen.queryByRole('button', { name: 'Team availability' })).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'My availability' }))
  expect(screen.getByRole('status').textContent).toMatch(/Loading availability/)
  expect(
    await screen.findByText('Availability not submitted yet.'),
  ).toBeTruthy()
  expect(screen.getAllByRole('group')).toHaveLength(7)
  expect(screen.getByRole('group', { name: 'Sunday' })).toBeTruthy()
})

it('toggles a day and lets the member add and remove intervals', async () => {
  stubOwn()
  await openEditor()
  const day = within(screen.getByRole('group', { name: 'Friday' }))
  const toggle = day.getByRole<HTMLInputElement>('checkbox', {
    name: 'Friday available',
  })
  expect(toggle.checked).toBe(false)
  fireEvent.click(toggle)
  expect(toggle.checked).toBe(true)
  fireEvent.click(day.getByRole('button', { name: 'Add Friday interval' }))
  expect(day.getAllByRole('textbox')).toHaveLength(4)
  fireEvent.click(day.getByRole('button', { name: 'Remove Friday interval 2' }))
  expect(day.getAllByRole('textbox')).toHaveLength(2)
  fireEvent.click(toggle)
  expect(day.queryByRole('textbox')).toBeNull()
  expect(day.getByText('Unavailable')).toBeTruthy()
})

it('rejects overlaps before sending a PUT', async () => {
  const fetchMock = stubOwn(submitted)
  await openEditor()
  fireEvent.click(screen.getByRole('button', { name: 'Add Monday interval' }))
  edit('Monday start time 2', '12:00')
  edit('Monday end time 2', '14:00')
  save()
  expect(screen.getByRole('alert').textContent).toBe(
    'Time intervals cannot overlap.',
  )
  expect(fetchMock).toHaveBeenCalledTimes(1)
})

it('restores saved hours including midnight and saves the complete replacement', async () => {
  const fetchMock = stubOwn(submitted).mockResolvedValueOnce(
    response(200, {
      ...submitted,
      days: submitted.days!.map((day) =>
        day.weekday === 1 ? { ...day, intervals: [] } : day,
      ),
    }),
  )
  await openEditor()
  expect(
    screen.getByRole<HTMLInputElement>('textbox', { name: 'Monday end time 1' })
      .value,
  ).toBe('24:00')
  expect(screen.queryByText('Availability not submitted yet.')).toBeNull()
  fireEvent.click(screen.getByRole('checkbox', { name: 'Monday available' }))
  save()
  expect(await screen.findByText('Availability saved.')).toBeTruthy()
  const [, options] = fetchMock.mock.calls[1]
  expect(options).toEqual(
    expect.objectContaining({
      method: 'PUT',
      credentials: 'include',
      headers: expect.objectContaining({ 'X-Rostaroo-CSRF': '1' }),
    }),
  )
  const body = JSON.parse(String(options?.body))
  expect(body.days).toHaveLength(7)
  expect(body.days[0]).toEqual({ weekday: 1, intervals: [] })
})

it('keeps a failed save editable and confirms before closing unsaved changes', async () => {
  stubOwn(submitted).mockResolvedValueOnce(response(500, {}))
  const confirm = vi
    .spyOn(window, 'confirm')
    .mockReturnValueOnce(false)
    .mockReturnValueOnce(true)
  await openEditor()
  edit('Monday start time 1', '10:00')
  save()
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Something went wrong. Please try again.',
  )
  expect(
    screen.getByRole<HTMLInputElement>('textbox', {
      name: 'Monday start time 1',
    }).value,
  ).toBe('10:00')
  fireEvent.click(screen.getByRole('button', { name: 'Close editor' }))
  expect(screen.getByRole('group', { name: 'Monday' })).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Close editor' }))
  expect(screen.queryByRole('group', { name: 'Monday' })).toBeNull()
  expect(confirm).toHaveBeenCalledTimes(2)
})

it.each(['owner', 'manager'] as const)(
  'shows the read-only team view for a %s',
  async (role) => {
    const fetchMock = vi.fn<typeof globalThis.fetch>().mockResolvedValueOnce(
      response(200, [
        {
          id: 'first',
          email: 'first@example.com',
          role: 'employee',
          availability: submitted,
        },
        {
          id: 'second',
          email: 'second@example.com',
          role: 'manager',
          availability: notSubmitted,
        },
      ]),
    )
    vi.stubGlobal('fetch', fetchMock)
    dashboard(role)
    fireEvent.click(screen.getByRole('button', { name: 'Team availability' }))
    const grid = within(
      await screen.findByRole('table', { name: 'Weekly availability' }),
    )
    expect(grid.getAllByRole('columnheader')).toHaveLength(8)
    const first = within(
      grid.getByRole('rowheader', { name: /first@example.com/ }).closest('tr')!,
    )
    const second = within(
      grid
        .getByRole('rowheader', { name: /second@example.com/ })
        .closest('tr')!,
    )
    expect(first.getByText('employee')).toBeTruthy()
    expect(second.getByText('manager')).toBeTruthy()
    expect(first.getByText('09:00–24:00')).toBeTruthy()
    expect(first.getAllByText('Unavailable')).toHaveLength(6)
    expect(second.getAllByText('Not submitted')).toHaveLength(7)
    expect(second.queryByText('Unavailable')).toBeNull()
    const overview = within(screen.getByLabelText('Availability overview'))
    expect(
      overview.getByText('Submitted availability').parentElement?.textContent,
    ).toBe('Submitted availability1')
    expect(
      overview.getByText('Missing submissions').parentElement?.textContent,
    ).toBe('Missing submissions1')
    fireEvent.change(screen.getByLabelText('Availability day'), {
      target: { value: '1' },
    })
    expect(first.getAllByRole('cell')[1].getAttribute('data-roster-day')).toBe(
      'selected',
    )
    expect(fetchMock).toHaveBeenCalledTimes(1)
    expect(
      screen.queryByRole('button', { name: 'Save availability' }),
    ).toBeNull()
  },
)

it('retries the manager availability request and distinguishes an empty team from an error', async () => {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(response(500, {}))
    .mockResolvedValueOnce(response(200, []))
  vi.stubGlobal('fetch', fetchMock)
  dashboard('manager')
  fireEvent.click(screen.getByRole('button', { name: 'Team availability' }))
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Something went wrong. Please try again.',
  )
  expect(screen.queryByText('No team members yet.')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByText('No team members yet.')).toBeTruthy()
  expect(screen.queryByRole('table')).toBeNull()
  expect(
    fetchMock.mock.calls.map(([url]) => String(url).split('/availability')[1]),
  ).toEqual(['/team', '/team'])
})

it('keeps missing weekdays neutral until edited and retains changes after a failed save', async () => {
  const fetchMock = stubOwn().mockResolvedValueOnce(response(500, {}))
  await openEditor()
  const monday = within(screen.getByRole('group', { name: 'Monday' }))
  const tuesday = within(screen.getByRole('group', { name: 'Tuesday' }))
  expect(monday.getByText('Not submitted')).toBeTruthy()
  expect(monday.queryByText('Unavailable')).toBeNull()
  fireEvent.click(monday.getByRole('checkbox', { name: 'Monday available' }))
  expect(monday.getByText('Available')).toBeTruthy()
  expect(tuesday.getByText('Not submitted')).toBeTruthy()
  edit('Monday start time 1', '08:00')
  edit('Monday end time 1', '12:00')
  save()
  expect(await screen.findByRole('alert')).toBeTruthy()
  expect(screen.getByText('Unsaved changes')).toBeTruthy()
  expect(screen.queryByText('Availability saved.')).toBeNull()
  expect(fetchMock).toHaveBeenCalledTimes(2)
})
