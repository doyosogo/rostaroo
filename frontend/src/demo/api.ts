import { ApiError } from '../ApiError'
import type * as contracts from '../httpApi'
import type {
  AssignmentSnapshot,
  ChangeReview,
  RosterDetail,
  RosterShift,
  ShiftAvailability,
  ShiftChange,
  ShiftInput,
  TeamMember,
} from '../httpApi'
import { adelaideDay, calendarDate, mondayOf } from '../rosterDates'
import {
  identity,
  members,
  membership,
  snapshot,
  workplace,
  type DemoState,
} from './fixtures'
import { readDemo, selectProfile, updateDemo } from './store'

const now = () => new Date().toISOString()

function fail(status: number, message: string): never {
  throw new ApiError(status, message)
}

async function unsupported(): Promise<never> {
  return fail(501, 'This action is unavailable in the interactive demo.')
}

function actor(state: DemoState, org?: string, management = false): TeamMember {
  if (!state.profile) fail(401, 'Choose a demo workspace to continue.')
  if (org !== undefined && org !== workplace.id)
    fail(404, 'Workplace not found.')
  const member = identity(state.profile)
  if (management && member.role === 'employee')
    fail(403, 'Manager access is required.')
  return member
}

function person(id: string) {
  return find(members, (member) => member.id === id, 'Team member')
}

function find<T>(
  items: readonly T[],
  match: (item: T) => boolean,
  label: string,
) {
  return items.find(match) ?? fail(404, `${label} not found.`)
}

function roster(state: DemoState, id: string) {
  return find(state.rosters, (row) => row.id === id, 'Roster')
}

function assignment(row: RosterDetail, id: string) {
  return find(row.shifts, (shift) => shift.id === id, 'Shift')
}

function requireDraft(row: RosterDetail) {
  if (row.status !== 'draft') fail(409, 'This roster is already published.')
}

function isDate(day: string) {
  const parsed = calendarDate(day)
  return (
    /^\d{4}-\d{2}-\d{2}$/.test(day) &&
    Number.isFinite(+parsed) &&
    parsed.toISOString().slice(0, 10) === day
  )
}

function clock(value: string, allowMidnight = false) {
  return /^(?:[01]\d|2[0-3]):[0-5]\d$/.test(value) ||
    (allowMidnight && value === '24:00')
    ? value
    : ''
}

function availability(
  state: DemoState,
  shift: Pick<ShiftInput, 'shift_date' | 'assigned_user_id' | 'start' | 'end'>,
): ShiftAvailability {
  const days = state.availability[shift.assigned_user_id]?.days
  if (!days) return 'not_submitted'
  const weekday = ((calendarDate(shift.shift_date).getUTCDay() + 6) % 7) + 1
  const intervals = days.find((item) => item.weekday === weekday)?.intervals
  if (!intervals?.length) return 'unavailable'
  let coveredUntil = clock(shift.start)
  for (const interval of intervals) {
    if (
      clock(interval.start) <= coveredUntil &&
      clock(interval.end, true) > coveredUntil
    )
      coveredUntil = clock(interval.end, true)
  }
  return coveredUntil >= clock(shift.end, true)
    ? 'within_hours'
    : 'outside_hours'
}

function conflicts(
  state: DemoState,
  shift: AssignmentSnapshot,
  ignored: string[] = [],
) {
  const result: string[] = []
  if (
    state.timeOff.some(
      (leave) =>
        leave.status === 'approved' &&
        leave.requester_id === shift.assigned_user_id &&
        leave.start_date <= shift.shift_date &&
        leave.end_date >= shift.shift_date,
    )
  )
    result.push('The assignee has approved time off on this date.')
  if (
    state.rosters.some((row) =>
      row.shifts.some(
        (other) =>
          !ignored.includes(other.id) &&
          other.assigned_user_id === shift.assigned_user_id &&
          other.shift_date === shift.shift_date &&
          clock(shift.start) < clock(other.end, true) &&
          clock(other.start) < clock(shift.end, true),
      ),
    )
  )
    result.push('This assignment overlaps another shift for the assignee.')
  return result
}

