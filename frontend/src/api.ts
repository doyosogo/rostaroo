export type Organisation = {
  id: string
  name: string
  suburb: string
  state: string
  role: 'owner' | 'manager' | 'employee'
}

export type OrganisationInput = Pick<Organisation, 'name' | 'suburb' | 'state'>

type Credentials = { email: string; password: string }

const hostname = window.location.hostname
const apiOrigin =
  import.meta.env.VITE_API_ORIGIN ??
  (['localhost', '127.0.0.1'].includes(hostname)
    ? `http://${hostname}:8000`
    : '')

export class ApiError extends Error {
  readonly status: number

  constructor(status: number, message: string) {
    super(message)
    this.status = status
  }
}

async function request<T>(
  path: string,
  {
    method = 'GET',
    body,
    signal,
  }: {
    method?: 'GET' | 'POST' | 'PUT' | 'DELETE'
    body?: object
    signal?: AbortSignal
  } = {},
): Promise<T> {
  let response
  try {
    response = await fetch(`${apiOrigin}/api${path}`, {
      method,
      credentials: 'include',
      headers:
        method !== 'GET'
          ? { 'Content-Type': 'application/json', 'X-Rostaroo-CSRF': '1' }
          : undefined,
      body: body ? JSON.stringify(body) : undefined,
      signal,
    })
  } catch (error) {
    if (signal?.aborted) throw error
    throw new ApiError(
      0,
      'Could not reach Rostaroo. Check your connection and try again.',
    )
  }
  if (!response.ok) {
    const result = await response.json().catch(() => null)
    const message =
      response.status < 500 && typeof result?.detail === 'string'
        ? result.detail
        : 'Something went wrong. Please try again.'
    throw new ApiError(response.status, message)
  }
  return response.status === 204 ? (undefined as T) : response.json()
}

export const api = {
  register: (body: Credentials) =>
    request('/auth/register', { method: 'POST', body }),
  login: (body: Credentials) =>
    request('/auth/login', { method: 'POST', body }),
  logout: () => request<void>('/auth/logout', { method: 'POST' }),
  me: (signal?: AbortSignal) =>
    request<{ email: string }>('/auth/me', { signal }),
  organisations: (signal?: AbortSignal) =>
    request<Organisation[]>('/organisations', { signal }),
  createOrganisation: (body: OrganisationInput) =>
    request<Organisation>('/organisations', { method: 'POST', body }),
}

export type InvitationRole = 'manager' | 'employee'

export type TeamMember = {
  id: string
  email: string
  role: Organisation['role']
}

export type Invitation = {
  id: string
  invited_email: string
  invited_role: InvitationRole
  expires_at: string
}

export type CreatedInvitation = Invitation & { code: string }

export const teamApi = {
  members: (id: string, signal?: AbortSignal) =>
    request<TeamMember[]>(`/organisations/${id}/members`, { signal }),
  invitations: (id: string, signal?: AbortSignal) =>
    request<Invitation[]>(`/organisations/${id}/invitations`, { signal }),
  invite: (id: string, body: { email: string; role: InvitationRole }) =>
    request<CreatedInvitation>(`/organisations/${id}/invitations`, {
      method: 'POST',
      body,
    }),
  revoke: (organisationId: string, invitationId: string) =>
    request<void>(
      `/organisations/${organisationId}/invitations/${invitationId}/revoke`,
      { method: 'POST' },
    ),
  accept: (code: string) =>
    request<Organisation>('/invitations/accept', {
      method: 'POST',
      body: { code },
    }),
}

export type AvailabilityInterval = { start: string; end: string }
export type AvailabilityDay = {
  weekday: number
  intervals: AvailabilityInterval[]
}
export type WeeklyAvailability = {
  timezone: 'Australia/Adelaide'
  updated_at: string | null
  days: AvailabilityDay[] | null
}
export type TeamAvailabilityMember = TeamMember & {
  availability: WeeklyAvailability
}

export const availabilityApi = {
  own: (id: string, signal?: AbortSignal) =>
    request<WeeklyAvailability>(`/organisations/${id}/availability/me`, {
      signal,
    }),
  save: (id: string, days: AvailabilityDay[]) =>
    request<WeeklyAvailability>(`/organisations/${id}/availability/me`, {
      method: 'PUT',
      body: { days },
    }),
  team: (id: string, signal?: AbortSignal) =>
    request<TeamAvailabilityMember[]>(
      `/organisations/${id}/availability/team`,
      { signal },
    ),
}

