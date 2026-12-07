import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { addDays, currentMonday } from '../rosterDates'
import { workplace } from './fixtures'

const storageKey = 'rostaroo.demo.v1'
const org = workplace.id
const signal = () => new AbortController().signal
const noNetwork = vi.fn(() => {
  throw new Error('Demo attempted network transport')
})

beforeEach(() => {
  vi.resetModules()
  vi.setSystemTime(new Date('2026-12-06T22:00:00Z')) // Monday morning in Adelaide
  vi.stubEnv('VITE_DEMO_MODE', 'true')
  vi.stubGlobal('fetch', noNetwork)
  localStorage.removeItem(storageKey)
})

afterEach(() => {
  cleanup()
  expect(noNetwork).not.toHaveBeenCalled()
  vi.useRealTimers()
  vi.unstubAllGlobals()
  vi.unstubAllEnvs()
  vi.restoreAllMocks()
  localStorage.removeItem(storageKey)
  localStorage.removeItem('unrelated')
})

async function app() {
  const { default: App } = await import('../App')
  return render(<App />)
}

function click(name: string) {
  fireEvent.click(screen.getByRole('button', { name }))
}

it.each([undefined, 'false', 'TRUE'])(
  'keeps the normal cookie and CSRF transport when the flag is %s',
  async (flag) => {
    vi.stubEnv('VITE_DEMO_MODE', flag)
    const fetch = vi
      .fn<typeof globalThis.fetch>()
      .mockResolvedValueOnce(new Response(null, { status: 401 }))
      .mockResolvedValueOnce(new Response(null, { status: 204 }))
    vi.stubGlobal('fetch', fetch)
    localStorage.setItem(storageKey, JSON.stringify({ profile: 'manager' }))
    const { api, demoMode } = await import('../api')
    expect(demoMode).toBe(false)
    await app()
    expect(
      await screen.findByRole('button', { name: 'Create an account' }),
    ).toBeTruthy()
    expect(screen.queryByText(/Interactive Demo/)).toBeNull()
    expect(fetch).toHaveBeenNthCalledWith(
      1,
      expect.stringMatching(/\/api\/auth\/me$/),
      expect.objectContaining({ method: 'GET', credentials: 'include' }),
    )
    await api.logout()
    expect(fetch).toHaveBeenNthCalledWith(
      2,
      expect.stringMatching(/\/api\/auth\/logout$/),
      expect.objectContaining({
        method: 'POST',
        credentials: 'include',
        headers: expect.objectContaining({ 'X-Rostaroo-CSRF': '1' }),
      }),
    )
    expect(localStorage.getItem(storageKey)).toBe(
      JSON.stringify({ profile: 'manager' }),
    )
  },
)

it('enters the existing manager workspace and discloses the simulation at entry and in the workspace', async () => {
  const { demoMode } = await import('../api')
  expect(demoMode).toBe(true)
  await app()
  expect(screen.getByText('Interactive demo · Synthetic data')).toBeTruthy()
  expect(
    screen
      .getByRole('link', { name: 'View full-stack source code on GitHub' })
      .getAttribute('href'),
  ).toBe('https://github.com/doyosogo/rostaroo')
  click('Explore Manager Demo')
  const nav = screen.getByRole('navigation', { name: 'Organisation workspace' })
  expect(within(nav).getByRole('button', { name: 'Manage team' })).toBeTruthy()
  expect(
    await screen.findByRole('button', { name: 'View roster' }),
  ).toBeTruthy()
  expect(screen.getByText('Interactive Demo · Synthetic Data')).toBeTruthy()
  expect(screen.queryByLabelText('Password')).toBeNull()
})

it('enters as an employee and switches workspaces without exposing management actions to employees', async () => {
  await app()
  click('Explore Employee Demo')
  expect(screen.getByText('employee dashboard')).toBeTruthy()
  const nav = screen.getByRole('navigation', { name: 'Organisation workspace' })
  expect(within(nav).queryByRole('button', { name: 'Manage team' })).toBeNull()
  expect(within(nav).getByRole('button', { name: 'My shifts' })).toBeTruthy()
  click('Switch to Manager')
  expect(await screen.findByText('Manager dashboard')).toBeTruthy()
  click('Switch to Employee')
  expect(screen.getByText('employee dashboard')).toBeTruthy()
  click('Return to Landing Page')
  expect(
    screen.getByRole('button', { name: 'Explore Employee Demo' }),
  ).toBeTruthy()
})