function makeShift(
  state: DemoState,
  row: RosterDetail,
  input: ShiftInput,
  id: string = crypto.randomUUID(),
): RosterShift {
  const member = person(input.assigned_user_id)
  const { shift_date } = input
  const start = clock(input.start)
  const end = clock(input.end, true)
  if (!isDate(shift_date) || mondayOf(shift_date) !== row.week_start_date)
    fail(422, 'Choose a date within this roster week.')
  if (!start || !end || start >= end)
    fail(422, 'Enter an end time after the start time.')
  const result = {
    id,
    assigned_user_id: member.id,
    assigned_email: member.email,
    shift_date,
    start,
    end,
    note: input.note?.trim() || null,
    availability: availability(state, input),
  }
  const [conflict] = conflicts(state, result, [id])
  if (conflict) fail(409, conflict)
  return result
}

function detail(state: DemoState, row: RosterDetail) {
  return {
    ...row,
    shifts: row.shifts.map((shift) => ({
      ...shift,
      availability: row.status === 'draft' ? availability(state, shift) : null,
    })),
  }
}

function touch(row: RosterDetail) {
  row.updated_at = new Date(
    Math.max(Date.now(), Date.parse(row.updated_at) + 1),
  ).toISOString()
}

function checkWarnings(warnings: ShiftAvailability[], acknowledged: boolean) {
  if (!acknowledged && warnings.some((warning) => warning !== 'within_hours'))
    fail(409, 'Acknowledge the availability warnings before continuing.')
}

function recordAmendment(
  state: DemoState,
  row: RosterDetail,
  manager: TeamMember,
  reason: string,
  before: RosterShift | null,
  after: RosterShift | null,
) {
  const shift = after ?? before
  if (!shift) return
  touch(row)
  row.revision = (row.revision ?? 0) + 1
  row.last_amended_at = row.updated_at
  const events = (state.history[row.id] ??= [])
  events.unshift({
    revision: row.revision,
    action: before ? (after ? 'update' : 'remove') : 'add',
    reason,
    shift_id: shift.id,
    created_at: row.updated_at,
    actor_email: manager.email,
    before: before && snapshot(before),
    after: after && snapshot(after),
  })
}

function personal(snapshot: AssignmentSnapshot, id: string) {
  const { shift_date, start, end, note } = snapshot
  return { id, shift_date, start, end, note }
}

function getState(signal?: AbortSignal) {
  signal?.throwIfAborted()
  return readDemo()
}

function ownTimeOff(row: DemoState['timeOff'][number]) {
  const {
    id,
    start_date,
    end_date,
    status,
    employee_note,
    manager_response,
    created_at,
    resolved_at,
  } = row
  return {
    id,
    start_date,
    end_date,
    status,
    employee_note,
    manager_response,
    created_at,
    resolved_at,
  }
}

const api: typeof contracts.api = {
  register: unsupported,
  login: unsupported,
  createOrganisation: unsupported,
  async logout() {
    selectProfile(null)
  },
  async me(signal) {
    return { email: actor(getState(signal)).email }
  },
  async organisations(signal) {
    const state = getState(signal)
    actor(state)
    return [membership(state.profile!)]
  },
}

const teamApi: typeof contracts.teamApi = {
  async members(org, signal) {
    actor(getState(signal), org, true)
    return members.map((member) => ({ ...member }))
  },
  async invitations(org, signal) {
    const state = getState(signal)
    actor(state, org, true)
    return state.invitations.filter((row) => row.expires_at > now())
  },
  invite: unsupported,
  accept: unsupported,
  async revoke(org, id) {
    updateDemo((state) => {
      actor(state, org, true)
      find(state.invitations, (row) => row.id === id, 'Invitation')
      state.invitations = state.invitations.filter((row) => row.id !== id)
    })
  },
}

