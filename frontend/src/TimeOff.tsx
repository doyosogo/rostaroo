import { ReviewHeading } from './ReviewHeading'
import { useCallback, useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError, timeOffApi } from './api'
import type { TimeOffRequest, TimeOffReview, TimeOffStatus } from './api'
import { buttonClass, errorMessage, fieldClass, linkClass } from './Forms'
import { calendarDate, yearDateFormat } from './rosterDates'

const panel =
  'space-y-4 rounded-3xl border border-[#d7e1d6] bg-[#eef3e9] p-4 sm:p-7'
const card = 'space-y-2 rounded-xl border border-[#cbd8cc] bg-white p-4'
type Props = { organisationId: string; onExpired: () => void }
type Filter = TimeOffStatus | 'all' | 'upcoming'

function RequestDetails({ row }: { row: TimeOffRequest }) {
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
        {' · '}
        <span className="capitalize">{row.status}</span>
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
    <section aria-labelledby="my-time-off-title" className={panel}>
      <h2 id="my-time-off-title" className="font-serif text-3xl">
        My time off
      </h2>
      <p>
        Requests cover full days in Adelaide. Only approved requests block shift
        assignments.
      </p>
      {view.error && (
        <p role="alert" className="text-[#852a24]">
          {view.error}
        </p>
      )}
      {view.feedback && <p role="status">{view.feedback}</p>}
      <form onSubmit={submit} noValidate aria-busy={view.busy} className={card}>
        <fieldset disabled={view.busy} className="grid gap-3 sm:grid-cols-2">
          <label className="font-semibold">
            Start date
            <input className={fieldClass} name="start" type="date" required />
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
      <h3 className="font-serif text-2xl">Request history</h3>
      {!view.rows && !view.error && (
        <p role="status">Loading time-off requests…</p>
      )}
      {!view.rows && view.error && (
        <button className={linkClass} onClick={view.reload}>
          Retry history
        </button>
      )}
      {view.rows?.length === 0 && <p>No time-off requests yet.</p>}
      <ul className="space-y-3">
        {view.rows?.map((row) => (
          <li key={row.id} className={card}>
            <RequestDetails row={row} />
            {row.status === 'pending' && (
              <button
                type="button"
                className={linkClass}
                disabled={view.busy}
                onClick={() => {
                  if (
                    window.confirm('Withdraw this pending time-off request?')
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
  )
}

export function TimeOffManagement({
  organisationId,
  onExpired,
  initialRequestId,
}: Props & { initialRequestId?: string }) {
  const [filter, setFilter] = useState<Filter>('pending')
  const load = useCallback(
    (signal: AbortSignal) => timeOffApi.review(organisationId, filter, signal),
    [organisationId, filter],
  )
  const view = useTimeOff<TimeOffReview>(load, onExpired)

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
    <section aria-labelledby="time-off-requests-title" className={panel}>
      <h2 id="time-off-requests-title" className="font-serif text-3xl">
        Time-off requests
      </h2>
      <p>
        Resolve assigned shift conflicts before approving. Published shifts are
        read-only.
      </p>
      <label className="block max-w-xs font-semibold">
        Show requests
        <select
          className={fieldClass}
          value={filter}
          disabled={view.busy}
          onChange={(event) => {
            setFilter(event.target.value as Filter)
            view.reload()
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
      <p className="text-sm text-[#40564c]">
        A conflicting published assignment must be corrected through a roster
        amendment before time off can be approved.
      </p>
      {view.error && (
        <p role="alert" className="text-[#852a24]">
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
      {view.rows?.length === 0 && <p>No requests match this view.</p>}
      <ul className="space-y-3">
        {view.rows?.map((row) => (
          <li key={row.id} className={card}>
            {row.id === initialRequestId ? (
              <ReviewHeading id="dashboard-time-off-review">
                {row.requester_email} · {row.requester_role}
              </ReviewHeading>
            ) : (
              <h3 className="break-all font-semibold">
                {row.requester_email} · {row.requester_role}
              </h3>
            )}
            <RequestDetails row={row} />
            {row.status === 'pending' && (
              <form
                onSubmit={(event) => decide(event, row)}
                aria-busy={view.busy}
                className="space-y-2"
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
                      className={linkClass}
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
    </section>
  )
}
