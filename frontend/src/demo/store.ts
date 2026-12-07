import {
  initialState,
  members,
  type DemoProfile,
  type DemoState,
} from './fixtures'

export const storageKey = 'rostaroo.demo.v1'
let cached: DemoState | undefined
let cachedRaw: string | null | undefined

type RecordValue = Record<string, unknown>

function record(value: unknown): value is RecordValue {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function fields(
  value: unknown,
  names: string,
  check: (value: unknown) => boolean,
) {
  return record(value) && names.split(' ').every((key) => check(value[key]))
}

const string = (value: unknown) => typeof value === 'string'
const nullableString = (value: unknown) => value === null || string(value)
const timestamp = (value: unknown) =>
  typeof value === 'string' && Number.isFinite(Date.parse(value))
const nullableTimestamp = (value: unknown) => value === null || timestamp(value)
const date = (value: unknown) =>
  typeof value === 'string' &&
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  timestamp(value) &&
  new Date(value).toISOString().slice(0, 10) === value
const memberId = (value: unknown) => members.some(({ id }) => id === value)
const integer = (value: unknown) => Number.isInteger(value)
const oneOf = (value: unknown, ...options: unknown[]) => options.includes(value)
const array = (value: unknown, check: (item: unknown) => boolean) =>
  Array.isArray(value) && value.every(check)

function snapshot(value: unknown) {
  return (
    fields(value, 'assigned_user_id', memberId) &&
    fields(value, 'shift_date', date) &&
    fields(value, 'start end', string) &&
    fields(value, 'note', nullableString)
  )
}

function availability(value: unknown) {
  return (
    record(value) &&
    value.timezone === 'Australia/Adelaide' &&
    nullableTimestamp(value.updated_at) &&
    (value.days === null ||
      array(
        value.days,
        (day) =>
          record(day) &&
          integer(day.weekday) &&
          array(day.intervals, (interval) =>
            fields(interval, 'start end', string),
          ),
      ))
  )
}

function validState(value: unknown): value is DemoState {
  if (
    !record(value) ||
    value.version !== 1 ||
    !oneOf(
      value.profile,
      null,
      'manager',
      ...members
        .filter((member) => member.role === 'employee')
        .map((member) => member.id),
    )
  )
    return false
  const templates = value.availability
  return (
    record(templates) &&
    members.every(({ id }) => availability(templates[id])) &&
    array(
      value.rosters,
      (row) =>
        record(row) &&
        fields(row, 'id', string) &&
        date(row.week_start_date) &&
        timestamp(row.updated_at) &&
        (row.published_at === undefined ||
          nullableTimestamp(row.published_at)) &&
        (row.last_amended_at === undefined ||
          nullableTimestamp(row.last_amended_at)) &&
        oneOf(row.status, 'draft', 'published') &&
        integer(row.revision) &&
        array(
          row.shifts,
          (shift) =>
            snapshot(shift) && fields(shift, 'id assigned_email', string),
        ),
    ) &&
    array(
      value.timeOff,
      (row) =>
        record(row) &&
        fields(row, 'id requester_email requester_role', string) &&
        memberId(row.requester_id) &&
        date(row.start_date) &&
        date(row.end_date) &&
        timestamp(row.created_at) &&
        nullableTimestamp(row.resolved_at) &&
        fields(row, 'employee_note manager_response', nullableString) &&
        oneOf(row.status, 'pending', 'approved', 'declined', 'withdrawn'),
    ) &&
    array(
      value.changes,
      (row) =>
        record(row) &&
        fields(
          row,
          'id requester_email target_email source_shift_id',
          string,
        ) &&
        memberId(row.requester_id) &&
        memberId(row.target_id) &&
        date(row.week_start_date) &&
        nullableTimestamp(row.target_accepted_at) &&
        fields(row, 'target_shift_id note manager_response', nullableString) &&
        oneOf(row.request_type, 'cover', 'swap') &&
        oneOf(
          row.status,
          'pending_target',
          'pending_manager',
          'approved',
          'declined',
          'withdrawn',
          'stale',
        ) &&
        integer(row.roster_revision) &&
        snapshot(row.source_snapshot) &&
        (row.target_snapshot === null || snapshot(row.target_snapshot)),
    ) &&
    record(value.history) &&
    Object.values(value.history).every((rows) =>
      array(
        rows,
        (row) =>
          record(row) &&
          integer(row.revision) &&
          oneOf(row.action, 'add', 'update', 'remove') &&
          fields(row, 'reason shift_id actor_email', string) &&
          timestamp(row.created_at) &&
          (row.before === null || snapshot(row.before)) &&
          (row.after === null || snapshot(row.after)),
      ),
    ) &&
    array(
      value.invitations,
      (row) =>
        record(row) &&
        fields(row, 'id invited_email', string) &&
        timestamp(row.expires_at) &&
        row.invited_role === 'employee',
    )
  )
}

function write(state: DemoState) {
  cached = state
  try {
    const raw = JSON.stringify(state)
    localStorage.setItem(storageKey, raw)
    cachedRaw = raw
  } catch {
    // This tab remains usable when browser storage is blocked or full.
  }
}

export function readDemo() {
  let raw: string | null = null
  try {
    raw = localStorage.getItem(storageKey)
  } catch {
    if (cached) return cached
  }
  if (cached && raw === cachedRaw) return cached
  if (raw !== null) {
    try {
      const parsed: unknown = JSON.parse(raw)
      if (validState(parsed)) {
        cached = parsed
        cachedRaw = raw
        return cached
      }
    } catch {
      // Invalid JSON is replaced with fresh sample data below.
    }
  }
  const state = initialState()
  write(state)
  return state
}

export function updateDemo<T>(operation: (state: DemoState) => T): T {
  const draft = structuredClone(readDemo())
  const result = operation(draft)
  write(draft)
  return structuredClone(result)
}

export function selectProfile(profile: DemoProfile | null) {
  updateDemo((state) => {
    state.profile = profile
  })
}

export function resetDemo(profile: DemoProfile | null) {
  const state = initialState()
  state.profile = profile
  write(state)
}