const availabilityApi: typeof contracts.availabilityApi = {
  async own(org, signal) {
    const state = getState(signal)
    return state.availability[actor(state, org).id]
  },
  async team(org, signal) {
    const state = getState(signal)
    actor(state, org, true)
    return members.map((member) => ({
      ...member,
      availability: state.availability[member.id],
    }))
  },
  async save(org, days) {
    return updateDemo((state) => {
      const member = actor(state, org)
      if (
        days.length !== 7 ||
        new Set(days.map((day) => day.weekday)).size !== 7
      )
        fail(422, 'Provide availability for all seven days.')
      const sorted = days.map(({ weekday, intervals }) => {
        const times = intervals
          .map(({ start, end }) => ({
            start: clock(start),
            end: clock(end, true),
          }))
          .sort((a, b) => a.start.localeCompare(b.start))
        if (
          !Number.isInteger(weekday) ||
          weekday < 1 ||
          weekday > 7 ||
          times.some(
            ({ start, end }, i) =>
              !start ||
              !end ||
              start >= end ||
              (i > 0 && times[i - 1].end > start),
          )
        )
          fail(
            422,
            'Use non-overlapping availability intervals with an end time after their start.',
          )
        return { weekday, intervals: times }
      })
      return (state.availability[member.id] = {
        timezone: 'Australia/Adelaide',
        updated_at: now(),
        days: sorted,
      })
    })
  },
}

const rosterApi: typeof contracts.rosterApi = {
  async week(org, monday, signal) {
    const state = getState(signal)
    actor(state, org, true)
    return state.rosters.filter((row) => row.week_start_date === monday)
  },
  async detail(org, id, signal) {
    const state = getState(signal)
    actor(state, org, true)
    return detail(state, roster(state, id))
  },
  async create(org, monday) {
    return updateDemo((state) => {
      actor(state, org, true)
      if (!isDate(monday) || mondayOf(monday) !== monday)
        fail(422, 'Choose a Monday.')
      if (state.rosters.some((row) => row.week_start_date === monday))
        fail(409, 'This week already has a roster.')
      const row = {
        id: crypto.randomUUID(),
        week_start_date: monday,
        status: 'draft' as const,
        updated_at: now(),
        revision: 0,
        shifts: [],
      }
      state.rosters.push(row)
      return row
    })
  },
  async saveShift(org, id, input, shiftId) {
    return updateDemo((state) => {
      actor(state, org, true)
      const row = roster(state, id)
      requireDraft(row)
      const prior = shiftId ? assignment(row, shiftId) : null
      const result = makeShift(state, row, input, prior?.id)
      row.shifts = [
        ...row.shifts.filter((shift) => shift.id !== result.id),
        result,
      ]
      touch(row)
      return result
    })
  },
  async removeShift(org, id, shiftId) {
    updateDemo((state) => {
      actor(state, org, true)
      const row = roster(state, id)
      requireDraft(row)
      assignment(row, shiftId)
      row.shifts = row.shifts.filter((shift) => shift.id !== shiftId)
      touch(row)
    })
  },
  async checkAvailability(org, id, input) {
    const state = getState()
    actor(state, org, true)
    requireDraft(roster(state, id))
    return { availability: availability(state, input) }
  },
  async publish(org, id, acknowledge, reviewed) {
    return updateDemo((state) => {
      const manager = actor(state, org, true)
      const row = roster(state, id)
      if (row.status === 'published') return detail(state, row)
      if (row.updated_at !== reviewed)
        fail(409, 'This draft changed. Review it again before publishing.')
      if (!row.shifts.length)
        fail(409, 'Add at least one shift before publishing.')
      checkWarnings(
        row.shifts.map((shift) => availability(state, shift)),
        acknowledge,
      )
      touch(row)
      row.status = 'published'
      row.revision = 1
      row.published_at = row.updated_at
      row.published_by_user_id = manager.id
      row.publisher_email = manager.email
      return detail(state, row)
    })
  },
}

