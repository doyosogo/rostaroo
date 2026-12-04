import { WorkspacePageHeader } from './WorkspacePageHeader'
import { TeamMetric } from './TeamPresentation'
import { RequestStatus, requestDate } from './RequestPresentation'
import { Icon } from './Icon'
import { accountName } from './workspaceIdentity'
import { ReviewHeading } from './ReviewHeading'
import { useCallback, useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError, timeOffApi } from './api'
import type { TimeOffRequest, TimeOffReview, TimeOffStatus } from './api'
import { buttonClass, errorMessage, fieldClass, linkClass } from './Forms'
import { calendarDate, yearDateFormat } from './rosterDates'

type Props = { organisationId: string; onExpired: () => void }
type Filter = TimeOffStatus | 'all' | 'upcoming'

const timeOffTone = {
  pending: 'pending',
  approved: 'scheduled',
  declined: 'negative',
  withdrawn: 'neutral',
} as const

function RequestDetails({
  row,
  showStatus = true,
}: {
  row: TimeOffRequest
  showStatus?: boolean
}) {
  return (
    <>
      <p className="font-semibold">
        <time dateTime={row.start_date}>
          {yearDateFormat.format(calendarDate(row.start_date))}
        </time>
        {row.end_date !== row.start_date && (
          <>
            {' '}
            –{' '}
            <time dateTime={row.end_date}>
              {yearDateFormat.format(calendarDate(row.end_date))}
            </time>
          </>
        )}
        {showStatus && (
          <>
            {' '}
            · <span className="capitalize">{row.status}</span>
          </>
        )}
      </p>
      {row.employee_note && (
        <p className="break-words">Request note · {row.employee_note}</p>
      )}
      {row.manager_response && (
        <p className="break-words">Decision note · {row.manager_response}</p>
      )}
      {row.resolved_at && (
        <p className="text-sm text-[#40564c]">
          Resolved{' '}
          {new Intl.DateTimeFormat('en-AU', {
            dateStyle: 'medium',
            timeZone: 'Australia/Adelaide',
          }).format(new Date(row.resolved_at))}
        </p>
      )}
    </>
  )
}

function useTimeOff<T>(
  load: (signal: AbortSignal) => Promise<T[]>,
  onExpired: () => void,
) {
  const [rows, setRows] = useState<T[] | null>(null)
  const [error, setError] = useState('')
  const [feedback, setFeedback] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    const controller = new AbortController()
    void load(controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setRows(result)
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        if (cause instanceof ApiError && cause.status === 401) onExpired()
        else setError(errorMessage(cause))
      })
    return () => controller.abort()
  }, [load, onExpired, attempt])

  function reload() {
    setRows(null)
    setError('')
    setAttempt((current) => current + 1)
  }

  async function mutate(action: () => Promise<unknown>, message: string) {
    setBusy(true)
    setError('')
    setFeedback('')
    try {
      await action()
      setFeedback(message)
      reload()
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onExpired()
      else setError(errorMessage(cause))
    } finally {
      setBusy(false)
    }
  }

  return { rows, error, setError, feedback, busy, reload, mutate }
}

