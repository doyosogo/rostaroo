import { WorkspacePageHeader } from './WorkspacePageHeader'
import { RequestStatus } from './RequestPresentation'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError, availabilityApi } from './api'
import type {
  AvailabilityDay,
  AvailabilityInterval,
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
  const [editedDays, setEditedDays] = useState<ReadonlySet<number>>(new Set())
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
    setEditedDays((current) => new Set([...current, weekday]))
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
      setEditedDays(new Set())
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
    <section
      className="requests-page employee-workflow"
      aria-labelledby="my-availability-title"
    >
      <WorkspacePageHeader
        eyebrow="My availability"
        title="My availability"
        headingId="my-availability-title"
        context="Set the hours you can work each week in Adelaide."
        contextIcon="availability"
      />
      <div className="requests-body">
        <div className="requests-toolbar">
          <h2>Recurring week</h2>
          <button
            type="button"
            disabled={saving}
            className="roster-control"
            onClick={close}
          >
            Close editor
          </button>
        </div>
        {loadError && (
          <div className="dashboard-panel space-y-2">
            <p role="alert" className="request-blocker">
              {loadError}
            </p>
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
            <div className="dashboard-panel availability-summary">
              <strong>
                {saved.days === null
                  ? 'Availability not submitted yet.'
                  : 'Recurring availability on file.'}
              </strong>
              {changed && (
                <RequestStatus tone="pending">Unsaved changes</RequestStatus>
              )}
            </div>
            <p id="availability-time-help" className="requests-guidance">
              Use 24-hour times such as 09:00. Enter 24:00 to end at midnight.
              Saving submits the full week and marks unchecked days unavailable.
            </p>
            <div className="availability-week">
              {days.map(({ weekday, intervals }) => {
                const label = weekdays[weekday - 1]
                const error = checked ? validateDay(intervals) : null
                const errorId = `availability-error-${weekday}`
                const unsubmitted =
                  saved.days === null && !editedDays.has(weekday)
                const dayStatus = unsubmitted
                  ? 'Not submitted'
                  : intervals.length
                    ? 'Available'
                    : 'Unavailable'
                return (
                  <fieldset
                    key={weekday}
                    disabled={saving}
                    className="dashboard-panel availability-day"
                  >
                    <legend className="px-1 font-semibold">{label}</legend>
                    <div className="availability-day-heading">
                      <label className="flex min-h-11 items-center gap-2">
                        <input
                          type="checkbox"
                          aria-label={`${label} available`}
                          checked={intervals.length > 0}
                          onChange={(event) => {
                            updateDay(
                              weekday,
                              event.target.checked
                                ? [{ start: '', end: '' }]
                                : [],
                            )
                          }}
                        />
                        Available to work
                      </label>
                      <RequestStatus
                        tone={
                          unsubmitted
                            ? 'neutral'
                            : intervals.length
                              ? 'scheduled'
                              : 'negative'
                        }
                      >
                        {dayStatus}
                      </RequestStatus>
                    </div>
                    {intervals.map((interval, index) => (
                      <div key={index} className="availability-interval">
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
                          className={`${linkClass} min-h-11 justify-self-start text-sm`}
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
                        className="roster-control"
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
              <p role="alert" className="request-blocker">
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
      </div>
    </section>
  )
}