const fetchMyShifts: typeof contracts.fetchMyShifts = async (
  org,
  monday,
  signal,
  includeHistory = true,
) => {
  const state = getState(signal)
  const { id } = actor(state, org)
  const row = state.rosters.find(
    (item) => item.week_start_date === monday && item.status === 'published',
  )
  return {
    week_start_date: monday,
    shifts: (row?.shifts ?? [])
      .filter((shift) => shift.assigned_user_id === id)
      .map((shift) => personal(shift, shift.id)),
    history:
      row && includeHistory
        ? (state.history[row.id] ?? []).flatMap((event) => {
            const before =
              event.before?.assigned_user_id === id
                ? personal(event.before, event.shift_id)
                : null
            const after =
              event.after?.assigned_user_id === id
                ? personal(event.after, event.shift_id)
                : null
            return before || after
              ? [
                  {
                    revision: event.revision,
                    created_at: event.created_at,
                    before,
                    after,
                  },
                ]
              : []
          })
        : undefined,
  }
}

const timeOffApi: typeof contracts.timeOffApi = {
  async own(org, signal) {
    const state = getState(signal)
    const { id } = actor(state, org)
    return state.timeOff
      .filter((row) => row.requester_id === id)
      .map(ownTimeOff)
  },
  async submit(org, input) {
    return updateDemo((state) => {
      const member = actor(state, org)
      const { start_date, end_date, employee_note } = input
      if (
        !isDate(start_date) ||
        !isDate(end_date) ||
        start_date > end_date ||
        start_date < adelaideDay()
      )
        fail(422, 'Choose a valid date range starting today or later.')
      if (
        state.timeOff.some(
          (row) =>
            row.requester_id === member.id &&
            (row.status === 'pending' || row.status === 'approved') &&
            row.start_date <= end_date &&
            row.end_date >= start_date,
        )
      )
        fail(409, 'You already have a request covering these dates.')
      const row = {
        id: crypto.randomUUID(),
        start_date,
        end_date,
        employee_note: employee_note.trim() || null,
        manager_response: null,
        status: 'pending' as const,
        created_at: now(),
        resolved_at: null,
        requester_id: member.id,
        requester_email: member.email,
        requester_role: member.role,
      }
      state.timeOff.unshift(row)
      return ownTimeOff(row)
    })
  },
  async withdraw(org, id) {
    return updateDemo((state) => {
      const member = actor(state, org)
      const row = find(
        state.timeOff,
        (item) => item.id === id && item.requester_id === member.id,
        'Request',
      )
      if (row.status !== 'pending')
        fail(409, 'Only pending requests can be withdrawn.')
      row.status = 'withdrawn'
      row.resolved_at = now()
      return ownTimeOff(row)
    })
  },
  async review(org, filter, signal) {
    const state = getState(signal)
    actor(state, org, true)
    return state.timeOff.filter(
      (row) =>
        row.requester_role === 'employee' &&
        (filter === 'all' ||
          (filter === 'upcoming'
            ? row.status === 'approved' && row.end_date >= adelaideDay()
            : row.status === filter)),
    )
  },
  async decide(org, id, status, response) {
    return updateDemo((state) => {
      actor(state, org, true)
      const row = find(state.timeOff, (item) => item.id === id, 'Request')
      if (row.requester_role !== 'employee')
        fail(403, 'You cannot resolve requests for this role.')
      if (row.status !== 'pending')
        fail(409, 'This request has already been resolved.')
      if (
        status === 'approved' &&
        state.rosters.some((week) =>
          week.shifts.some(
            (shift) =>
              shift.assigned_user_id === row.requester_id &&
              shift.shift_date >= row.start_date &&
              shift.shift_date <= row.end_date,
          ),
        )
      )
        fail(409, 'This employee has a shift during the requested time off.')
      row.status = status
      row.manager_response = response.trim() || null
      row.resolved_at = now()
      return ownTimeOff(row)
    })
  },
}