export type RosterSummary = {
  id: string
  week_start_date: string
  status: 'draft' | 'published'
  updated_at: string
  revision?: number
  last_amended_at?: string | null
  published_at?: string | null
  published_by_user_id?: string | null
}
export type ShiftInput = {
  assigned_user_id: string
  shift_date: string
  start: string
  end: string
  note?: string
}
export type ShiftAvailability =
  'not_submitted' | 'unavailable' | 'outside_hours' | 'within_hours'
export type RosterShift = Omit<ShiftInput, 'note'> & {
  id: string
  assigned_email: string
  availability: ShiftAvailability | null
  note: string | null
}
export type RosterDetail = RosterSummary & {
  shifts: RosterShift[]
  publisher_email?: string | null
}

function rostersPath(orgId: string) {
  return `/organisations/${orgId}/rosters`
}

export const rosterApi = {
  publish: (
    orgId: string,
    rosterId: string,
    acknowledge: boolean,
    reviewedUpdatedAt: string,
  ) =>
    request<RosterDetail>(`${rostersPath(orgId)}/${rosterId}/publish`, {
      method: 'POST',
      body: {
        acknowledge_warnings: acknowledge,
        reviewed_updated_at: reviewedUpdatedAt,
      },
    }),
  week: (orgId: string, monday: string, signal?: AbortSignal) =>
    request<RosterSummary[]>(
      `${rostersPath(orgId)}?week_start_date=${monday}`,
      { signal },
    ),
  detail: (orgId: string, rosterId: string, signal?: AbortSignal) =>
    request<RosterDetail>(`${rostersPath(orgId)}/${rosterId}`, { signal }),
  create: (orgId: string, monday: string) =>
    request<RosterSummary>(rostersPath(orgId), {
      method: 'POST',
      body: { week_start_date: monday },
    }),
  saveShift: (
    orgId: string,
    rosterId: string,
    shift: ShiftInput,
    shiftId?: string,
  ) =>
    request<RosterShift>(
      `${rostersPath(orgId)}/${rosterId}/shifts${shiftId ? `/${shiftId}` : ''}`,
      {
        method: shiftId ? 'PUT' : 'POST',
        body: shift,
      },
    ),
  removeShift: (orgId: string, rosterId: string, shiftId: string) =>
    request<void>(`${rostersPath(orgId)}/${rosterId}/shifts/${shiftId}`, {
      method: 'DELETE',
    }),
  checkAvailability: (orgId: string, rosterId: string, shift: ShiftInput) =>
    request<{ availability: ShiftAvailability }>(
      `${rostersPath(orgId)}/${rosterId}/shifts/availability`,
      {
        method: 'POST',
        body: shift,
      },
    ),
}

export type PersonalShift = Pick<
  RosterShift,
  'id' | 'shift_date' | 'start' | 'end' | 'note'
>
export type PersonalSchedule = {
  week_start_date: string
  shifts: PersonalShift[]
  history?: PersonalAmendment[]
}

export function fetchMyShifts(
  orgId: string,
  monday: string,
  signal: AbortSignal,
  includeHistory = true,
) {
  return request<PersonalSchedule>(
    `/organisations/${orgId}/my-shifts?include_history=${includeHistory}&week_start_date=${monday}`,
    { signal },
  )
}

export type TimeOffStatus = 'pending' | 'approved' | 'declined' | 'withdrawn'
export type TimeOffRequest = {
  id: string
  start_date: string
  end_date: string
  status: TimeOffStatus
  employee_note: string | null
  manager_response: string | null
  created_at: string
  resolved_at: string | null
}
export type TimeOffReview = TimeOffRequest & {
  requester_email: string
  requester_role: Organisation['role']
}

function timeOffPath(org: string) {
  return `/organisations/${org}/time-off`
}

export const timeOffApi = {
  own: (org: string, signal: AbortSignal) =>
    request<TimeOffRequest[]>(`${timeOffPath(org)}/me`, { signal }),
  submit: (
    org: string,
    body: { start_date: string; end_date: string; employee_note: string },
  ) =>
    request<TimeOffRequest>(`${timeOffPath(org)}/me`, { method: 'POST', body }),
  withdraw: (org: string, id: string) =>
    request<TimeOffRequest>(`${timeOffPath(org)}/me/${id}/withdraw`, {
      method: 'POST',
    }),
  review: (
    org: string,
    filter: TimeOffStatus | 'all' | 'upcoming',
    signal: AbortSignal,
  ) =>
    request<TimeOffReview[]>(
      timeOffPath(org) +
        (filter === 'all'
          ? ''
          : filter === 'upcoming'
            ? '?upcoming=true'
            : `?status=${filter}`),
      { signal },
    ),
  decide: (
    org: string,
    id: string,
    status: 'approved' | 'declined',
    response: string,
  ) =>
    request<TimeOffRequest>(`${timeOffPath(org)}/${id}/decision`, {
      method: 'POST',
      body: { status, manager_response: response },
    }),
}

