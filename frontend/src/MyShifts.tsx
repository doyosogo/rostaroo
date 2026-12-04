import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { ApiError, fetchMyShifts } from './api'
import type { PersonalSchedule, PersonalShift } from './api'
import { errorMessage, linkClass } from './Forms'
import { Icon } from './Icon'
import { AssignmentDetails } from './RosterAmendments'
import {
  addDays,
  calendarDate,
  currentMonday,
  dateFormat,
  mondayOf,
  weekdays,
  yearDateFormat,
} from './rosterDates'
import { PersonalShiftChanges } from './ShiftChanges'
import {
  durationLabel,
  relativeDay,
  shiftMinutes,
  upcomingShift,
} from './shiftPresentation'
import { WorkspacePageHeader } from './WorkspacePageHeader'

const fullDate = new Intl.DateTimeFormat('en-AU', {
  dateStyle: 'full',
  timeZone: 'UTC',
})

const views = [
  { key: 'list', label: 'My shifts list' },
  { key: 'calendar', label: 'Calendar' },
] as const
type Layout = (typeof views)[number]['key']

function ShiftHours({ shift }: { shift: PersonalShift }) {
  return (
    <>
      <strong>
        {shift.start}–{shift.end}
      </strong>
      {' · '}
      {durationLabel(shiftMinutes(shift.start, shift.end))}
    </>
  )
}

function ShiftSummary({
  schedule,
  monday,
  now,
}: {
  schedule: PersonalSchedule
  monday: string
  now: Date
}) {
  const featured = upcomingShift(schedule.shifts, now)
  const relative = featured && relativeDay(featured.shift_date, now)
  const total = schedule.shifts.reduce(
    (minutes, shift) => minutes + shiftMinutes(shift.start, shift.end),
    0,
  )
  const confirmed =
    schedule.shifts.length > 0 || Boolean(schedule.history?.length)
  const sunday = addDays(monday, 6)
  const shortRange =
    monday.slice(0, 4) === sunday.slice(0, 4) ? dateFormat : yearDateFormat

  return (
    <div className="shifts-summary">
      <section
        className="shifts-next"
        aria-label="Next published shift in selected week"
      >
        <Icon name="shifts" />
        <div>
          <h2>Next shift</h2>
          {featured ? (
            <>
              <time className="shifts-next-date" dateTime={featured.shift_date}>
                {fullDate.format(calendarDate(featured.shift_date))}
              </time>
              <div className="shifts-next-details">
                <p>
                  <Icon name="availability" />
                  <span>
                    <ShiftHours shift={featured} />
                    {relative && ` · ${relative}`}
                  </span>
                </p>
                {featured.note && (
                  <p>
                    <Icon name="cup" />
                    <span>{featured.note}</span>
                  </p>
                )}
              </div>
            </>
          ) : (
            <p className="shifts-next-empty">
              No upcoming published shifts in the selected week.
            </p>
          )}
        </div>
      </section>
      <section className="shifts-metric" aria-label="Weekly scheduled hours">
        <span className="dashboard-icon" data-tone="pending">
          <Icon name="availability" />
        </span>
        <div>
          <h2>
            {monday === currentMonday(now) ? 'This week' : 'Selected week'}
          </h2>
          <strong className="shifts-total">{durationLabel(total)}</strong>
          <p>
            {schedule.shifts.length} scheduled{' '}
            {schedule.shifts.length === 1 ? 'shift' : 'shifts'}
          </p>
        </div>
      </section>
      <section className="shifts-metric" aria-label="Roster publication">
        <span
          className="dashboard-icon"
          data-tone={confirmed ? 'scheduled' : 'neutral'}
        >
          <Icon name="shifts" />
        </span>
        <div>
          <h2>{confirmed ? 'Published roster' : 'Roster publication'}</h2>
          <strong className="shifts-range">
            {shortRange.format(calendarDate(monday))} –{' '}
            {shortRange.format(calendarDate(sunday))}
          </strong>
          <span
            className="dashboard-status"
            data-tone={confirmed ? 'scheduled' : 'neutral'}
          >
            {confirmed ? 'Published' : 'Publication unconfirmed'}
          </span>
        </div>
      </section>
    </div>
  )
}

