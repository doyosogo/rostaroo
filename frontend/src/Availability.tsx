import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError, availabilityApi } from './api'
import type {
  AvailabilityDay,
  AvailabilityInterval,
  TeamAvailabilityMember,
  WeeklyAvailability,
} from './api'
import { buttonClass, errorMessage, fieldClass, linkClass } from './Forms'

const weekdays = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
]
const panelClass = 'rounded-3xl border border-[#d7e1d6] bg-[#eef3e9] p-5 sm:p-8'
const timePattern = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/u

function emptyWeek(): AvailabilityDay[] {
  return weekdays.map((_, index) => ({ weekday: index + 1, intervals: [] }))
}

function validateDay(intervals: AvailabilityInterval[]): string | null {
  if (
    intervals.some(
      ({ start, end }) =>
        !timePattern.test(start) || !(timePattern.test(end) || end === '24:00'),
    )
  ) {
    return 'Enter times in HH:MM format. Use 24:00 only as an end time.'
  }
  if (intervals.some(({ start, end }) => start >= end)) {
    return 'End time must be later than start time. Split overnight hours across two days.'
  }
  const ordered = [...intervals].sort((left, right) =>
    left.start.localeCompare(right.start),
  )
  if (
    ordered.some(
      (interval, index) => index > 0 && ordered[index - 1].end > interval.start,
    )
  ) {
    return 'Time intervals cannot overlap.'
  }
  return null
}

type AvailabilityProps = { organisationId: string; onExpired: () => void }

export function MyAvailability({
  organisationId,
  onExpired,
  onClose,
  onDirtyChange,
}: AvailabilityProps & {
  onClose: () => void
  onDirtyChange?: (dirty: boolean) => void
}) {
  const [saved, setSaved] = useState<WeeklyAvailability | null>(null)
  const [days, setDays] = useState<AvailabilityDay[]>(emptyWeek)
  const [loadError, setLoadError] = useState('')
  const [loadAttempt, setLoadAttempt] = useState(0)
  const [saving, setSaving] = useState(false)
  const [changed, setChanged] = useState(false)
  const [checked, setChecked] = useState(false)
  const [saveError, setSaveError] = useState('')
  const [feedback, setFeedback] = useState('')

  useEffect(() => {
    const controller = new AbortController()
    availabilityApi
      .own(organisationId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) {
          setSaved(result)
          setDays(result.days ?? emptyWeek())
        }
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        if (cause instanceof ApiError && cause.status === 401) onExpired()
        else setLoadError(errorMessage(cause))
      })
    return () => controller.abort()
  }, [organisationId, onExpired, loadAttempt])

  useEffect(() => {
    onDirtyChange?.(changed)
    if (!changed) return
    function warnBeforeLeaving(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', warnBeforeLeaving)
    return () => window.removeEventListener('beforeunload', warnBeforeLeaving)
  }, [changed, onDirtyChange])

  function updateDay(weekday: number, intervals: AvailabilityInterval[]) {
    setDays((current) =>
      current.map((day) =>
        day.weekday === weekday ? { weekday, intervals } : day,
      ),
    )
    setChanged(true)
    setFeedback('')
  }

  function close() {
    if (
      !changed ||
      window.confirm('Discard your unsaved availability changes?')
    )
      onClose()
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setChecked(true)
    setSaveError('')
    setFeedback('')
    if (days.some((day) => validateDay(day.intervals))) return

    setSaving(true)
    try {
      const result = await availabilityApi.save(organisationId, days)
      setSaved(result)
      setDays(result.days ?? emptyWeek())
      setChanged(false)
      setChecked(false)
      setFeedback('Availability saved.')
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onExpired()
      else setSaveError(errorMessage(cause))
    } finally {
      setSaving(false)
    }
  }

  return (
    <section className={panelClass} aria-labelledby="my-availability-title">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 id="my-availability-title" className="font-serif text-3xl">
          My availability
        </h2>
        <button
          type="button"
          disabled={saving}
          className={linkClass}
          onClick={close}
        >
          Close editor
        </button>
      </div>
      <p className="mb-4">
        Enter the hours you can work each week in Adelaide local time. This does
        not assign shifts.
      </p>
      {loadError && (
        <div className="space-y-2">
          <p role="alert">{loadError}</p>
          <button
            type="button"
            className={linkClass}
            onClick={() => {
              setLoadError('')
              setLoadAttempt((current) => current + 1)
            }}
          >
            Try again
          </button>
        </div>
      )}
      {!saved && !loadError && <p role="status">Loading availability…</p>}
      {saved && (
        <form
          noValidate
          onSubmit={submit}
          aria-busy={saving}
          className="space-y-4"
        >
          {saved.days === null && (
            <p className="font-semibold">Availability not submitted yet.</p>
          )}
          <p id="availability-time-help" className="text-sm">
            Use 24-hour times such as 09:00. Enter 24:00 to end at midnight.
          </p>
          <div className="grid gap-3 lg:grid-cols-2">
            {days.map(({ weekday, intervals }) => {
              const label = weekdays[weekday - 1]
              const error = checked ? validateDay(intervals) : null
              const errorId = `availability-error-${weekday}`
              return (
                <fieldset
                  key={weekday}
                  disabled={saving}
                  className="min-w-0 space-y-3 rounded-xl border border-[#cbd8cc] bg-white p-4"
                >
                  <legend className="px-1 font-semibold">{label}</legend>
                  <label className="flex min-h-11 items-center gap-3">
                    <input
                      type="checkbox"
                      aria-label={`${label} available`}
                      checked={intervals.length > 0}
                      onChange={(event) => {
                        updateDay(
                          weekday,
                          event.target.checked ? [{ start: '', end: '' }] : [],
                        )
                      }}
                    />
                    Available to work
                    {!intervals.length && (
                      <span
                        aria-hidden="true"
                        className="ml-auto text-sm text-[#40564c]"
                      >
                        Unavailable
                      </span>
                    )}
                  </label>
                  {intervals.map((interval, index) => (
                    <div
                      key={index}
                      className="grid grid-cols-2 items-end gap-2"
                    >
                      {(['start', 'end'] as const).map((field) => (
                        <label
                          key={field}
                          className="min-w-0 text-sm font-semibold"
                        >
                          {field === 'start' ? 'Start' : 'End'}
                          <input
                            aria-label={`${label} ${field} time ${index + 1}`}
                            aria-describedby={
                              error
                                ? `availability-time-help ${errorId}`
                                : 'availability-time-help'
                            }
                            aria-invalid={error ? true : undefined}
                            type="text"
                            value={interval[field]}
                            maxLength={5}
                            placeholder="HH:MM"
                            className={fieldClass}
                            onChange={(event) =>
                              updateDay(
                                weekday,
                                intervals.map((item, position) =>
                                  position === index
                                    ? { ...item, [field]: event.target.value }
                                    : item,
                                ),
                              )
                            }
                          />
                        </label>
                      ))}
                      <button
                        type="button"
                        className={`${linkClass} col-span-2 min-h-11 justify-self-start text-sm`}
                        aria-label={`Remove ${label} interval ${index + 1}`}
                        onClick={() =>
                          updateDay(
                            weekday,
                            intervals.filter(
                              (_, position) => position !== index,
                            ),
                          )
                        }
                      >
                        Remove
                      </button>
                    </div>
                  ))}
                  {intervals.length > 0 && intervals.length < 1440 && (
                    <button
                      type="button"
                      className={linkClass}
                      aria-label={`Add ${label} interval`}
                      onClick={() =>
                        updateDay(weekday, [
                          ...intervals,
                          { start: '', end: '' },
                        ])
                      }
                    >
                      Add interval
                    </button>
                  )}
                  {error && (
                    <p
                      id={errorId}
                      role="alert"
                      className="text-sm text-[#852a24]"
                    >
                      {error}
                    </p>
                  )}
                </fieldset>
              )
            })}
          </div>
          {saveError && (
            <p role="alert" className="text-[#852a24]">
              {saveError}
            </p>
          )}
          {feedback && (
            <p role="status" className="font-semibold">
              {feedback}
            </p>
          )}
          <button type="submit" className={buttonClass} disabled={saving}>
            {saving ? 'Saving availability…' : 'Save availability'}
          </button>
        </form>
      )}
    </section>
  )
}

