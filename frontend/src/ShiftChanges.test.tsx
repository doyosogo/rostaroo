import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import { ManageShiftChanges, PersonalShiftChanges } from './ShiftChanges'
import { OrganisationDashboard } from './Team'
import type { ChangeReview, PersonalShift, ShiftChange } from './api'

// Workflow tests isolate the landing-page requests from the workflow under test.
vi.mock('./WorkspaceOverview', () => ({ WorkspaceOverview: () => null }))

const org = 'synthetic-org'
const onExpired = () => undefined
const shift: PersonalShift = {
  id: 'synthetic-shift',
  shift_date: '2030-01-07',
  start: '09:00',
  end: '12:00',
  note: null,
}
const member = { id: 'synthetic-colleague', email: 'target@example.com' }
const row: ShiftChange = {
  id: 'synthetic-request',
  status: 'pending_target',
  request_type: 'swap',
  week_start_date: '2030-01-07',
  roster_revision: 1,
  approved_revision: null,
  requester_id: 'synthetic-member',
  requester_email: 'requester@example.com',
  target_id: member.id,
  target_email: member.email,
  source_shift_id: shift.id,
  target_shift_id: null,
  source_snapshot: { ...shift, assigned_user_id: 'synthetic-member' },
  target_snapshot: null,
  note: null,
  manager_response: null,
  target_accepted_at: null,
}
const consented: ShiftChange = {
  ...row,
  status: 'pending_manager',
  target_accepted_at: '2030-01-07T00:00:00Z',
}
const review: ChangeReview = {
  request: consented,
  can_decide: true,
  proposed: [{ ...row.source_snapshot, assigned_user_id: member.id }],
  availability: ['not_submitted'],
  conflicts: [],
}

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status })
}

function mockPersonal(
  incoming: ShiftChange[] = [],
  outgoing: ShiftChange[] = [],
) {
  const fetchMock = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(reply(incoming))
    .mockResolvedValueOnce(reply(outgoing))
    .mockResolvedValueOnce(reply([member]))
  vi.stubGlobal('fetch', fetchMock)
  return fetchMock
}

function reloadPersonal(
  mock: ReturnType<typeof mockPersonal>,
  incoming: ShiftChange[] = [],
  outgoing: ShiftChange[] = [],
) {
  return mock
    .mockResolvedValueOnce(reply(incoming))
    .mockResolvedValueOnce(reply(outgoing))
    .mockResolvedValueOnce(reply([member]))
}

function personal(shifts = [shift]) {
  render(
    <PersonalShiftChanges
      organisationId={org}
      onExpired={onExpired}
      shifts={shifts}
    />,
  )
}

function choose(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

afterEach(() => {
  cleanup()
  vi.restoreAllMocks()
  vi.unstubAllGlobals()
})

it.each(['cover', 'swap'] as const)(
  'validates and reviews a %s request before sending it',
  async (kind) => {
    const fetchMock = mockPersonal().mockResolvedValueOnce(
      reply({ ...row, request_type: kind }, 201),
    )
    reloadPersonal(fetchMock, [], [{ ...row, request_type: kind }])
    personal()
    expect(screen.getByText('Loading shift requests…')).toBeTruthy()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Review request' }),
    )
    expect(screen.getByRole('alert').textContent).toMatch(
      /Select one of your shifts and a colleague/,
    )
    choose('Request type', kind)
    choose('Your shift', shift.id)
    choose('Colleague', member.id)
    fireEvent.click(screen.getByRole('button', { name: 'Review request' }))
    expect(fetchMock).toHaveBeenCalledTimes(3)
    expect(
      screen.getByRole('region', { name: 'Confirm shift request' }),
    ).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: 'Send request' }))
    expect(await screen.findByText('Request sent.')).toBeTruthy()
    expect(await screen.findByText(/Awaiting colleague/)).toBeTruthy()
    expect(fetchMock.mock.calls[3][1]).toMatchObject({
      method: 'POST',
      credentials: 'include',
      headers: expect.objectContaining({ 'X-Rostaroo-CSRF': '1' }),
    })
    expect(JSON.parse(String(fetchMock.mock.calls[3][1]?.body))).toMatchObject({
      request_type: kind,
      source_shift_id: shift.id,
      target_id: member.id,
    })
  },
)

