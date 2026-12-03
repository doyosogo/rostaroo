import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { Organisation, TimeOffRequest } from './api'
import { OrganisationDashboard } from './Team'

// Workflow tests isolate the landing-page requests from the workflow under test.
vi.mock('./WorkspaceOverview', () => ({ WorkspaceOverview: () => null }))
vi.mock('./ManagerDashboard', () => ({ ManagerDashboard: () => null }))

const organisation: Organisation = {
  id: 'synthetic-org',
  name: 'Example Cafe',
  suburb: 'Adelaide',
  state: 'SA',
  role: 'employee',
}
const pending: TimeOffRequest = {
  id: 'synthetic-request',
  start_date: '2030-01-07',
  end_date: '2030-01-08',
  status: 'pending',
  employee_note: null,
  manager_response: null,
  created_at: '2030-01-01T00:00:00Z',
  resolved_at: null,
}
const review = {
  ...pending,
  requester_email: 'staff@example.com',
  requester_role: 'employee',
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status })
}

function open(role: Organisation['role'], management = false) {
  render(
    <OrganisationDashboard
      organisation={{ ...organisation, role }}
      onExpired={vi.fn()}
    />,
  )
  fireEvent.click(
    screen.getByRole('button', {
      name: management ? 'Time-off requests' : 'My time off',
    }),
  )
}

function edit(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it('loads personal history, validates dates and submits a request with CSRF', async () => {
  const fetchMock = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(json(200, []))
    .mockResolvedValueOnce(json(201, pending))
    .mockResolvedValueOnce(json(200, [pending]))
  vi.stubGlobal('fetch', fetchMock)
  open('employee')
  expect(screen.queryByRole('button', { name: 'Time-off requests' })).toBeNull()
  expect(screen.getByText('Loading time-off requests…')).toBeTruthy()
  expect(await screen.findByText('No time-off requests yet.')).toBeTruthy()
  const submit = screen.getByRole('button', { name: 'Submit request' })
  edit('Start date', pending.end_date)
  edit('End date', pending.start_date)
  fireEvent.click(submit)
  expect(screen.getByRole('alert').textContent).toMatch(/end date on or after/)
  expect(fetchMock).toHaveBeenCalledTimes(1)
  edit('Start date', pending.start_date)
  fireEvent.click(submit)
  expect(await screen.findByText('Time-off request submitted.')).toBeTruthy()
  expect(await screen.findByText('pending')).toBeTruthy()
  expect(fetchMock.mock.calls[1][1]).toEqual(
    expect.objectContaining({
      method: 'POST',
      credentials: 'include',
      headers: expect.objectContaining({ 'X-Rostaroo-CSRF': '1' }),
    }),
  )
})

it('confirms withdrawal and shows terminal statuses without withdrawal controls', async () => {
  const withdrawn = { ...pending, status: 'withdrawn' }
  const fetchMock = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(json(200, [pending]))
    .mockResolvedValueOnce(json(200, withdrawn))
    .mockResolvedValueOnce(
      json(200, [
        withdrawn,
        { ...pending, id: 'approved', status: 'approved' },
        { ...pending, id: 'declined', status: 'declined' },
      ]),
    )
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(window, 'confirm')
    .mockReturnValueOnce(false)
    .mockReturnValueOnce(true)
  open('employee')
  const button = await screen.findByRole('button', { name: 'Withdraw request' })
  fireEvent.click(button)
  expect(fetchMock).toHaveBeenCalledTimes(1)
  fireEvent.click(button)
  expect(await screen.findByText('withdrawn')).toBeTruthy()
  expect(screen.getByText('approved')).toBeTruthy()
  expect(screen.getByText('declined')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Withdraw request' })).toBeNull()
})

it.each([
  ['owner', 'Approve', 'approved'],
  ['manager', 'Decline', 'declined'],
] as const)(
  'lets a %s confirm a decision on a reviewable request',
  async (role, action, result) => {
    const fetchMock = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(json(200, [review]))
      .mockResolvedValueOnce(json(200, { ...pending, status: result }))
      .mockResolvedValueOnce(json(200, []))
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(window, 'confirm')
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true)
    open(role, true)
    expect(await screen.findByText(/staff@example.com/)).toBeTruthy()
    const button = screen.getByRole('button', { name: action })
    fireEvent.click(button)
    expect(fetchMock).toHaveBeenCalledTimes(1)
    fireEvent.click(button)
    expect(await screen.findByText(`Request ${result}.`)).toBeTruthy()
    expect(await screen.findByText('No requests match this view.')).toBeTruthy()
    expect(JSON.parse(String(fetchMock.mock.calls[1][1]?.body)).status).toBe(
      result,
    )
  },
)

it('shows approval conflicts and can load upcoming approved time off', async () => {
  const fetchMock = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(json(200, [review]))
    .mockResolvedValueOnce(
      json(409, {
        detail:
          'Assigned shifts conflict on 2030-01-07 (published). Published rosters are read-only.',
      }),
    )
    .mockResolvedValueOnce(json(200, [{ ...review, status: 'approved' }]))
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  open('owner', true)
  fireEvent.click(await screen.findByRole('button', { name: 'Approve' }))
  expect((await screen.findByRole('alert')).textContent).toMatch(
    /2030-01-07.*read-only/,
  )
  expect(screen.getByText('pending')).toBeTruthy()
  edit('Show requests', 'upcoming')
  expect(await screen.findByText('approved')).toBeTruthy()
  expect(fetchMock.mock.calls[2][0]).toMatch(/upcoming=true$/)
  expect(screen.queryByRole('button', { name: 'Approve' })).toBeNull()
})