function ShiftDays({
  shifts,
  monday,
  layout,
}: {
  shifts: PersonalShift[]
  monday: string
  layout: Layout
}) {
  return (
    <ol
      className={`shifts-days ${layout === 'calendar' ? 'shifts-calendar' : ''}`}
      aria-label="Published assignments by day"
    >
      {weekdays.map((weekday, index) => {
        const day = addDays(monday, index)
        const assigned = shifts.filter((shift) => shift.shift_date === day)
        return (
          <li
            key={day}
            className="shifts-day"
            data-assigned={assigned.length > 0}
          >
            <h3>
              <time dateTime={day}>
                <abbr title={weekday}>{weekday.slice(0, 3)}</abbr>,{' '}
                {dateFormat.format(calendarDate(day))}
              </time>
            </h3>
            {assigned.length === 0 ? (
              <p className="shifts-no-shift">
                <span aria-hidden="true">—</span> No shift
              </p>
            ) : (
              <ul className="shifts-assignments">
                {assigned.map((shift) => (
                  <li key={shift.id}>
                    <Icon name="shifts" />
                    <p>
                      <ShiftHours shift={shift} />
                    </p>
                    {shift.note && <p className="shifts-note">{shift.note}</p>}
                  </li>
                ))}
              </ul>
            )}
          </li>
        )
      })}
    </ol>
  )
}