it('lets only the targeted swap responder choose one of their own shifts', async () => {
  const offered = { ...shift, id: 'own-counterpart', shift_date: '2030-01-08' }
  const fetchMock = mockPersonal([row])
    .mockResolvedValueOnce(reply({ shifts: [offered] }))
    .mockResolvedValueOnce(reply(consented))
  reloadPersonal(fetchMock, [consented])
  personal([])
  fireEvent.click(await screen.findByRole('button', { name: 'Respond' }))
  const accept = screen.getByRole<HTMLButtonElement>('button', {
    name: 'Accept request',
  })
  expect(accept.disabled).toBe(true)
  await screen.findByRole('option', { name: /2030-01-08/ })
  expect(screen.queryByRole('option', { name: /2030-01-07/ })).toBeNull()
  choose('Your shift to offer', offered.id)
  fireEvent.click(accept)
  expect(
    await screen.findByText('Accepted. Awaiting manager approval.'),
  ).toBeTruthy()
  expect(fetchMock.mock.calls[3][0]).toMatch(
    /\/my-shifts\?.*week_start_date=2030-01-07$/,
  )
  expect(JSON.parse(String(fetchMock.mock.calls[4][1]?.body))).toEqual({
    decision: 'accept',
    target_shift_id: offered.id,
  })
})

it('declines incoming requests and confirms outgoing withdrawal', async () => {
  const incoming = { ...row, request_type: 'cover' as const }
  const outgoing = { ...row, id: 'synthetic-outgoing' }
  const fetchMock = mockPersonal([incoming], [outgoing]).mockResolvedValueOnce(
    reply({ ...incoming, status: 'declined' }),
  )
  reloadPersonal(fetchMock, [{ ...incoming, status: 'declined' }], [outgoing])
  fetchMock.mockResolvedValueOnce(reply({ ...outgoing, status: 'withdrawn' }))
  reloadPersonal(
    fetchMock,
    [{ ...incoming, status: 'declined' }],
    [{ ...outgoing, status: 'withdrawn' }],
  )
  vi.spyOn(window, 'confirm')
    .mockReturnValueOnce(false)
    .mockReturnValueOnce(true)
  personal()
  fireEvent.click(await screen.findByRole('button', { name: 'Respond' }))
  fireEvent.click(screen.getByRole('button', { name: 'Decline request' }))
  expect(await screen.findByText('Request declined.')).toBeTruthy()
  const withdraw = await screen.findByRole('button', {
    name: 'Withdraw request',
  })
  fireEvent.click(withdraw)
  expect(fetchMock).toHaveBeenCalledTimes(7)
  fireEvent.click(withdraw)
  expect(await screen.findByText('Request withdrawn.')).toBeTruthy()
})

it.each(['approve', 'decline'] as const)(
  'shows consent and warnings and confirms a manager %s action',
  async (decision) => {
    const savedStatus = decision === 'approve' ? 'approved' : 'declined'
    const fetchMock = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(reply([consented]))
      .mockResolvedValueOnce(reply(review))
      .mockResolvedValueOnce(reply({ ...consented, status: savedStatus }))
      .mockResolvedValueOnce(reply([{ ...consented, status: savedStatus }]))
    vi.stubGlobal('fetch', fetchMock)
    vi.spyOn(window, 'confirm')
      .mockReturnValueOnce(false)
      .mockReturnValueOnce(true)
    render(<ManageShiftChanges organisationId={org} onExpired={onExpired} />)
    expect(screen.getByText('Loading manager requests…')).toBeTruthy()
    fireEvent.click(
      await screen.findByRole('button', { name: 'Review request' }),
    )
    expect(screen.getByText('Colleague consent recorded.')).toBeTruthy()
    const panel = await screen.findByRole('region', {
      name: 'Proposed assignments',
    })
    expect(within(panel).getByText(/Availability not submitted/)).toBeTruthy()
    const approve = within(panel).getByRole<HTMLButtonElement>('button', {
      name: 'Approve shift change',
    })
    expect(approve.disabled).toBe(true)
    fireEvent.click(within(panel).getByRole('checkbox'))
    const button =
      decision === 'approve'
        ? approve
        : within(panel).getByRole('button', { name: 'Decline shift change' })
    fireEvent.click(button)
    expect(fetchMock).toHaveBeenCalledTimes(2)
    fireEvent.click(button)
    expect(
      await screen.findByText(
        decision === 'approve'
          ? /published schedule has changed/
          : 'Request declined.',
      ),
    ).toBeTruthy()
    expect(JSON.parse(String(fetchMock.mock.calls[2][1]?.body))).toMatchObject({
      decision,
      revision: 1,
    })
  },
)