const amendmentApi: typeof contracts.amendmentApi = {
  async history(org, id, signal) {
    const state = getState(signal)
    actor(state, org, true)
    roster(state, id)
    return state.history[id] ?? []
  },
  async preview(org, id, input) {
    const state = getState()
    actor(state, org, true)
    roster(state, id)
    return { availability: availability(state, input) }
  },
  async amend(org, id, input) {
    return updateDemo((state) => {
      const manager = actor(state, org, true)
      const row = roster(state, id)
      if (row.status !== 'published' || row.revision !== input.revision)
        fail(409, 'The published roster changed. Review its latest revision.')
      if (!input.reason.trim()) fail(422, 'Enter a reason for the amendment.')
      const before =
        input.action === 'add' ? null : assignment(row, input.shift_id ?? '')
      const after =
        input.action === 'remove'
          ? null
          : makeShift(
              state,
              row,
              input.shift ?? fail(422, 'Enter the shift details.'),
              before?.id,
            )
      if (after)
        checkWarnings([availability(state, after)], input.acknowledge_warnings)
      row.shifts = row.shifts.filter((shift) => shift.id !== before?.id)
      if (after) row.shifts.push(after)
      recordAmendment(state, row, manager, input.reason.trim(), before, after)
      return detail(state, row)
    })
  },
}

function pending(change: ShiftChange) {
  return (
    change.status === 'pending_manager' || change.status === 'pending_target'
  )
}

function changeRoster(state: DemoState, change: ShiftChange) {
  return find(
    state.rosters,
    (row) =>
      row.status === 'published' &&
      row.week_start_date === change.week_start_date,
    'Published roster',
  )
}

function currentChange(state: DemoState, change: ShiftChange): ShiftChange {
  return pending(change) &&
    changeRoster(state, change).revision !== change.roster_revision
    ? { ...change, status: 'stale' }
    : change
}

function getChange(state: DemoState, id: string) {
  return find(state.changes, (row) => row.id === id, 'Shift change')
}

function reserved(state: DemoState, shiftId: string) {
  return state.changes.some(
    (row) =>
      pending(currentChange(state, row)) &&
      (row.source_shift_id === shiftId || row.target_shift_id === shiftId),
  )
}

function isParticipant(change: ShiftChange, userId: string) {
  return [change.requester_id, change.target_id].includes(userId)
}

function reviewChange(
  state: DemoState,
  stored: ShiftChange,
  managerId: string,
): ChangeReview {
  const request = currentChange(state, stored)
  const canDecide = request.status === 'pending_manager'
  const proposed: AssignmentSnapshot[] = [
    { ...request.source_snapshot, assigned_user_id: request.target_id },
  ]
  if (request.target_snapshot)
    proposed.push({
      ...request.target_snapshot,
      assigned_user_id: request.requester_id,
    })
  const ignored = [request.source_shift_id, request.target_shift_id ?? '']
  return {
    request,
    can_decide: canDecide && !isParticipant(request, managerId),
    proposed,
    availability: proposed.map((shift) => availability(state, shift)),
    conflicts: canDecide
      ? proposed.flatMap((shift) => conflicts(state, shift, ignored))
      : request.status === 'stale'
        ? ['The roster revision changed. This request is stale.']
        : [],
  }
}

