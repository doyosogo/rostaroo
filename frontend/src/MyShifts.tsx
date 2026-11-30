import { Icon } from './Icon'
import {
  durationLabel,
  relativeDay,
  shiftMinutes,
  upcomingShift,
} from './shiftPresentation'
import { useEffect, useState } from 'react'
import { ApiError, fetchMyShifts } from './api'
import { PersonalShiftChanges } from './ShiftChanges'
import { AssignmentDetails } from './RosterAmendments'
import type { PersonalSchedule } from './api'
import { errorMessage, linkClass } from './Forms'
import {
  addDays,
  calendarDate,
  currentMonday,
  weekdays,
  yearDateFormat,
} from './rosterDates'

export function MyShifts({
  organisationId,
  onExpired,
  showRequestsInitially = false,
  workplace,
  onAvailability,
}: {
  organisationId: string
  onExpired: () => void
  showRequestsInitially?: boolean
  workplace?: string
  onAvailability?: () => void
}) {
  const [showRequests, setShowRequests] = useState(showRequestsInitially)
  const [monday, setMonday] = useState(currentMonday)
  const [schedule, setSchedule] = useState<PersonalSchedule | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [layout, setLayout] = useState<'list' | 'calendar'>('list')
  const now = new Date()
  const featured = schedule ? upcomingShift(schedule.shifts, now) : undefined
  const totalMinutes =
    schedule?.shifts.reduce(
      (total, shift) => total + shiftMinutes(shift.start, shift.end),
      0,
    ) ?? 0

  useEffect(() => {
    const controller = new AbortController()
    fetchMyShifts(organisationId, monday, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setSchedule(result)
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        if (cause instanceof ApiError && cause.status === 401) onExpired()
        else setError(errorMessage(cause))
      })
    return () => controller.abort()
  }, [organisationId, monday, attempt, onExpired])

  function navigate(next: string) {
    if (next === monday) return
    setSchedule(null)
    setError('')
    setMonday(next)
  }

  function reload() {
    setSchedule(null)
    setError('')
    setAttempt((current) => current + 1)
  }

  return (
    <section aria-labelledby="my-shifts-title" className="rota-view space-y-4">
      <h2 id="my-shifts-title" className="font-serif text-3xl">
        My shifts
      </h2>
      {workplace && <p className="workspace-location">{workplace}</p>}
      <div className="rota-segments" role="group" aria-label="Rota layout">
        <button
          type="button"
          aria-pressed={layout === 'list'}
          onClick={() => setLayout('list')}
        >
          My shifts list
        </button>
        <button
          type="button"
          aria-pressed={layout === 'calendar'}
          onClick={() => setLayout('calendar')}
        >
          Calendar
        </button>
        {onAvailability && (
          <button type="button" onClick={onAvailability}>
            Availability editor
          </button>
        )}
      </div>
      <p className="text-[#40564c]">
        {yearDateFormat.format(calendarDate(monday))} –{' '}
        {yearDateFormat.format(calendarDate(addDays(monday, 6)))} · Adelaide
        time
      </p>
      <nav aria-label="My shifts week" className="week-controls">
        <button
          className={linkClass}
          onClick={() => navigate(addDays(monday, -7))}
        >
          <Icon name="previous" />
          <span className="sr-only">Previous week</span>
        </button>
        <button className={linkClass} onClick={() => navigate(currentMonday())}>
          This week
        </button>
        <button
          className={linkClass}
          onClick={() => navigate(addDays(monday, 7))}
        >
          <Icon name="next" />
          <span className="sr-only">Next week</span>
        </button>
        {schedule && (
          <button className={linkClass} onClick={reload}>
            Refresh shifts
          </button>
        )}
      </nav>
      <button
        className={linkClass}
        aria-expanded={showRequests}
        aria-controls="personal-shift-requests"
        onClick={() => setShowRequests(!showRequests)}
      >
        My shift requests
      </button>
      <div id="personal-shift-requests" hidden={!showRequests}>
        {showRequests && (
          <PersonalShiftChanges
            key={monday}
            organisationId={organisationId}
            onExpired={onExpired}
            shifts={schedule?.shifts ?? []}
          />
        )}
      </div>
      {!schedule && !error && <p role="status">Loading your shifts…</p>}
      {error && (
        <div className="space-y-2">
          <p role="alert">Unable to load your shifts. {error}</p>
          <button className={linkClass} onClick={reload}>
            Try again
          </button>
        </div>
      )}
      {schedule?.shifts.length === 0 && (
        <p>No published shifts assigned to you this week.</p>
      )}
      {featured && (
        <section
          className="featured-shift"
          aria-label="Next published shift in selected week"
        >
          <p className="featured-label">
            <Icon name="shifts" /> Next shift in this week
          </p>
          <p>
            {relativeDay(featured.shift_date, now) ??
              weekdays[
                (calendarDate(featured.shift_date).getUTCDay() + 6) % 7
              ]}{' '}
            · {yearDateFormat.format(calendarDate(featured.shift_date))}
          </p>
          <p className="featured-hours">
            {featured.start}–{featured.end}
          </p>
          <p>
            {durationLabel(shiftMinutes(featured.start, featured.end))} ·
            Adelaide local time
          </p>
          {featured.note && <p>{featured.note}</p>}
        </section>
      )}
      {schedule && (
        <div className="rota-week-summary">
          <span>
            <strong>{durationLabel(totalMinutes)}</strong> scheduled
          </span>
          <span>
            <strong>{schedule.shifts.length}</strong> published{' '}
            {schedule.shifts.length === 1 ? 'shift' : 'shifts'}
          </span>
        </div>
      )}
      {schedule && (
        <ol
          className={
            layout === 'calendar' ? 'rota-days rota-calendar' : 'rota-days'
          }
          aria-label="Published assignments by day"
        >
          {weekdays.map((weekday, index) => {
            const day = addDays(monday, index)
            const shifts = schedule.shifts.filter(
              (shift) => shift.shift_date === day,
            )
            return (
              <li key={day} className="rota-day">
                <h3 className="font-semibold">
                  {weekday}{' '}
                  <time dateTime={day}>
                    {yearDateFormat.format(calendarDate(day))}
                  </time>
                </h3>
                {!shifts.length && <p className="rota-no-shift">No shift</p>}
                <ul className="divide-y divide-[#cbd8cc]">
                  {shifts
                    .filter((shift) => shift.id !== featured?.id)
                    .map((shift) => (
                      <li key={shift.id} className="py-2">
                        <p className="font-semibold">
                          {shift.start}–{shift.end}
                        </p>
                        {shift.note && (
                          <p className="break-words">{shift.note}</p>
                        )}
                      </li>
                    ))}
                </ul>
                {shifts.some((shift) => shift.id === featured?.id) && (
                  <p className="rota-no-shift">Next shift shown above</p>
                )}
              </li>
            )
          })}
        </ol>
      )}
      {!!schedule?.history?.length && (
        <section aria-labelledby="personal-changes" className="space-y-3">
          <h3 id="personal-changes" className="font-serif text-2xl">
            My schedule changes
          </h3>
          <p>Your published schedule changed this week.</p>
          <ol className="space-y-2">
            {schedule.history.map((entry) => (
              <li
                key={entry.revision}
                className="space-y-1 rounded-xl border border-[#cbd8cc] bg-white p-3"
              >
                <p className="font-semibold">
                  {!entry.before
                    ? 'Assignment added'
                    : !entry.after
                      ? 'Assignment removed'
                      : 'Assignment updated'}
                </p>
                {entry.before && (
                  <div>
                    Before · <AssignmentDetails value={entry.before} />
                  </div>
                )}
                {entry.after && (
                  <div>
                    After · <AssignmentDetails value={entry.after} />
                  </div>
                )}
              </li>
            ))}
          </ol>
        </section>
      )}
    </section>
  )
}