it('shows a stale revision error and requires manager reload', async () => {
  const fetchMock = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(reply([consented]))
    .mockResolvedValueOnce(reply({ ...review, availability: ['within_hours'] }))
    .mockResolvedValueOnce(
      reply(
        { detail: 'The published roster changed. Reload before deciding.' },
        409,
      ),
    )
  vi.stubGlobal('fetch', fetchMock)
  vi.spyOn(window, 'confirm').mockReturnValue(true)
  render(<ManageShiftChanges organisationId={org} onExpired={onExpired} />)
  fireEvent.click(await screen.findByRole('button', { name: 'Review request' }))
  fireEvent.click(
    await screen.findByRole('button', { name: 'Approve shift change' }),
  )
  expect((await screen.findByRole('alert')).textContent).toMatch(
    /Reload before deciding/,
  )
  expect(
    screen.queryByRole('button', { name: 'Approve shift change' }),
  ).toBeNull()
  expect(
    screen.getByRole('button', { name: 'Reload shift requests' }),
  ).toBeTruthy()
})

it('keeps manager operations out of the employee dashboard', () => {
  render(
    <OrganisationDashboard
      organisation={{
        id: org,
        name: 'Example Cafe',
        suburb: 'Adelaide',
        state: 'SA',
        role: 'employee',
      }}
      onExpired={onExpired}
    />,
  )
  expect(
    screen.queryByRole('button', { name: 'Shift change requests' }),
  ).toBeNull()
  expect(screen.getByRole('button', { name: 'My shifts' })).toBeTruthy()
})

it('returns from review with Escape, preserving the proposal fields and focus', async () => {
  const fetchMock = mockPersonal()
  personal()
  const opener = await screen.findByRole('button', { name: 'Review request' })
  choose('Request type', 'swap')
  choose('Your shift', shift.id)
  choose('Colleague', member.id)
  choose('Optional request note', 'Synthetic note')
  fireEvent.click(opener)
  const heading = screen.getByRole('heading', { name: 'Confirm shift request' })
  expect(document.activeElement).toBe(heading)
  fireEvent.keyDown(heading, { key: 'Escape' })
  expect(document.activeElement).toBe(opener)
  expect(screen.getByLabelText<HTMLSelectElement>('Your shift').value).toBe(
    shift.id,
  )
  expect(
    screen.getByLabelText<HTMLInputElement>('Optional request note').value,
  ).toBe('Synthetic note')
  expect(fetchMock).toHaveBeenCalledTimes(3)
})

it('labels a shift reserved by an active outgoing request and prevents another proposal', async () => {
  const fetchMock = mockPersonal([], [consented])
  personal()
  const outgoing = await screen.findByRole('region', {
    name: 'Outgoing requests',
  })
  expect(within(outgoing).getByText(/Awaiting manager/)).toBeTruthy()
  expect(screen.getByRole('region', { name: 'Incoming requests' })).toBeTruthy()
  expect(
    screen.getByRole<HTMLOptionElement>('option', { name: /Active request/ })
      .disabled,
  ).toBe(true)
  const form = screen.getByRole('region', { name: 'Create a request' })
  expect(
    within(form).getByRole<HTMLButtonElement>('button', {
      name: 'Review request',
    }).disabled,
  ).toBe(true)
  expect(screen.getByText(/Check Incoming or Outgoing requests/)).toBeTruthy()
  expect(fetchMock).toHaveBeenCalledTimes(3)
})

