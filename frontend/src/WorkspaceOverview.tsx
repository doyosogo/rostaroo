import { useEffect, useState } from 'react'
import {
  ApiError,
  availabilityApi,
  fetchMyShifts,
  rosterApi,
  teamApi,
} from './api'
import type { Organisation, PersonalShift } from './api'
import { errorMessage, linkClass } from './Forms'
import {
  addDays,
  adelaideDay,
  calendarDate,
  currentMonday,
} from './rosterDates'

const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Australia/Adelaide',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})
const fullDate = new Intl.DateTimeFormat('en-AU', {
  dateStyle: 'full',
  timeZone: 'UTC',
})
const personalActions = [
  ['shifts', 'My Shifts', 'M4 6h16v14H4z M8 3v6 M16 3v6 M4 11h16'],
  [
    'availability',
    'My Availability',
    'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20 M12 6v6l4 2',
  ],
  ['time-off', 'My Time Off', 'M4 6h16v14H4z M8 3v6 M16 3v6 M8 15h8'],
  [
    'personal-shift-changes',
    'Shift Cover & Swaps',
    'M3 7h17l-4-4 M21 17H4l4 4',
  ],
] as const
const managerActions = [
  ['roster', 'Weekly Roster'],
  ['team', 'Team'],
  ['team-availability', 'Team Availability'],
  ['time-off-requests', 'Time-Off Requests'],
  ['shift-changes', 'Shift Change Requests'],
] as const

type Action = (
  (typeof personalActions)[number] | (typeof managerActions)[number]
)[0]
type Summary = { heading: string; value: string }
type Details = { cards: Summary[]; next: PersonalShift | null }

async function nextShift(id: string, now: Date, signal: AbortSignal) {
  const today = adelaideDay(now)
  const time = clock.format(now)
  const monday = currentMonday(now)
  for (let week = 0; week < 3; week++) {
    if (signal.aborted) return null
    const { shifts } = await fetchMyShifts(
      id,
      addDays(monday, week * 7),
      signal,
      false,
    )
    const next = shifts
      .filter(
        (shift) =>
          shift.shift_date > today ||
          (shift.shift_date === today && `${shift.start}:00` >= time),
      )
      .sort(
        (a, b) =>
          a.shift_date.localeCompare(b.shift_date) ||
          a.start.localeCompare(b.start),
      )[0]
    if (next) return next
  }
  return null
}

function duration(start: string, end: string) {
  function minutes(value: string) {
    const [hour, minute] = value.split(':').map(Number)
    return hour * 60 + minute
  }
  const total = minutes(end) - minutes(start)
  const hours = Math.floor(total / 60)
  const remainder = total % 60
  return [hours ? `${hours} h` : '', remainder ? `${remainder} min` : '']
    .filter(Boolean)
    .join(' ')
}

export function WorkspaceOverview({
  organisation,
  accountEmail,
  onOpen,
  onExpired,
}: {
  organisation: Organisation
  accountEmail?: string
  onOpen: (action: Action) => void
  onExpired: () => void
}) {
  const [details, setDetails] = useState<Details | null>(null)
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  const { id, role } = organisation
  const employee = role === 'employee'

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      try {
        const now = new Date()
        let result: Details
        if (employee) {
          const [next, availability] = await Promise.all([
            nextShift(id, now, signal),
            availabilityApi.own(id, signal),
          ])
          result = {
            next,
            cards: [
              {
                heading: 'Recurring availability',
                value:
                  availability.days === null
                    ? 'Not submitted yet'
                    : 'Submitted',
              },
            ],
          }
        } else {
          const [members, [roster]] = await Promise.all([
            teamApi.members(id, signal),
            rosterApi.week(id, currentMonday(now), signal),
          ])
          result = {
            next: null,
            cards: [
              {
                heading: 'Team members',
                value: members.length
                  ? String(members.length)
                  : 'No team members',
              },
              {
                heading: 'Roster this week',
                value: roster
                  ? roster.status === 'draft'
                    ? 'Draft'
                    : 'Published'
                  : 'No roster yet',
              },
            ],
          }
        }
        if (!signal.aborted) setDetails(result)
      } catch (cause) {
        if (signal.aborted) return
        if (cause instanceof ApiError && cause.status === 401) onExpired()
        else setError(errorMessage(cause))
      }
    }
    void load()
    return () => controller.abort()
  }, [id, employee, attempt, onExpired])

  const next = details?.next
  return (
    <div className="mt-4 space-y-4">
      {employee && (
        <div>
          <h2 className="font-serif text-2xl">
            Hello{accountEmail ? `, ${accountEmail.split('@')[0]}` : ''}
          </h2>
          <p className="text-sm text-[#40564c]">
            {fullDate.format(calendarDate(adelaideDay()))} · Adelaide
          </p>
        </div>
      )}
      {error && (
        <div className="space-y-2">
          <p role="alert">Could not load the overview. {error}</p>
          <button
            className={linkClass}
            onClick={() => {
              setError('')
              retry(attempt + 1)
            }}
          >
            Retry overview
          </button>
        </div>
      )}
      {!details && !error && <p role="status">Loading overview…</p>}
      {employee && details && (
        <section
          className="rounded-2xl bg-[#244c3e] p-4 text-white sm:p-5"
          aria-labelledby="next-shift-title"
        >
          <h2 id="next-shift-title" className="font-semibold">
            Next published shift
          </h2>
          {next ? (
            <>
              <p className="mt-2 font-serif text-xl">
                {fullDate.format(calendarDate(next.shift_date))}
              </p>
              <p className="mt-1 font-semibold tabular-nums">
                {next.start}–{next.end} · {duration(next.start, next.end)}
              </p>
              {next.note && <p className="mt-2 text-sm">{next.note}</p>}
              <p className="mt-2 text-xs">Adelaide local time</p>
            </>
          ) : (
            <p className="mt-2">
              No upcoming published shifts in the three-week view.
            </p>
          )}
        </section>
      )}
      <div
        className="grid grid-cols-2 gap-2 sm:gap-3"
        aria-label="Quick actions"
        role="group"
      >
        {employee
          ? personalActions.map(([action, label, path]) => (
              <button
                type="button"
                key={action}
                className="workspace-card flex min-h-20 flex-col items-start gap-2 text-left font-semibold text-[#244c3e] hover:bg-[#eef3e9]"
                onClick={() => onOpen(action)}
              >
                <svg
                  aria-hidden="true"
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="1.6"
                  strokeLinecap="round"
                  strokeLinejoin="round"
                >
                  <path d={path} />
                </svg>
                {label}
              </button>
            ))
          : managerActions.map(([action, label]) => (
              <button
                type="button"
                key={action}
                className="workspace-card min-h-12 text-left font-semibold hover:bg-[#eef3e9]"
                onClick={() => onOpen(action)}
              >
                {label}
              </button>
            ))}
      </div>
      {details && (
        <dl className="grid gap-2 sm:grid-cols-2">
          {details.cards.map(({ heading, value }) => (
            <div key={heading} className="workspace-card">
              <dt className="text-sm text-[#40564c]">{heading}</dt>
              <dd className="mt-1 font-semibold">{value}</dd>
            </div>
          ))}
        </dl>
      )}
    </div>
  )
}