export function TeamAvailability({
  organisationId,
  onExpired,
}: AvailabilityProps) {
  const [members, setMembers] = useState<TeamAvailabilityMember[] | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    availabilityApi
      .team(organisationId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setMembers(result)
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        if (cause instanceof ApiError && cause.status === 401) onExpired()
        else setError(errorMessage(cause))
      })
    return () => controller.abort()
  }, [organisationId, onExpired, attempt])

  function refresh() {
    setMembers(null)
    setError('')
    setAttempt((current) => current + 1)
  }

  return (
    <section className={panelClass} aria-labelledby="team-availability-title">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
        <h2 id="team-availability-title" className="font-serif text-3xl">
          Team availability
        </h2>
        {(members || error) && (
          <button type="button" className={linkClass} onClick={refresh}>
            {error ? 'Try again' : 'Refresh availability'}
          </button>
        )}
      </div>
      <p className="mb-4">Recurring weekly hours in Adelaide local time.</p>
      {error && <p role="alert">{error}</p>}
      {!members && !error && <p role="status">Loading team availability…</p>}
      {members?.length === 0 && <p>No team members yet.</p>}
      <ul className="space-y-2">
        {members?.map((member) => (
          <li
            key={member.id}
            className="rounded-xl border border-[#cbd8cc] bg-white p-3"
          >
            {member.availability.days === null ? (
              <p className="break-words">
                <strong>{member.email}</strong> · {member.role} · Not submitted
              </p>
            ) : (
              <details>
                <summary className="cursor-pointer break-words">
                  <strong>{member.email}</strong> · {member.role} · Submitted
                </summary>
                <dl className="mt-3 grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
                  {member.availability.days.map((day) => (
                    <div key={day.weekday}>
                      <dt className="font-semibold">
                        {weekdays[day.weekday - 1]}
                      </dt>
                      <dd>
                        {day.intervals.length
                          ? day.intervals
                              .map(({ start, end }) => `${start}–${end}`)
                              .join(', ')
                          : 'Unavailable'}
                      </dd>
                    </div>
                  ))}
                </dl>
              </details>
            )}
          </li>
        ))}
      </ul>
    </section>
  )
}
