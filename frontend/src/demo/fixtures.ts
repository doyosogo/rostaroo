import type {
  AmendmentEvent,
  Invitation,
  Organisation,
  RosterDetail,
  RosterShift,
  ShiftChange,
  TeamMember,
  TimeOffReview,
  WeeklyAvailability,
} from '../httpApi'
import { addDays, currentMonday } from '../rosterDates'

export const workplace = {
  id: 'banksia-demo',
  name: 'Banksia Café',
  suburb: 'Adelaide',
  state: 'SA',
}
const manager = {
  id: 'mira',
  email: 'mira.chen@example.com',
  role: 'manager',
} as const
export const employees = [
  { id: 'alex', email: 'alex.nguyen@example.com', role: 'employee' },
  { id: 'sam', email: 'sam.patel@example.com', role: 'employee' },
  { id: 'tess', email: 'tess.morgan@example.com', role: 'employee' },
] as const
export const members: readonly TeamMember[] = [manager, ...employees]

export type DemoProfile = 'manager' | (typeof employees)[number]['id']
export const defaultEmployee: DemoProfile = employees[0].id
export function identity(profile: DemoProfile) {
  return members.find(
    ({ id }) => id === (profile === 'manager' ? manager.id : profile),
  )!
}

export function membership(profile: DemoProfile): Organisation {
  return { ...workplace, role: identity(profile).role }
}

export type DemoState = {
  version: 1
  profile: DemoProfile | null
  availability: Record<string, WeeklyAvailability>
  rosters: RosterDetail[]
  timeOff: (TimeOffReview & { requester_id: string })[]
  changes: ShiftChange[]
  history: Record<string, AmendmentEvent[]>
  invitations: Invitation[]
}

export function initialState(now = new Date()): DemoState {
  const stamp = now.toISOString()
  const monday = currentMonday(now)
  const nextMonday = addDays(monday, 7)
  const draftMonday = addDays(monday, 14)
  const [alex, sam, tess] = employees

  function roster(week: string, status: RosterDetail['status']): RosterDetail {
    return {
      id: `week-${week}`,
      week_start_date: week,
      status,
      updated_at: stamp,
      revision: status === 'published' ? 1 : 0,
      published_at: status === 'published' ? stamp : null,
      published_by_user_id: status === 'published' ? manager.id : null,
      publisher_email: status === 'published' ? manager.email : null,
      shifts: [],
    }
  }

  function shift(
    row: RosterDetail,
    member: TeamMember,
    day: number,
    start: string,
    end: string,
    note: string,
  ): RosterShift {
    const date = addDays(row.week_start_date, day)
    const result = {
      id: `${date}-${member.id}`,
      assigned_user_id: member.id,
      assigned_email: member.email,
      shift_date: date,
      start,
      end,
      note,
      availability: null,
    }
    row.shifts.push(result)
    return result
  }

  function publishedWeek(week: string) {
    const row = roster(week, 'published')
    const opening = shift(
      row,
      alex,
      0,
      '07:00',
      '12:00',
      'Opening · espresso bar',
    )
    shift(row, sam, 1, '10:00', '15:00', 'Lunch · floor service')
    shift(row, tess, 2, '07:00', '13:00', 'Opening · counter service')
    const fridayCover = shift(
      row,
      alex,
      4,
      '09:00',
      '14:00',
      'Lunch · coffee service',
    )
    shift(row, sam, 5, '12:00', '17:00', 'Closing · floor service')
    shift(row, alex, 6, '10:00', '15:00', 'Lunch · weekend service')
    const sundaySwap = shift(
      row,
      tess,
      6,
      '12:00',
      '17:00',
      'Closing · stock check',
    )
    return { row, opening, fridayCover, sundaySwap }
  }

  const { row: current, opening: amended } = publishedWeek(monday)
  const { row: next, fridayCover, sundaySwap } = publishedWeek(nextMonday)
  const draft = roster(draftMonday, 'draft')
  shift(draft, alex, 1, '07:00', '12:00', 'Opening · coffee service')
  shift(draft, sam, 4, '10:00', '16:00', 'Lunch · floor service')

  current.revision = 2
  current.last_amended_at = stamp

  function change(
    id: string,
    source: RosterShift,
    target: TeamMember,
    type: ShiftChange['request_type'],
    accepted: boolean,
  ): ShiftChange {
    return {
      id,
      status: accepted ? 'pending_manager' : 'pending_target',
      request_type: type,
      week_start_date: nextMonday,
      roster_revision: next.revision ?? 1,
      approved_revision: null,
      requester_id: source.assigned_user_id,
      requester_email: source.assigned_email,
      target_id: target.id,
      target_email: target.email,
      source_shift_id: source.id,
      target_shift_id: null,
      source_snapshot: snapshot(source),
      target_snapshot: null,
      note: accepted
        ? 'Could you cover Friday coffee service?'
        : 'Could we exchange weekend shifts?',
      manager_response: null,
      target_accepted_at: accepted ? stamp : null,
    }
  }

  return {
    version: 1,
    profile: null,
    rosters: [current, next, draft],
    availability: Object.fromEntries(
      members.map(({ id }, i) => [
        id,
        {
          timezone: 'Australia/Adelaide',
          updated_at: stamp,
          days: Array.from({ length: 7 }, (_, day) => ({
            weekday: day + 1,
            intervals:
              day === (i + 2) % 7 ? [] : [{ start: '07:00', end: '18:00' }],
          })),
        },
      ]),
    ),
    timeOff: [
      {
        id: 'leave-pending',
        requester_id: alex.id,
        requester_email: alex.email,
        requester_role: alex.role,
        start_date: draftMonday,
        end_date: draftMonday,
        status: 'pending',
        employee_note: 'Family commitment',
        manager_response: null,
        created_at: stamp,
        resolved_at: null,
      },
      {
        id: 'leave-approved',
        requester_id: sam.id,
        requester_email: sam.email,
        requester_role: sam.role,
        start_date: addDays(draftMonday, 2),
        end_date: addDays(draftMonday, 2),
        status: 'approved',
        employee_note: 'Appointment',
        manager_response: 'Thanks for the heads-up.',
        created_at: stamp,
        resolved_at: stamp,
      },
    ],
    changes: [
      change('cover-sample', fridayCover, sam, 'cover', true),
      change('swap-sample', sundaySwap, alex, 'swap', false),
    ],
    history: {
      [current.id]: [
        {
          revision: 2,
          action: 'update',
          reason: 'Confirm the espresso bar opening assignment',
          shift_id: amended.id,
          created_at: stamp,
          actor_email: manager.email,
          before: snapshot({ ...amended, note: 'Opening' }),
          after: snapshot(amended),
        },
      ],
    },
    invitations: [
      {
        id: 'invite-example',
        invited_email: 'casey.demo@example.com',
        invited_role: 'employee',
        expires_at: `${addDays(draftMonday, 7)}T00:00:00Z`,
      },
    ],
  }
}

export function snapshot({
  assigned_user_id,
  shift_date,
  start,
  end,
  note,
}: RosterShift) {
  return { assigned_user_id, shift_date, start, end, note }
}