it('shares availability and approved or withdrawn time off between profiles', async () => {
  const { availabilityApi, timeOffApi } = await import('../api')
  const { selectProfile } = await import('./store')
  selectProfile('alex')
  const original = await availabilityApi.own(org, signal())
  const days = original.days!.map((day) =>
    day.weekday === 1
      ? { weekday: 1, intervals: [{ start: '08:00', end: '24:00' }] }
      : day,
  )
  await availabilityApi.save(org, days)
  const date = addDays(currentMonday(), 16)
  const request = await timeOffApi.submit(org, {
    start_date: date,
    end_date: date,
    employee_note: 'Demo appointment',
  })
  const otherDate = addDays(date, 1)
  const withdrawn = await timeOffApi.submit(org, {
    start_date: otherDate,
    end_date: otherDate,
    employee_note: '',
  })
  await expect(timeOffApi.withdraw(org, withdrawn.id)).resolves.toMatchObject({
    status: 'withdrawn',
  })
  await expect(
    timeOffApi.review(org, 'pending', signal()),
  ).rejects.toMatchObject({ status: 403 })
  selectProfile('manager')
  expect(
    (await availabilityApi.team(org, signal())).find(({ id }) => id === 'alex')
      ?.availability.days,
  ).toEqual(days)
  expect(
    (await timeOffApi.review(org, 'pending', signal())).map(({ id }) => id),
  ).toContain(request.id)
  await timeOffApi.decide(org, request.id, 'approved', 'Approved in demo')
  expect(
    (await timeOffApi.review(org, 'pending', signal())).map(({ id }) => id),
  ).not.toContain(request.id)
  selectProfile('alex')
  expect(await timeOffApi.own(org, signal())).toContainEqual(
    expect.objectContaining({
      id: request.id,
      status: 'approved',
      manager_response: 'Approved in demo',
    }),
  )
})

it('creates, edits and publishes a draft, and rejects overlapping assignments and approvals', async () => {
  const { rosterApi, fetchMyShifts, timeOffApi } = await import('../api')
  const { selectProfile } = await import('./store')
  const monday = addDays(currentMonday(), 21)
  selectProfile('manager')
  const draft = await rosterApi.create(org, monday)
  const input = {
    assigned_user_id: 'alex',
    shift_date: monday,
    start: '08:00',
    end: '12:00',
    note: 'Demo opening',
  }
  const shift = await rosterApi.saveShift(org, draft.id, input)
  await expect(rosterApi.saveShift(org, draft.id, input)).rejects.toMatchObject(
    { status: 409 },
  )
  await rosterApi.saveShift(org, draft.id, { ...input, end: '13:00' }, shift.id)
  selectProfile('alex')
  expect((await fetchMyShifts(org, monday, signal())).shifts).toEqual([])
  const requested = await timeOffApi.submit(org, {
    start_date: monday,
    end_date: monday,
    employee_note: '',
  })
  selectProfile('manager')
  await expect(
    timeOffApi.decide(org, requested.id, 'approved', ''),
  ).rejects.toMatchObject({ status: 409 })
  await expect(
    timeOffApi.decide(org, requested.id, 'declined', 'Already scheduled'),
  ).resolves.toMatchObject({ status: 'declined' })
  await expect(
    rosterApi.publish(org, draft.id, false, draft.updated_at),
  ).rejects.toMatchObject({ status: 409 })
  const reviewed = await rosterApi.detail(org, draft.id)
  await rosterApi.publish(org, draft.id, false, reviewed.updated_at)
  selectProfile('alex')
  expect((await fetchMyShifts(org, monday, signal())).shifts).toEqual([
    {
      id: shift.id,
      shift_date: monday,
      start: '08:00',
      end: '13:00',
      note: 'Demo opening',
    },
  ])
})

it('approves consented cover only after warning acknowledgement and logs the assignment change', async () => {
  const { shiftChangeApi, fetchMyShifts, amendmentApi, rosterApi } =
    await import('../api')
  const { selectProfile } = await import('./store')
  selectProfile('manager')
  const [cover] = await shiftChangeApi.list(org, 'management', signal())
  expect(cover).toMatchObject({
    status: 'pending_manager',
    request_type: 'cover',
  })
  const decision = {
    decision: 'approve' as const,
    revision: cover.roster_revision,
    acknowledge_warnings: false,
    manager_response: '',
  }
  await expect(
    shiftChangeApi.decide(org, cover.id, decision),
  ).rejects.toMatchObject({ status: 409 })
  await shiftChangeApi.decide(org, cover.id, {
    ...decision,
    acknowledge_warnings: true,
  })
  const [week] = await rosterApi.week(org, cover.week_start_date)
  expect(await amendmentApi.history(org, week.id, signal())).toEqual([
    expect.objectContaining({
      shift_id: cover.source_shift_id,
      before: expect.objectContaining({ assigned_user_id: 'alex' }),
      after: expect.objectContaining({ assigned_user_id: 'sam' }),
    }),
  ])
  selectProfile('sam')
  expect(
    (await fetchMyShifts(org, cover.week_start_date, signal())).shifts.map(
      ({ id }) => id,
    ),
  ).toContain(cover.source_shift_id)
})