it('shows both sides of a consented swap and keeps blocking conflicts visible after acknowledgement', async () => {
  const target = {
    ...row.source_snapshot,
    assigned_user_id: member.id,
    start: '13:00',
    end: '16:00',
    note: 'Counter service',
  }
  const swap = { ...consented, target_snapshot: target }
  const cover = { ...consented, id: 'cover', request_type: 'cover' }
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(reply([swap, cover]))
    .mockResolvedValueOnce(
      reply({
        ...review,
        request: swap,
        proposed: [
          { ...swap.source_snapshot, assigned_user_id: member.id },
          { ...target, assigned_user_id: row.requester_id },
        ],
        availability: ['outside_hours', 'within_hours'],
        conflicts: ['The colleague has approved time off.'],
      }),
    )
  vi.stubGlobal('fetch', fetchMock)
  render(<ManageShiftChanges organisationId={org} onExpired={onExpired} />)
  const opener = within(
    (await screen.findByRole('heading', { name: 'Shift swap' })).closest('li')!,
  ).getByRole('button', { name: 'Review request' })
  expect(screen.getByRole('heading', { name: 'Shift cover' })).toBeTruthy()
  fireEvent.click(opener)
  const panel = within(
    await screen.findByRole('region', { name: 'Proposed assignments' }),
  )
  const before = within(
    panel.getByRole('heading', { name: 'Original assignments' }).parentElement!,
  )
  const after = within(
    panel.getByRole('heading', { name: 'After approval' }).parentElement!,
  )
  for (const section of [before, after]) {
    expect(section.getByText('target@example.com')).toBeTruthy()
    expect(section.getByText('requester@example.com')).toBeTruthy()
    expect(section.getByText('Counter service')).toBeTruthy()
  }
  expect(
    after.getByText(/Warning: Outside submitted availability/),
  ).toBeTruthy()
  expect(panel.getByRole('alert').textContent).toContain('approved time off')
  fireEvent.click(panel.getByRole('checkbox'))
  expect(
    panel.getByRole<HTMLButtonElement>('button', {
      name: 'Approve shift change',
    }).disabled,
  ).toBe(true)
  expect(
    panel.getByRole<HTMLButtonElement>('button', {
      name: 'Decline shift change',
    }).disabled,
  ).toBe(false)
  fireEvent.keyDown(
    panel.getByRole('heading', { name: 'Proposed assignments' }),
    { key: 'Escape' },
  )
  expect(document.activeElement).toBe(opener)
  expect(fetchMock).toHaveBeenCalledTimes(2)
})

it('shows an empty consented queue with no decision controls', async () => {
  vi.stubGlobal('fetch', vi.fn<typeof fetch>().mockResolvedValueOnce(reply([])))
  render(<ManageShiftChanges organisationId={org} onExpired={onExpired} />)
  expect(
    await screen.findByText('No consented requests to review.'),
  ).toBeTruthy()
  expect(
    screen.queryByRole('button', { name: /Approve shift change/ }),
  ).toBeNull()
})

it('shows both sides of an approved swap and identifies who declined other requests', async () => {
  const offered = {
    ...row.source_snapshot,
    shift_date: '2030-01-08',
    assigned_user_id: member.id,
  }
  const approved = {
    ...consented,
    status: 'approved' as const,
    target_snapshot: offered,
  }
  mockPersonal(
    [],
    [
      approved,
      { ...row, id: 'colleague-declined', status: 'declined' },
      { ...consented, id: 'manager-declined', status: 'declined' },
    ],
  )
  personal([])
  const comparison = within(
    (await screen.findByText('Assignments at approval')).parentElement!,
  )
  expect(comparison.getByText('target@example.com')).toBeTruthy()
  expect(comparison.getByText('requester@example.com')).toBeTruthy()
  expect(comparison.getByText(/8 Jan 2030/)).toBeTruthy()
  expect(screen.getByText('Declined by the colleague')).toBeTruthy()
  expect(screen.getByText('Declined by a manager')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Withdraw request' })).toBeNull()
  expect(
    screen.queryByRole('button', { name: 'Approve shift change' }),
  ).toBeNull()
})

it('recovers a failed personal queue load without showing misleading empty lists', async () => {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(reply({ detail: 'Request queue unavailable.' }, 403))
    .mockResolvedValueOnce(reply([]))
    .mockResolvedValueOnce(reply([]))
  reloadPersonal(fetchMock)
  vi.stubGlobal('fetch', fetchMock)
  personal([])
  expect((await screen.findByRole('alert')).textContent).toBe(
    'Request queue unavailable.',
  )
  expect(screen.queryByText('No incoming requests.')).toBeNull()
  fireEvent.click(screen.getByRole('button', { name: 'Refresh requests' }))
  expect(await screen.findByText('No incoming requests.')).toBeTruthy()
  expect(screen.getByText('No outgoing requests.')).toBeTruthy()
})
