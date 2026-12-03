import { Icon } from './Icon'
import { ReviewHeading } from './ReviewHeading'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { amendmentApi, ApiError, rosterApi } from './api'
import type {
  AmendmentAction,
  AmendmentEvent,
  AmendmentInput,
  RosterDetail,
  ShiftAvailability,
  TeamMember,
} from './api'
import { buttonClass, errorMessage, fieldClass, linkClass } from './Forms'
import { addDays, calendarDate, yearDateFormat } from './rosterDates'

const formatMoment = new Intl.DateTimeFormat('en-AU', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Australia/Adelaide',
})
const timePattern = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/u
const warnings: Record<ShiftAvailability, string> = {
  not_submitted: 'Availability not submitted',
  unavailable: 'Unavailable on this day',
  outside_hours: 'Some or all of this shift falls outside available hours',
  within_hours: 'Within available hours',
}

export function AssignmentDetails({
  value,
}: {
  value: {
    shift_date: string
    start: string
    end: string
    note?: string | null
  }
}) {
  return (
    <>
      <time dateTime={value.shift_date}>
        {yearDateFormat.format(calendarDate(value.shift_date))}
      </time>
      {' · '}
      {value.start}–{value.end}
      {value.note && <p className="break-words">{value.note}</p>}
    </>
  )
}

type Props = {
  organisationId: string
  roster: RosterDetail
  members: TeamMember[]
  onExpired: () => void
  onDirtyChange: (dirty: boolean) => void
  onChanged: (roster: RosterDetail, message: string) => void
  renderSummary: (controls: {
    amend: ReactNode
    history: ReactNode
    busy: boolean
  }) => ReactNode
}