export type AmendmentAction = 'add' | 'update' | 'remove'
export type AmendmentInput = {
  action: AmendmentAction
  revision: number
  reason: string
  shift_id?: string
  shift?: ShiftInput
  acknowledge_warnings: boolean
}
export type AssignmentSnapshot = Omit<ShiftInput, 'note'> & {
  note: string | null
}
export type AmendmentEvent = {
  revision: number
  action: AmendmentAction
  reason: string
  shift_id: string
  created_at: string
  actor_email: string
  before: AssignmentSnapshot | null
  after: AssignmentSnapshot | null
}
export type PersonalAmendment = {
  revision: number
  created_at: string
  before: PersonalShift | null
  after: PersonalShift | null
}
function amendmentPath(org: string, roster: string) {
  return `${rostersPath(org)}/${roster}/amendments`
}
export const amendmentApi = {
  history: (org: string, roster: string, signal: AbortSignal) =>
    request<AmendmentEvent[]>(amendmentPath(org, roster), { signal }),
  preview: (org: string, roster: string, shift: ShiftInput) =>
    request<{ availability: ShiftAvailability }>(
      `${amendmentPath(org, roster)}/availability`,
      { method: 'POST', body: shift },
    ),
  amend: (org: string, roster: string, body: AmendmentInput) =>
    request<RosterDetail>(amendmentPath(org, roster), { method: 'POST', body }),
}

export type ChangeStatus =
  | 'pending_target'
  | 'pending_manager'
  | 'approved'
  | 'declined'
  | 'withdrawn'
  | 'stale'
export type ChangeType = 'cover' | 'swap'
export type ShiftChange = {
  id: string
  status: ChangeStatus
  request_type: ChangeType
  week_start_date: string
  roster_revision: number
  approved_revision: number | null
  requester_id: string
  requester_email: string
  target_id: string
  target_email: string
  source_shift_id: string
  target_shift_id: string | null
  source_snapshot: AssignmentSnapshot
  target_snapshot: AssignmentSnapshot | null
  note: string | null
  manager_response: string | null
  target_accepted_at: string | null
}
type Proposal = {
  request_type: ChangeType
  source_shift_id: string
  target_id: string
  note: string
}
export type ChangeReview = {
  can_decide: boolean
  request: ShiftChange
  proposed: AssignmentSnapshot[]
  availability: ShiftAvailability[]
  conflicts: string[]
}

function changesPath(org: string) {
  return `/organisations/${org}/shift-changes`
}

export const shiftChangeApi = {
  list: (
    org: string,
    view: 'incoming' | 'outgoing' | 'management',
    signal: AbortSignal,
  ) =>
    request<ShiftChange[]>(
      changesPath(org) +
        (view === 'management' ? '/management' : `?direction=${view}`),
      { signal },
    ),
  colleagues: (org: string, signal: AbortSignal) =>
    request<{ id: string; email: string }[]>(changesPath(org) + '/colleagues', {
      signal,
    }),
  create: (org: string, body: Proposal) =>
    request<ShiftChange>(changesPath(org), { method: 'POST', body }),
  respond: (
    org: string,
    id: string,
    decision: 'accept' | 'decline',
    targetShift?: string,
  ) =>
    request<ShiftChange>(`${changesPath(org)}/${id}/target-decision`, {
      method: 'POST',
      body: { decision, target_shift_id: targetShift },
    }),
  withdraw: (org: string, id: string) =>
    request<ShiftChange>(`${changesPath(org)}/${id}/withdraw`, {
      method: 'POST',
    }),
  review: (org: string, id: string, signal?: AbortSignal) =>
    request<ChangeReview>(`${changesPath(org)}/${id}/review`, { signal }),
  decide: (
    org: string,
    id: string,
    body: {
      decision: 'approve' | 'decline'
      revision: number
      acknowledge_warnings: boolean
      manager_response: string
    },
  ) =>
    request<ShiftChange>(`${changesPath(org)}/${id}/manager-decision`, {
      method: 'POST',
      body,
    }),
}