const shiftChangeApi: typeof contracts.shiftChangeApi = {
  async list(org, view, signal) {
    const state = getState(signal)
    const member = actor(state, org, view === 'management')
    return state.changes
      .filter((row) =>
        view === 'management'
          ? row.target_accepted_at !== null
          : (view === 'incoming' ? row.target_id : row.requester_id) ===
            member.id,
      )
      .map((row) => currentChange(state, row))
  },
  async colleagues(org, signal) {
    const member = actor(getState(signal), org)
    return members
      .filter(({ id }) => id !== member.id)
      .map(({ id, email }) => ({ id, email }))
  },
  async create(org, input) {
    return updateDemo((state) => {
      const requester = actor(state, org)
      const target = person(input.target_id)
      if (requester.id === target.id) fail(422, 'Choose a colleague.')
      const row = find(
        state.rosters,
        (item) =>
          item.status === 'published' &&
          item.shifts.some(
            (shift) =>
              shift.id === input.source_shift_id &&
              shift.assigned_user_id === requester.id,
          ),
        'Personal published roster',
      )
      const source = assignment(row, input.source_shift_id)
      if (reserved(state, source.id))
        fail(409, 'This shift already has an active request.')
      const change: ShiftChange = {
        id: crypto.randomUUID(),
        status: 'pending_target',
        request_type: input.request_type,
        week_start_date: row.week_start_date,
        roster_revision: row.revision ?? 0,
        approved_revision: null,
        requester_id: requester.id,
        requester_email: requester.email,
        target_id: target.id,
        target_email: target.email,
        source_shift_id: source.id,
        target_shift_id: null,
        source_snapshot: snapshot(source),
        target_snapshot: null,
        note: input.note.trim() || null,
        manager_response: null,
        target_accepted_at: null,
      }
      state.changes.unshift(change)
      return change
    })
  },
  async respond(org, id, decision, targetShift) {
    return updateDemo((state) => {
      const member = actor(state, org)
      const change = getChange(state, id)
      if (change.target_id !== member.id)
        fail(403, 'Only the selected colleague can respond.')
      if (currentChange(state, change).status !== 'pending_target')
        fail(409, 'This request is no longer awaiting consent.')
      if (decision === 'decline') {
        change.status = 'declined'
        return change
      }
      if (change.request_type === 'swap') {
        const shift = assignment(changeRoster(state, change), targetShift ?? '')
        if (shift.assigned_user_id !== member.id || reserved(state, shift.id))
          fail(
            409,
            'Choose an eligible shift from your own published schedule in this week.',
          )
        change.target_shift_id = shift.id
        change.target_snapshot = snapshot(shift)
      }
      change.status = 'pending_manager'
      change.target_accepted_at = now()
      return change
    })
  },
  async withdraw(org, id) {
    return updateDemo((state) => {
      const member = actor(state, org)
      const change = getChange(state, id)
      if (change.requester_id !== member.id)
        fail(403, 'Only the requester can withdraw this proposal.')
      if (!pending(currentChange(state, change)))
        fail(409, 'This request is no longer pending.')
      change.status = 'withdrawn'
      return change
    })
  },
  async review(org, id, signal) {
    const state = getState(signal)
    const manager = actor(state, org, true)
    const change = getChange(state, id)
    if (!change.target_accepted_at) fail(404, 'Consented request not found.')
    return reviewChange(state, change, manager.id)
  },
  async decide(org, id, input) {
    return updateDemo((state) => {
      const manager = actor(state, org, true)
      const change = getChange(state, id)
      if (isParticipant(change, manager.id))
        fail(403, 'A participant cannot decide their own shift change.')
      const review = reviewChange(state, change, manager.id)
      if (!review.can_decide || input.revision !== change.roster_revision)
        fail(409, 'This request is no longer eligible for a decision.')
      if (input.decision === 'approve') {
        const [conflict] = review.conflicts
        if (conflict) fail(409, conflict)
        checkWarnings(review.availability, input.acknowledge_warnings)
        const row = changeRoster(state, change)
        const ids = [change.source_shift_id, change.target_shift_id]
        review.proposed.forEach((proposal, index) => {
          const before = assignment(row, ids[index] ?? '')
          const after = {
            ...before,
            assigned_user_id: proposal.assigned_user_id,
            assigned_email: person(proposal.assigned_user_id).email,
          }
          row.shifts = row.shifts.map((shift) =>
            shift.id === after.id ? after : shift,
          )
          recordAmendment(
            state,
            row,
            manager,
            `Approved shift ${change.request_type}`,
            before,
            after,
          )
        })
        change.approved_revision = row.revision ?? null
      }
      change.status = input.decision === 'approve' ? 'approved' : 'declined'
      change.manager_response = input.manager_response.trim() || null
      return change
    })
  },
}

export const demoApi = {
  api,
  teamApi,
  availabilityApi,
  rosterApi,
  fetchMyShifts,
  timeOffApi,
  amendmentApi,
  shiftChangeApi,
}