export function RosterAmendments({
  organisationId,
  roster,
  members,
  onExpired,
  onDirtyChange,
  onChanged,
  renderSummary,
}: Props) {
  const [mode, setMode] = useState<'form' | 'history' | null>(null)
  const [dirty, setDirty] = useState(false)
  const reviewButton = useRef<HTMLButtonElement>(null)
  const restoreFormFocus = useRef(false)
  const [action, setAction] = useState<AmendmentAction>('add')
  const [shiftId, setShiftId] = useState('')
  const [review, setReview] = useState<AmendmentInput | null>(null)
  const [warning, setWarning] = useState<ShiftAvailability | null>(null)
  const [ack, setAck] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [past, setPast] = useState<AmendmentEvent[] | null>(null)
  const [stale, setStale] = useState(false)
  const [attempt, setAttempt] = useState(0)
  const selected = roster.shifts.find((shift) => shift.id === shiftId)
  const lastDay = addDays(roster.week_start_date, 6)
  const needsAck = !!warning && warning !== 'within_hours'

  useEffect(() => {
    if (mode !== 'history') return
    const controller = new AbortController()
    amendmentApi
      .history(organisationId, roster.id, controller.signal)
      .then((entries) => {
        if (!controller.signal.aborted) setPast(entries)
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        if (cause instanceof ApiError && cause.status === 401) onExpired()
        else setError(errorMessage(cause))
      })
    return () => controller.abort()
  }, [organisationId, roster.id, mode, onExpired, attempt])

  function fail(cause: unknown) {
    if (cause instanceof ApiError && cause.status === 401) onExpired()
    else {
      setError(errorMessage(cause))
      if (
        cause instanceof ApiError &&
        cause.status === 409 &&
        cause.message.includes('revision changed')
      )
        setStale(true)
    }
  }

  useEffect(() => {
    if (!review && restoreFormFocus.current) {
      reviewButton.current?.focus()
      restoreFormFocus.current = false
    }
  }, [review])

  function clearDirty() {
    setDirty(false)
    onDirtyChange(false)
  }

  function toggle(next: 'form' | 'history') {
    if (dirty && !window.confirm('Discard your unsaved amendment?')) return
    clearDirty()
    setMode(mode === next ? null : next)
    setReview(null)
    setError('')
    setPast(null)
  }

  async function propose(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const fields = new FormData(event.currentTarget)
    const reason = String(fields.get('reason')).trim()
    if (!reason || Array.from(reason).length > 200) {
      setError('Enter an amendment reason of 1 to 200 characters.')
      return
    }
    if (action !== 'add' && !selected) {
      setError('Choose an existing shift.')
      return
    }
    const payload: AmendmentInput = {
      action,
      revision: roster.revision ?? 1,
      reason,
      acknowledge_warnings: false,
      ...(action !== 'add' && selected ? { shift_id: selected.id } : {}),
    }
    setWarning(null)
    setAck(false)
    if (action !== 'remove') {
      const assigned_user_id = String(fields.get('member'))
      const shift_date = String(fields.get('date'))
      const start = String(fields.get('start'))
      const end = String(fields.get('end'))
      if (
        !assigned_user_id ||
        shift_date < roster.week_start_date ||
        shift_date > lastDay
      ) {
        setError('Choose a team member and a date within the roster week.')
        return
      }
      if (
        !timePattern.test(start) ||
        !(timePattern.test(end) || end === '24:00') ||
        start >= end
      ) {
        setError(
          'Enter a start and a later end in HH:MM. Only the end can be 24:00.',
        )
        return
      }
      payload.shift = {
        assigned_user_id,
        shift_date,
        start,
        end,
        note: String(fields.get('note')).trim(),
      }
      setBusy(true)
      try {
        const result = await amendmentApi.preview(
          organisationId,
          roster.id,
          payload.shift,
        )
        setWarning(result.availability)
      } catch (cause) {
        fail(cause)
        return
      } finally {
        setBusy(false)
      }
    }
    setReview(payload)
  }

  async function confirm() {
    if (!review || stale || (needsAck && !ack)) return
    setBusy(true)
    setError('')
    try {
      const latest = await amendmentApi.amend(organisationId, roster.id, {
        ...review,
        acknowledge_warnings: ack,
      })
      clearDirty()
      onChanged(latest, 'Amendment saved.')
    } catch (cause) {
      fail(cause)
    } finally {
      setBusy(false)
    }
  }

  async function reload() {
    if (
      dirty &&
      !window.confirm(
        'Discard this amendment and load the latest published roster?',
      )
    )
      return
    setBusy(true)
    setError('')
    try {
      const latest = await rosterApi.detail(organisationId, roster.id)
      setStale(false)
      clearDirty()
      setReview(null)
      onChanged(
        latest,
        'Latest published schedule loaded. Review it before making an amendment.',
      )
    } catch (cause) {
      fail(cause)
    } finally {
      setBusy(false)
    }
  }

  function memberName(id: string) {
    return members.find((member) => member.id === id)?.email ?? id
  }

  return (
    <>
      {renderSummary({
        busy,
        amend: (
          <button
            type="button"
            className="roster-control"
            disabled={busy}
            aria-expanded={mode === 'form'}
            onClick={() => toggle('form')}
          >
            <Icon name="edit" /> Amend roster
          </button>
        ),
        history: (
          <button
            type="button"
            className="roster-control roster-history-action"
            disabled={busy}
            aria-expanded={mode === 'history'}
            onClick={() => toggle('history')}
          >
            <Icon name="history" /> Change history
          </button>
        ),
      })}
      {mode && (
        <section
          className="roster-detail-panel space-y-3"
          aria-label="Published roster amendments"
        >
          {error && (
            <p role="alert" className="text-[#852a24]">
              {error}
            </p>
          )}
          {mode === 'form' && (
            <>
              <h3 className="text-xl font-bold">Preparing an amendment</h3>
              <p>
                Staff can see confirmed changes when they refresh or reopen
                Rostaroo.
              </p>
              {stale && (
                <button
                  type="button"
                  disabled={busy}
                  className={linkClass}
                  onClick={() => void reload()}
                >
                  Reload published roster
                </button>
              )}
              <form
                hidden={review !== null}
                noValidate
                onSubmit={propose}
                onChange={() => {
                  setDirty(true)
                  onDirtyChange(true)
                }}
                aria-busy={busy}
              >
                <fieldset
                  disabled={busy || stale}
                  className="grid gap-3 sm:grid-cols-2"
                >
                  <label>
                    Amendment action
                    <select
                      className={fieldClass}
                      value={action}
                      onChange={(event) => {
                        setAction(event.target.value as AmendmentAction)
                        setShiftId('')
                      }}
                    >
                      <option value="add">Add shift</option>
                      <option value="update">Update or reassign shift</option>
                      <option value="remove">Remove shift</option>
                    </select>
                  </label>
                  {action !== 'add' && (
                    <label>
                      Existing shift
                      <select
                        className={fieldClass}
                        value={shiftId}
                        onChange={(event) => setShiftId(event.target.value)}
                      >
                        <option value="">Select a shift</option>
                        {roster.shifts.map((shift) => (
                          <option key={shift.id} value={shift.id}>
                            {shift.shift_date} · {shift.start}–{shift.end} ·{' '}
                            {shift.assigned_email}
                          </option>
                        ))}
                      </select>
                    </label>
                  )}
                  {action !== 'remove' && (
                    <div
                      key={selected?.id ?? action}
                      className="grid gap-3 sm:col-span-2 sm:grid-cols-2"
                    >
                      <label>
                        Assignee
                        <select
                          name="member"
                          className={fieldClass}
                          defaultValue={selected?.assigned_user_id ?? ''}
                        >
                          <option value="">Select a team member</option>
                          {members.map((member) => (
                            <option key={member.id} value={member.id}>
                              {member.email}
                            </option>
                          ))}
                        </select>
                      </label>
                      <label>
                        Assignment date
                        <input
                          name="date"
                          type="date"
                          className={fieldClass}
                          min={roster.week_start_date}
                          max={lastDay}
                          defaultValue={
                            selected?.shift_date ?? roster.week_start_date
                          }
                        />
                      </label>
                      <label>
                        Assignment start
                        <input
                          name="start"
                          className={fieldClass}
                          maxLength={5}
                          defaultValue={selected?.start}
                          placeholder="09:00"
                        />
                      </label>
                      <label>
                        Assignment end
                        <input
                          name="end"
                          className={fieldClass}
                          maxLength={5}
                          defaultValue={selected?.end}
                          placeholder="17:00"
                        />
                      </label>
                      <label>
                        Assignment note
                        <input
                          name="note"
                          className={fieldClass}
                          maxLength={200}
                          defaultValue={selected?.note ?? ''}
                        />
                      </label>
                    </div>
                  )}
                  <label className="sm:col-span-2">
                    Amendment reason
                    <input
                      name="reason"
                      className={fieldClass}
                      maxLength={200}
                      required
                    />
                  </label>
                  <div>
                    <button
                      ref={reviewButton}
                      type="submit"
                      className={buttonClass}
                    >
                      {busy ? 'Checking amendment…' : 'Review amendment'}
                    </button>
                  </div>
                </fieldset>
              </form>
              {review && (
                <section
                  aria-labelledby="review-amendment"
                  className="space-y-3"
                >
                  <ReviewHeading id="review-amendment">
                    Confirm schedule change
                  </ReviewHeading>
                  <div className="grid gap-3 sm:grid-cols-2">
                    {selected && review.action !== 'add' && (
                      <div className="rounded-lg border border-[#cbd8cc] p-3">
                        <p className="font-semibold">
                          Before · {selected.assigned_email}
                        </p>
                        <AssignmentDetails value={selected} />
                      </div>
                    )}
                    {review.shift && (
                      <div className="rounded-lg border border-[#cbd8cc] p-3">
                        <p className="font-semibold">
                          After · {memberName(review.shift.assigned_user_id)}
                        </p>
                        <AssignmentDetails value={review.shift} />
                      </div>
                    )}
                  </div>
                  {review.action === 'remove' && (
                    <p>This assignment will be removed.</p>
                  )}
                  <p>Reason · {review.reason}</p>
                  {warning && (
                    <p
                      className={
                        needsAck
                          ? 'rounded-lg border border-[#874719] p-3 text-[#874719]'
                          : undefined
                      }
                    >
                      {needsAck && 'Warning: '}
                      {warnings[warning]}
                    </p>
                  )}
                  {needsAck && (
                    <label className="flex items-center gap-2">
                      <input
                        type="checkbox"
                        checked={ack}
                        disabled={busy}
                        onChange={(event) => setAck(event.target.checked)}
                      />
                      I acknowledge the availability warning.
                    </label>
                  )}
                  <div className="flex flex-wrap gap-4">
                    <button
                      type="button"
                      className={buttonClass}
                      disabled={busy || stale || (needsAck && !ack)}
                      onClick={() => void confirm()}
                    >
                      {busy ? 'Saving amendment…' : 'Confirm amendment'}
                    </button>
                    <button
                      type="button"
                      className={linkClass}
                      disabled={busy}
                      onClick={() => {
                        restoreFormFocus.current = true
                        setReview(null)
                        setError('')
                      }}
                    >
                      Back to amendment
                    </button>
                  </div>
                </section>
              )}
            </>
          )}
          {mode === 'history' && (
            <section aria-labelledby="amendment-history" className="space-y-2">
              <h3 id="amendment-history" className="font-serif text-2xl">
                Change history
              </h3>
              {!past && !error && <p role="status">Loading change history…</p>}
              {!past && error && (
                <button
                  type="button"
                  className={linkClass}
                  onClick={() => {
                    setError('')
                    setAttempt((current) => current + 1)
                  }}
                >
                  Retry history
                </button>
              )}
              {past?.length === 0 && <p>No amendments yet.</p>}
              <ol className="space-y-3">
                {past?.map((entry) => (
                  <li
                    key={entry.revision}
                    className="space-y-1 rounded-xl border border-[#cbd8cc] p-3"
                  >
                    <p className="font-semibold">
                      Revision {entry.revision} · {entry.action}
                    </p>
                    <p>
                      {entry.actor_email} ·{' '}
                      {formatMoment.format(new Date(entry.created_at))} Adelaide
                      time
                    </p>
                    <p className="break-words">Reason · {entry.reason}</p>
                    {entry.before && (
                      <div>
                        Before · {memberName(entry.before.assigned_user_id)}{' '}
                        <AssignmentDetails value={entry.before} />
                      </div>
                    )}
                    {entry.after && (
                      <div>
                        After · {memberName(entry.after.assigned_user_id)}{' '}
                        <AssignmentDetails value={entry.after} />
                      </div>
                    )}
                  </li>
                ))}
              </ol>
            </section>
          )}
        </section>
      )}
    </>
  )
}