export function MyShifts({
  organisationId,
  onExpired,
  requestsView = false,
  workplace,
  location,
  onAvailability,
}: {
  organisationId: string
  onExpired: () => void
  requestsView?: boolean
  workplace?: string
  location?: string
  onAvailability?: () => void
}) {
  const [showRequests, setShowRequests] = useState(false)
  const [monday, setMonday] = useState(currentMonday)
  const [schedule, setSchedule] = useState<PersonalSchedule | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [layout, setLayout] = useState<Layout>('list')
  const [pickerOpen, setPickerOpen] = useState(false)
  const picker = useRef<HTMLButtonElement>(null)
  const ids = useId()
  const now = new Date()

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

  function selectTab(event: KeyboardEvent<HTMLDivElement>) {
    let next: Layout
    if (event.key === 'Home') next = 'list'
    else if (event.key === 'End') next = 'calendar'
    else if (event.key === 'ArrowLeft' || event.key === 'ArrowRight') {
      next = layout === 'list' ? 'calendar' : 'list'
    } else return
    event.preventDefault()
    setLayout(next)
    event.currentTarget
      .querySelector<HTMLButtonElement>(`[data-layout="${next}"]`)
      ?.focus()
  }

  const requestsToggle = (
    <button
      type="button"
      className={linkClass}
      aria-expanded={showRequests}
      aria-controls={`${ids}-requests`}
      onClick={() => setShowRequests(!showRequests)}
    >
      My shift requests
    </button>
  )
  const requestsPanel = (
    <div id={`${ids}-requests`} hidden={!showRequests}>
      {showRequests && (
        <PersonalShiftChanges
          key={monday}
          organisationId={organisationId}
          onExpired={onExpired}
          shifts={schedule?.shifts ?? []}
          shiftsLoading={!schedule && !error}
          shiftsFailed={Boolean(error)}
        />
      )}
    </div>
  )

  const weekToolbar = (
    <div className="shifts-toolbar">
      <p className="shifts-week-label">
        {yearDateFormat.format(calendarDate(monday))} –{' '}
        {yearDateFormat.format(calendarDate(addDays(monday, 6)))} · Adelaide
        time
      </p>
      <nav aria-label="My shifts week" className="shifts-week-controls">
        <button
          type="button"
          aria-label="Previous week"
          onClick={() => navigate(addDays(monday, -7))}
        >
          <Icon name="previous" />
        </button>
        <button type="button" onClick={() => navigate(currentMonday())}>
          This week
        </button>
        <button
          type="button"
          aria-label="Next week"
          onClick={() => navigate(addDays(monday, 7))}
        >
          <Icon name="next" />
        </button>
        <button
          type="button"
          ref={picker}
          aria-expanded={pickerOpen}
          aria-controls={`${ids}-picker`}
          onClick={() => setPickerOpen(!pickerOpen)}
        >
          <Icon name="shifts" /> Select week
        </button>
      </nav>
      <form
        id={`${ids}-picker`}
        hidden={!pickerOpen}
        className="shifts-week-picker"
        onSubmit={(event) => {
          event.preventDefault()
          const value = new FormData(event.currentTarget).get('week-date')
          if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/u.test(value))
            return
          navigate(mondayOf(value))
          setPickerOpen(false)
          picker.current?.focus()
        }}
      >
        <label>
          Choose a date in the week
          <input
            type="date"
            name="week-date"
            key={monday}
            defaultValue={monday}
            required
          />
        </label>
        <button type="submit">Go to week</button>
      </form>
    </div>
  )

  if (requestsView) {
    return (
      <section
        className="requests-page employee-workflow"
        aria-labelledby={`${ids}-title`}
      >
        <WorkspacePageHeader
          eyebrow="Shift requests"
          title="My shift requests"
          headingId={`${ids}-title`}
          context="Arrange cover or propose a swap for a published shift."
          contextIcon="cover"
        />
        <div className="requests-body">
          {weekToolbar}
          {schedule && (
            <div>
              <button type="button" className={linkClass} onClick={reload}>
                Refresh shifts
              </button>
            </div>
          )}
          {!schedule && !error && <p role="status">Loading your shifts…</p>}
          {error && (
            <div className="dashboard-panel space-y-2">
              <p role="alert" className="request-blocker">
                Unable to load your shifts. {error}
              </p>
              <button type="button" onClick={reload} className="roster-control">
                Try again
              </button>
            </div>
          )}
          <PersonalShiftChanges
            key={monday}
            organisationId={organisationId}
            onExpired={onExpired}
            shifts={schedule?.shifts ?? []}
            shiftsLoading={!schedule && !error}
            shiftsFailed={Boolean(error)}
            standalone
          />
        </div>
      </section>
    )
  }

  return (
    <section aria-labelledby={`${ids}-title`} className="shifts-page">
      <WorkspacePageHeader
        eyebrow="My shifts"
        title="My shifts"
        headingId={`${ids}-title`}
        context={[workplace, location].filter(Boolean).join(' · ')}
      />
      <div className="shifts-body">
        <div className="shifts-segments">
          <div role="tablist" aria-label="Rota layout" onKeyDown={selectTab}>
            {views.map(({ key, label }) => (
              <button
                key={key}
                type="button"
                id={`${ids}-${key}`}
                role="tab"
                data-layout={key}
                aria-selected={layout === key}
                aria-controls={`${ids}-panel`}
                tabIndex={layout === key ? 0 : -1}
                onClick={() => setLayout(key)}
              >
                <Icon name="shifts" /> {label}
              </button>
            ))}
          </div>
          {onAvailability && (
            <button type="button" onClick={onAvailability}>
              <Icon name="cover" /> Availability editor
            </button>
          )}
        </div>
        {weekToolbar}
        <div
          role="tabpanel"
          id={`${ids}-panel`}
          aria-labelledby={`${ids}-${layout}`}
          tabIndex={0}
          className="shifts-panel"
        >
          {!schedule && !error && <p role="status">Loading your shifts…</p>}
          {error && (
            <div className="space-y-2">
              <p role="alert">Unable to load your shifts. {error}</p>
              <button type="button" className={linkClass} onClick={reload}>
                Try again
              </button>
            </div>
          )}
          {schedule && (
            <>
              <ShiftSummary schedule={schedule} monday={monday} now={now} />
              <section
                aria-labelledby={`${ids}-days`}
                className="shifts-assignments-panel"
              >
                <h2 id={`${ids}-days`}>
                  {monday === currentMonday(now)
                    ? 'Your shifts this week'
                    : 'Your shifts in the selected week'}
                </h2>
                {schedule.shifts.length === 0 && (
                  <p>No published shifts assigned to you this week.</p>
                )}
                <ShiftDays
                  shifts={schedule.shifts}
                  monday={monday}
                  layout={layout}
                />
              </section>
            </>
          )}
        </div>
        <div className="shifts-tools">
          {requestsToggle}
          {schedule && (
            <button type="button" className={linkClass} onClick={reload}>
              Refresh shifts
            </button>
          )}
        </div>
        {requestsPanel}
        {!!schedule?.history?.length && (
          <section aria-labelledby="personal-changes" className="space-y-3">
            <h2 id="personal-changes" className="font-serif text-2xl">
              My schedule changes
            </h2>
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
      </div>
    </section>
  )
}