export function MyTimeOff({ organisationId, onExpired }: Props) {
  const load = useCallback(
    (signal: AbortSignal) => timeOffApi.own(organisationId, signal),
    [organisationId],
  )
  const view = useTimeOff(load, onExpired)
  const feedback = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (view.feedback) feedback.current?.focus()
  }, [view.feedback])
  const totals = { pending: 0, approved: 0, declined: 0 }
  for (const row of view.rows ?? []) {
    if (row.status !== 'withdrawn') totals[row.status] += 1
  }

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const fields = new FormData(form)
    const start_date = String(fields.get('start'))
    const end_date = String(fields.get('end'))
    if (!start_date || !end_date || end_date < start_date) {
      view.setError('Choose a start date and an end date on or after it.')
      return
    }
    const employee_note = String(fields.get('note')).trim()
    await view.mutate(async () => {
      await timeOffApi.submit(organisationId, {
        start_date,
        end_date,
        employee_note,
      })
      form.reset()
    }, 'Time-off request submitted.')
  }

  return (
    <section
      aria-labelledby="my-time-off-title"
      className="requests-page employee-workflow"
    >
      <WorkspacePageHeader
        eyebrow="My time off"
        title="My time off"
        headingId="my-time-off-title"
        context="Request full days off and track the outcome."
        contextIcon="leave"
      />
      <div className="requests-body">
        {view.rows && (
          <dl
            className="team-metrics request-metrics"
            aria-label="My time-off totals"
          >
            <TeamMetric
              label="Pending requests"
              icon="availability"
              tone="pending"
            >
              <strong>{totals.pending}</strong>
            </TeamMetric>
            <TeamMetric label="Approved requests" icon="check" tone="scheduled">
              <strong>{totals.approved}</strong>
            </TeamMetric>
            <TeamMetric label="Declined requests" icon="leave" tone="neutral">
              <strong>{totals.declined}</strong>
            </TeamMetric>
          </dl>
        )}
        {view.error && (
          <p role="alert" className="request-blocker">
            {view.error}
          </p>
        )}
        {view.feedback && (
          <p role="status" ref={feedback} tabIndex={-1}>
            {view.feedback}
          </p>
        )}
        <div className="employee-time-off-layout">
          <form
            onSubmit={submit}
            noValidate
            aria-busy={view.busy}
            className="dashboard-panel employee-form"
          >
            <h2>Request time off</h2>
            <p className="requests-guidance">
              Only approved time off blocks shift assignments.
            </p>
            <fieldset
              disabled={view.busy}
              className="grid gap-3 sm:grid-cols-2"
            >
              <label className="font-semibold">
                Start date
                <input
                  className={fieldClass}
                  name="start"
                  type="date"
                  required
                />
              </label>
              <label className="font-semibold">
                End date
                <input className={fieldClass} name="end" type="date" required />
              </label>
              <label className="font-semibold sm:col-span-2">
                Optional request note
                <input
                  className={fieldClass}
                  name="note"
                  maxLength={200}
                  aria-describedby="note-privacy"
                />
              </label>
            </fieldset>
            <p id="note-privacy" className="text-sm">
              Keep notes brief and avoid medical or sensitive details.
            </p>
            <button disabled={view.busy} className={buttonClass}>
              {view.busy ? 'Saving…' : 'Submit request'}
            </button>
          </form>
          <section
            aria-labelledby="personal-time-off-history"
            className="employee-history"
          >
            <h2 id="personal-time-off-history">Request history</h2>
            {!view.rows && !view.error && (
              <p role="status">Loading time-off requests…</p>
            )}
            {!view.rows && view.error && (
              <button className={linkClass} onClick={view.reload}>
                Retry history
              </button>
            )}
            {view.rows?.length === 0 && <p>No time-off requests yet.</p>}
            <ul className="requests-list">
              {view.rows?.map((row) => (
                <li
                  key={row.id}
                  className="dashboard-panel request-row"
                  data-resolved={row.status !== 'pending'}
                >
                  <div className="employee-history-status">
                    <RequestStatus tone={timeOffTone[row.status]}>
                      {row.status}
                    </RequestStatus>
                  </div>
                  <RequestDetails row={row} showStatus={false} />
                  {row.created_at && (
                    <p className="requests-guidance">
                      Submitted{' '}
                      <time dateTime={row.created_at}>
                        {requestDate.format(new Date(row.created_at))}
                      </time>
                    </p>
                  )}
                  {row.status === 'pending' && (
                    <button
                      type="button"
                      className="roster-control request-decline"
                      disabled={view.busy}
                      onClick={() => {
                        if (
                          window.confirm(
                            'Withdraw this pending time-off request?',
                          )
                        ) {
                          void view.mutate(
                            () => timeOffApi.withdraw(organisationId, row.id),
                            'Request withdrawn.',
                          )
                        }
                      }}
                    >
                      Withdraw request
                    </button>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </div>
      </div>
    </section>
  )
}

export function TimeOffManagement({
  organisationId,
  onExpired,
  initialRequestId,
}: Props & { initialRequestId?: string }) {
  const [filter, setFilter] = useState<Filter>('pending')
  const upcoming = filter === 'upcoming'
  const load = useCallback(
    (signal: AbortSignal) =>
      timeOffApi.review(organisationId, upcoming ? 'upcoming' : 'all', signal),
    [organisationId, upcoming],
  )
  const view = useTimeOff<TimeOffReview>(load, onExpired)

  const visible = view.rows?.filter(
    (row) => filter === 'all' || upcoming || row.status === filter,
  )
  const totals = { pending: 0, approved: 0, declined: 0 }
  if (!upcoming) {
    for (const { status } of view.rows ?? []) {
      if (status !== 'withdrawn') totals[status] += 1
    }
  }

  function decide(event: FormEvent<HTMLFormElement>, row: TimeOffReview) {
    event.preventDefault()
    const submitter = (event.nativeEvent as SubmitEvent).submitter
    const status = submitter?.getAttribute('value')
    if (status !== 'approved' && status !== 'declined') return
    const action = status === 'approved' ? 'Approve' : 'Decline'
    if (!window.confirm(`${action} this time-off request?`)) return
    const note = String(
      new FormData(event.currentTarget).get('response'),
    ).trim()
    void view.mutate(
      () => timeOffApi.decide(organisationId, row.id, status, note),
      `Request ${status}.`,
    )
  }

  return (
    <section
      aria-labelledby="time-off-requests-title"
      className="requests-page"
    >
      <WorkspacePageHeader
        eyebrow="Time-off management"
        title="Time-off requests"
        headingId="time-off-requests-title"
        context="Review leave against staff assignments."
        contextIcon="leave"
      />
      <div className="requests-body">
        {view.rows && !upcoming && (
          <dl
            className="team-metrics request-metrics"
            aria-label="Reviewable time-off requests"
          >
            <TeamMetric
              label="Pending requests"
              icon="availability"
              tone="pending"
            >
              <strong>{totals.pending}</strong>
            </TeamMetric>
            <TeamMetric label="Approved requests" icon="check" tone="scheduled">
              <strong>{totals.approved}</strong>
            </TeamMetric>
            <TeamMetric label="Declined requests" icon="leave" tone="neutral">
              <strong>{totals.declined}</strong>
            </TeamMetric>
          </dl>
        )}
        <div className="requests-toolbar">
          <h2>Requests for review</h2>
          <label className="block max-w-xs font-semibold">
            Show requests
            <select
              className={fieldClass}
              value={filter}
              disabled={view.busy}
              onChange={(event) => {
                const next = event.target.value as Filter
                if ((next === 'upcoming') !== upcoming) view.reload()
                else view.setError('')
                setFilter(next)
              }}
            >
              <option value="pending">Pending review</option>
              <option value="upcoming">Upcoming approved time off</option>
              <option value="approved">All approved</option>
              <option value="declined">Declined</option>
              <option value="withdrawn">Withdrawn</option>
              <option value="all">All requests</option>
            </select>
          </label>
        </div>
        {visible?.some((row) => row.status === 'pending') && (
          <p className="requests-guidance">
            Remove or reassign conflicting draft shifts. Correct conflicting
            published assignments through a roster amendment before approving
            time off.
          </p>
        )}
        {view.error && (
          <p role="alert" className="request-blocker">
            {view.error}
          </p>
        )}
        {view.feedback && <p role="status">{view.feedback}</p>}
        {!view.rows && !view.error && <p role="status">Loading requests…</p>}
        {!view.rows && view.error && (
          <button className={linkClass} onClick={view.reload}>
            Try again
          </button>
        )}
        {visible?.length === 0 && (
          <p className="dashboard-panel">No requests match this view.</p>
        )}
        <ul className="requests-list">
          {visible?.map((row) => (
            <li
              key={row.id}
              className="dashboard-panel request-row"
              data-resolved={row.status !== 'pending'}
            >
              <div className="request-row-heading">
                <span className="dashboard-icon" data-tone="pending">
                  <Icon name="leave" />
                </span>
                <div>
                  {row.id === initialRequestId ? (
                    <ReviewHeading id="dashboard-time-off-review">
                      {row.requester_email} · {row.requester_role}
                    </ReviewHeading>
                  ) : (
                    <>
                      <h3 className="request-person capitalize">
                        {accountName(row.requester_email)} ·{' '}
                        {row.requester_role}
                      </h3>
                      <details className="requests-guidance request-identities">
                        <summary>Full email</summary>
                        <p>{row.requester_email}</p>
                      </details>
                    </>
                  )}
                </div>
                <RequestStatus
                  tone={
                    row.status === 'approved'
                      ? 'scheduled'
                      : row.status === 'pending'
                        ? 'pending'
                        : row.status === 'declined'
                          ? 'negative'
                          : 'neutral'
                  }
                >
                  {row.status}
                </RequestStatus>
              </div>
              <RequestDetails row={row} showStatus={false} />
              {row.created_at && (
                <p className="requests-guidance">
                  Submitted{' '}
                  <time dateTime={row.created_at}>
                    {requestDate.format(new Date(row.created_at))}
                  </time>
                </p>
              )}
              {row.status === 'pending' && (
                <form
                  onSubmit={(event) => decide(event, row)}
                  aria-busy={view.busy}
                  className="request-decision"
                >
                  <fieldset disabled={view.busy} className="space-y-2">
                    <label className="block">
                      <span>Optional decision note</span>
                      <input
                        className={fieldClass}
                        name="response"
                        maxLength={200}
                      />
                    </label>
                    <div className="flex flex-wrap gap-4">
                      <button
                        type="submit"
                        value="approved"
                        className={buttonClass}
                      >
                        Approve
                      </button>
                      <button
                        type="submit"
                        value="declined"
                        className="roster-control request-decline"
                      >
                        Decline
                      </button>
                    </div>
                  </fieldset>
                </form>
              )}
            </li>
          ))}
        </ul>
      </div>
    </section>
  )
}
