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
}: {
  organisationId: string
  onExpired: () => void
  showRequestsInitially?: boolean
}) {
  const [showRequests, setShowRequests] = useState(showRequestsInitially)
  const [monday, setMonday] = useState(currentMonday)
  const [schedule, setSchedule] = useState<PersonalSchedule | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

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
    <section
      aria-labelledby="my-shifts-title"
      className="space-y-4 rounded-3xl border border-[#d7e1d6] bg-[#eef3e9] p-4 sm:p-7"
    >
      <h2 id="my-shifts-title" className="font-serif text-3xl">
        My shifts
      </h2>
      <p className="text-[#40564c]">
        {yearDateFormat.format(calendarDate(monday))} –{' '}
        {yearDateFormat.format(calendarDate(addDays(monday, 6)))} · Adelaide
        time
      </p>
      <nav
        aria-label="My shifts week"
        className="flex flex-wrap gap-x-5 gap-y-2"
      >
        <button
          className={linkClass}
          onClick={() => navigate(addDays(monday, -7))}
        >
          Previous week
        </button>
        <button className={linkClass} onClick={() => navigate(currentMonday())}>
          This week
        </button>
        <button
          className={linkClass}
          onClick={() => navigate(addDays(monday, 7))}
        >
          Next week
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
      {!!schedule?.shifts.length && (
        <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {weekdays.map((weekday, index) => {
            const day = addDays(monday, index)
            const shifts = schedule.shifts.filter(
              (shift) => shift.shift_date === day,
            )
            if (!shifts.length) return null
            return (
              <li
                key={day}
                className="min-w-0 rounded-xl border border-[#cbd8cc] bg-white p-4"
              >
                <h3 className="font-semibold">
                  {weekday}{' '}
                  <time dateTime={day}>
                    {yearDateFormat.format(calendarDate(day))}
                  </time>
                </h3>
                <ul className="mt-2 divide-y divide-[#cbd8cc]">
                  {shifts.map((shift) => (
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