it('exchanges both shifts after a colleague accepts a swap and invalidates older proposals', async () => {
  const { shiftChangeApi, fetchMyShifts } = await import('../api')
  const { selectProfile } = await import('./store')
  selectProfile('alex')
  const [swap] = await shiftChangeApi.list(org, 'incoming', signal())
  const week = swap.week_start_date
  const ownShift = (await fetchMyShifts(org, week, signal())).shifts.find(
    (shift) => shift.shift_date === swap.source_snapshot.shift_date,
  )!
  await shiftChangeApi.respond(org, swap.id, 'accept', ownShift.id)
  selectProfile('manager')
  const review = await shiftChangeApi.review(org, swap.id)
  expect(
    review.proposed.map(({ assigned_user_id }) => assigned_user_id),
  ).toEqual(['alex', 'tess'])
  expect(review.conflicts).toEqual([])
  await shiftChangeApi.decide(org, swap.id, {
    decision: 'approve',
    revision: swap.roster_revision,
    acknowledge_warnings: true,
    manager_response: '',
  })
  expect(await shiftChangeApi.list(org, 'management', signal())).toContainEqual(
    expect.objectContaining({
      id: 'cover-sample',
      status: 'stale',
    }),
  )
  selectProfile('alex')
  const alex = (await fetchMyShifts(org, week, signal())).shifts.map(
    ({ id }) => id,
  )
  expect(alex).toContain(swap.source_shift_id)
  expect(alex).not.toContain(ownShift.id)
  selectProfile('tess')
  expect(
    (await fetchMyShifts(org, week, signal())).shifts.map(({ id }) => id),
  ).toContain(ownShift.id)
})

it.each(['cover', 'swap'] as const)(
  'creates a %s proposal and lets only its chosen colleague respond',
  async (request_type) => {
    const { shiftChangeApi, fetchMyShifts } = await import('../api')
    const { selectProfile } = await import('./store')
    selectProfile('alex')
    const week = addDays(currentMonday(), 7)
    const { shifts } = await fetchMyShifts(org, week, signal())
    const proposal = await shiftChangeApi.create(org, {
      request_type,
      source_shift_id: shifts[0].id,
      target_id: 'sam',
      note: 'Simulated request',
    })
    await expect(
      shiftChangeApi.respond(org, proposal.id, 'decline'),
    ).rejects.toMatchObject({ status: 403 })
    selectProfile('sam')
    await expect(
      shiftChangeApi.respond(org, proposal.id, 'decline'),
    ).resolves.toMatchObject({ status: 'declined' })
  },
)

it('restores stored state after a reload and resets only demo data after confirmation', async () => {
  const { timeOffApi } = await import('../api')
  const first = await app()
  click('Explore Employee Demo')
  const date = addDays(currentMonday(), 18)
  const request = await timeOffApi.submit(org, {
    start_date: date,
    end_date: date,
    employee_note: 'Persist me',
  })
  first.unmount()
  vi.resetModules()
  const { timeOffApi: reloaded } = await import('../api')
  await app()
  expect(screen.getByText('employee dashboard')).toBeTruthy()
  expect(await reloaded.own(org, signal())).toContainEqual(request)
  localStorage.setItem('unrelated', 'keep me')
  const confirm = vi
    .spyOn(window, 'confirm')
    .mockReturnValueOnce(false)
    .mockReturnValueOnce(true)
  click('Reset Demo')
  expect(await reloaded.own(org, signal())).toContainEqual(request)
  click('Reset Demo')
  expect(confirm).toHaveBeenCalledTimes(2)
  expect(await reloaded.own(org, signal())).not.toContainEqual(request)
  expect(localStorage.getItem('unrelated')).toBe('keep me')
})

it.each([
  '{json',
  '{"version":0}',
  '{"version":1,"profile":"manager","rosters":[null]}',
])(
  'recovers from invalid or outdated storage without requesting a backend (%s)',
  async (raw) => {
    localStorage.setItem(storageKey, raw)
    await app()
    expect(
      screen.getByRole('button', { name: 'Explore Manager Demo' }),
    ).toBeTruthy()
    expect(JSON.parse(localStorage.getItem(storageKey)!).version).toBe(1)
  },
)

it('returns explicit unsupported errors for credentials and new invitations', async () => {
  const { api, teamApi } = await import('../api')
  const { selectProfile } = await import('./store')
  selectProfile('manager')
  await expect(
    api.login({ email: 'demo@example.com', password: '' }),
  ).rejects.toMatchObject({ status: 501 })
  await expect(
    teamApi.invite(org, { email: 'demo@example.com', role: 'employee' }),
  ).rejects.toMatchObject({ status: 501 })
  expect(await teamApi.invitations(org)).toHaveLength(1)
})
