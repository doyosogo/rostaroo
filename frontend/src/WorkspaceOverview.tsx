import { Icon } from './Icon'
import type { IconName } from './Icon'
import {
  upcomingShift,
  durationLabel,
  shiftMinutes,
  relativeDay,
} from './shiftPresentation'
import { useEffect, useState } from 'react'
import { ApiError, availabilityApi, fetchMyShifts } from './api'
import type { Organisation, PersonalShift } from './api'
import { errorMessage, linkClass } from './Forms'
import {
  addDays,
  adelaideDay,
  calendarDate,
  currentMonday,
} from './rosterDates'

const fullDate = new Intl.DateTimeFormat('en-AU', {
  dateStyle: 'full',
  timeZone: 'UTC',
})
const personalActions = [
  ['shifts', 'My Shifts', 'shifts'],
  ['availability', 'My Availability', 'availability'],
  ['time-off', 'My Time Off', 'leave'],
  ['personal-shift-changes', 'Shift Cover & Swaps', 'cover'],
] as const satisfies readonly (readonly [string, string, IconName])[]
type Action = (typeof personalActions)[number][0]
type Summary = { heading: string; value: string }
type Details = { cards: Summary[]; next: PersonalShift | null }

async function nextShift(id: string, now: Date, signal: AbortSignal) {
  const monday = currentMonday(now)
  for (let week = 0; week < 3; week++) {
    if (signal.aborted) return null
    const { shifts } = await fetchMyShifts(
      id,
      addDays(monday, week * 7),
      signal,
      false,
    )
    const next = upcomingShift(shifts, now)
    if (next) return next
  }
  return null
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
  const { id } = organisation

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      try {
        const now = new Date()
        const [next, availability] = await Promise.all([
          nextShift(id, now, signal),
          availabilityApi.own(id, signal),
        ])
        if (!signal.aborted) {
          setDetails({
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
          })
        }
      } catch (cause) {
        if (signal.aborted) return
        if (cause instanceof ApiError && cause.status === 401) onExpired()
        else setError(errorMessage(cause))
      }
    }
    void load()
    return () => controller.abort()
  }, [id, attempt, onExpired])

  const next = details?.next
  return (
    <div className="mt-4 space-y-4">
      <div>
        <h2 className="font-serif text-2xl">
          Hello{accountEmail ? `, ${accountEmail.split('@')[0]}` : ''}
        </h2>
        <p className="text-sm text-[#40564c]">
          {fullDate.format(calendarDate(adelaideDay()))} · Adelaide
        </p>
      </div>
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
      {details && (
        <section className="featured-shift" aria-labelledby="next-shift-title">
          <h2 id="next-shift-title" className="featured-label">
            <Icon name="shifts" /> Next published shift
          </h2>
          {next ? (
            <>
              <p className="mt-2 font-serif text-xl">
                {fullDate.format(calendarDate(next.shift_date))}
              </p>
              <p className="featured-hours">
                {next.start}–{next.end} ·{' '}
                {durationLabel(shiftMinutes(next.start, next.end))}
              </p>
              {relativeDay(next.shift_date, new Date()) && (
                <p>{relativeDay(next.shift_date, new Date())}</p>
              )}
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
        {personalActions.map(([action, label, icon]) => (
          <button
            type="button"
            key={action}
            className="workspace-card flex min-h-20 flex-col items-start gap-2 text-left font-semibold text-[#244c3e] hover:bg-[#eef3e9]"
            onClick={() => onOpen(action)}
          >
            <Icon name={icon} />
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
