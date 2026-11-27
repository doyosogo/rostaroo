import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError, rosterApi, teamApi } from './api'
import { RosterAmendments } from './RosterAmendments'
import type {
  RosterDetail,
  RosterShift,
  ShiftAvailability,
  ShiftInput,
  TeamMember,
} from './api'
import { buttonClass, errorMessage, fieldClass, linkClass } from './Forms'
import {
  addDays,
  calendarDate,
  currentMonday,
  dateFormat,
  weekdays,
  yearDateFormat,
} from './rosterDates'

const wallTime = /^(?:[01][0-9]|2[0-3]):[0-5][0-9]$/u
const availabilityText: Record<ShiftAvailability, string> = {
  not_submitted: 'Availability not submitted',
  unavailable: 'Unavailable on this day',
  outside_hours: 'Some or all of this shift falls outside available hours',
  within_hours: 'Within available hours',
}

function AvailabilityMessage({
  availability,
}: {
  availability: ShiftAvailability
}) {
  const warning = availability !== 'within_hours'
  return (
    <p className={warning ? 'font-medium text-[#874719]' : 'text-[#40564c]'}>
      {warning && 'Warning: '}
      {availabilityText[availability]}
    </p>
  )
}

const publicationDate = new Intl.DateTimeFormat('en-AU', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Australia/Adelaide',
})

type Editor = { date: string; shift?: RosterShift }
type LoadedWeek = { roster: RosterDetail | null; members: TeamMember[] }

export function WeeklyRoster({
  organisationId,
  onExpired,
}: {
  organisationId: string
  onExpired: () => void
}) {
  const [monday, setMonday] = useState(currentMonday)
  const [week, setWeek] = useState<LoadedWeek | null>(null)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [feedback, setFeedback] = useState('')
  const [reviewing, setReviewing] = useState(false)
  const [acknowledged, setAcknowledged] = useState(false)
  const roster = week?.roster
  const draft = roster?.status === 'draft'
  const warnings =
    reviewing && draft
      ? roster.shifts.filter(
          (shift) =>
            shift.availability && shift.availability !== 'within_hours',
        )
      : []
  const days = weekdays.map((_, index) => addDays(monday, index))
  const sunday = days[6]

  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    async function load() {
      try {
        const [summaries, members] = await Promise.all([
          rosterApi.week(organisationId, monday, signal),
          teamApi.members(organisationId, signal),
        ])
        const roster = summaries[0]
          ? await rosterApi.detail(organisationId, summaries[0].id, signal)
          : null
        if (!signal.aborted) setWeek({ roster, members })
      } catch (cause) {
        if (signal.aborted) return
        if (cause instanceof ApiError && cause.status === 401) onExpired()
        else setLoadError(errorMessage(cause))
      }
    }
    void load()
    return () => controller.abort()
  }, [organisationId, monday, attempt, onExpired])

  function navigate(next: string) {
    if (next === monday) return
    setWeek(null)
    setLoadError('')
    setActionError('')
    setEditor(null)
    setReviewing(false)
    setFeedback('')
    setMonday(next)
  }

  function handleError(cause: unknown) {
    if (cause instanceof ApiError && cause.status === 401) onExpired()
    else setActionError(errorMessage(cause))
  }

  async function createDraft() {
    setBusy(true)
    setActionError('')
    try {
      const summary = await rosterApi.create(organisationId, monday)
      const roster = await rosterApi.detail(organisationId, summary.id)
      setWeek((current) => current && { ...current, roster })
      setFeedback('Draft opened.')
    } catch (cause) {
      handleError(cause)
    } finally {
      setBusy(false)
    }
  }

  async function reviewPublication() {
    if (!roster || !draft) return
    setBusy(true)
    setReviewing(false)
    setActionError('')
    setFeedback('')
    setAcknowledged(false)
    try {
      const latest = await rosterApi.detail(organisationId, roster.id)
      setWeek((current) => current && { ...current, roster: latest })
      setEditor(null)
      setReviewing(latest.status === 'draft')
    } catch (cause) {
      handleError(cause)
    } finally {
      setBusy(false)
    }
  }

  async function publish() {
    if (
      !roster ||
      !draft ||
      !reviewing ||
      (warnings.length > 0 && !acknowledged)
    )
      return
    setBusy(true)
    setActionError('')
    try {
      const published = await rosterApi.publish(
        organisationId,
        roster.id,
        acknowledged,
        roster.updated_at,
      )
      setWeek((current) => current && { ...current, roster: published })
      setReviewing(false)
      setFeedback('Roster published.')
    } catch (cause) {
      handleError(cause)
    } finally {
      setBusy(false)
    }
  }

  function openEditor(next: Editor) {
    setActionError('')
    setFeedback('')
    setEditor(next)
  }

  async function saveShift(payload: ShiftInput) {
    if (!week?.roster || !draft || !editor) return
    setBusy(true)
    setActionError('')
    try {
      const saved = await rosterApi.saveShift(
        organisationId,
        week.roster.id,
        payload,
        editor.shift?.id,
      )
      setWeek((current) => {
        if (!current?.roster) return current
        return {
          ...current,
          roster: {
            ...current.roster,
            shifts: [
              ...current.roster.shifts.filter((shift) => shift.id !== saved.id),
              saved,
            ],
          },
        }
      })
      setEditor(null)
      setFeedback('Shift saved.')
    } catch (cause) {
      handleError(cause)
    } finally {
      setBusy(false)
    }
  }

  async function removeShift(shift: RosterShift) {
    if (!week?.roster || !draft || !window.confirm('Delete this draft shift?'))
      return
    setBusy(true)
    setActionError('')
    setFeedback('')
    try {
      await rosterApi.removeShift(organisationId, week.roster.id, shift.id)
      setWeek((current) => {
        if (!current?.roster) return current
        return {
          ...current,
          roster: {
            ...current.roster,
            shifts: current.roster.shifts.filter((row) => row.id !== shift.id),
          },
        }
      })
      if (editor?.shift?.id === shift.id) setEditor(null)
      setFeedback('Shift deleted.')
    } catch (cause) {
      handleError(cause)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section
      aria-labelledby="roster-title"
      className="space-y-5 rounded-3xl border border-[#d7e1d6] bg-[#eef3e9] p-4 sm:p-7"
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h2 id="roster-title" className="font-serif text-3xl">
            Weekly roster
          </h2>
          <p className="mt-1 text-[#40564c]">
            {yearDateFormat.format(calendarDate(monday))} –{' '}
            {yearDateFormat.format(calendarDate(sunday))} · Adelaide time
          </p>
        </div>
        {week?.roster && (
          <p className="rounded-full bg-[#dce8dc] px-3 py-2 text-sm font-semibold text-[#244c3e]">
            {draft ? 'Draft · Not published' : 'Published'}
          </p>
        )}
      </header>
      <nav aria-label="Roster week" className="flex flex-wrap gap-x-5 gap-y-2">
        <button
          disabled={busy}
          className={linkClass}
          onClick={() => navigate(addDays(monday, -7))}
        >
          Previous week
        </button>
        <button
          disabled={busy}
          className={linkClass}
          onClick={() => navigate(currentMonday())}
        >
          This week
        </button>
        <button
          disabled={busy}
          className={linkClass}
          onClick={() => navigate(addDays(monday, 7))}
        >
          Next week
        </button>
      </nav>
      {!week && !loadError && <p role="status">Loading roster…</p>}
      {loadError && (
        <div className="space-y-2">
          <p role="alert">{loadError}</p>
          <button
            className={linkClass}
            onClick={() => {
              setLoadError('')
              setAttempt((current) => current + 1)
            }}
          >
            Try again
          </button>
        </div>
      )}
      {week && !week.roster && (
        <div className="space-y-3">
          <p>No draft for this week.</p>
          <button
            disabled={busy}
            className={buttonClass}
            onClick={() => void createDraft()}
          >
            {busy ? 'Opening draft…' : 'Create draft'}
          </button>
        </div>
      )}
      {feedback && (
        <p role="status" className="font-semibold">
          {feedback}
        </p>
      )}
      {actionError && (
        <p role="alert" className="text-[#852a24]">
          {actionError}
        </p>
      )}
      {roster && !draft && (
        <p className="rounded-xl border border-[#cbd8cc] bg-white p-3">
          Published
          {roster.published_at
            ? ` on ${publicationDate.format(new Date(roster.published_at))} Adelaide time`
            : ''}
          {roster.publisher_email ? ` by ${roster.publisher_email}` : ''}.
          Published rosters are read-only.
        </p>
      )}
      {roster && !draft && week && (
        <RosterAmendments
          key={`${roster.id}:${roster.revision ?? 1}`}
          organisationId={organisationId}
          roster={roster}
          members={week.members}
          onExpired={onExpired}
          onChanged={(latest, message) => {
            setWeek((current) =>
              current?.roster?.id === latest.id
                ? { ...current, roster: latest }
                : current,
            )
            setFeedback(message)
          }}
        />
      )}
      {draft && !reviewing && (
        <button
          className={buttonClass}
          disabled={busy || editor !== null}
          onClick={() => void reviewPublication()}
        >
          Publish roster
        </button>
      )}
      {draft && reviewing && (
        <section
          aria-labelledby="publication-title"
          className="space-y-3 rounded-xl border border-[#cbd8cc] bg-white p-4"
        >
          <h3 id="publication-title" className="font-serif text-2xl">
            Review publication
          </h3>
          <p>
            {roster.shifts.length} assigned{' '}
            {roster.shifts.length === 1 ? 'shift' : 'shifts'}
          </p>
          <p>
            Publishing makes assigned shifts visible to employees. Published
            rosters are read-only. Review the full week before confirming.
          </p>
          {roster.shifts.length === 0 && (
            <p>Add at least one shift before publishing.</p>
          )}
          {warnings.length > 0 && (
            <>
              <h4 className="font-semibold">Availability warnings</h4>
              <ul className="space-y-2">
                {warnings.map((shift) => (
                  <li key={shift.id}>
                    <p className="break-words">
                      {shift.assigned_email} ·{' '}
                      {dateFormat.format(calendarDate(shift.shift_date))} ·{' '}
                      {shift.start}–{shift.end}
                    </p>
                    {shift.availability && (
                      <AvailabilityMessage availability={shift.availability} />
                    )}
                  </li>
                ))}
              </ul>
              <label className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={acknowledged}
                  disabled={busy}
                  onChange={(event) => setAcknowledged(event.target.checked)}
                />
                I acknowledge the availability warnings.
              </label>
            </>
          )}
          <div className="flex flex-wrap gap-3">
            <button
              className={buttonClass}
              disabled={
                busy ||
                !roster.shifts.length ||
                (warnings.length > 0 && !acknowledged)
              }
              onClick={() => void publish()}
            >
              {busy ? 'Publishing…' : 'Confirm publication'}
            </button>
            <button
              className={linkClass}
              disabled={busy}
              onClick={() => {
                setReviewing(false)
                setActionError('')
              }}
            >
              Cancel publication
            </button>
            {actionError && (
              <button
                className={linkClass}
                disabled={busy}
                onClick={() => void reviewPublication()}
              >
                Review latest draft
              </button>
            )}
          </div>
        </section>
      )}
      {draft && week?.roster && editor && (
        <ShiftEditor
          key={editor.shift?.id ?? editor.date}
          editor={editor}
          monday={monday}
          sunday={sunday}
          members={week.members}
          busy={busy}
          onSave={saveShift}
          onCancel={() => {
            setEditor(null)
            setActionError('')
          }}
          checkAvailability={(payload) =>
            rosterApi.checkAvailability(
              organisationId,
              week.roster!.id,
              payload,
            )
          }
          onExpired={onExpired}
        />
      )}
      {week?.roster?.shifts.length === 0 && <p>No shifts assigned yet.</p>}
      <ol className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4 xl:grid-cols-7">
        {days.map((day, index) => {
          const shifts = week?.roster?.shifts
            .filter((shift) => shift.shift_date === day)
            .sort(
              (a, b) =>
                a.start.localeCompare(b.start) ||
                a.assigned_email.localeCompare(b.assigned_email),
            )
          return (
            <li
              key={day}
              className="min-w-0 space-y-3 rounded-xl border border-[#cbd8cc] bg-white p-3"
            >
              <h3 className="font-semibold">
                {weekdays[index]}{' '}
                <time
                  className="block font-normal text-[#40564c]"
                  dateTime={day}
                >
                  {dateFormat.format(calendarDate(day))}
                </time>
              </h3>
              {draft && week && (
                <button
                  className={linkClass}
                  disabled={busy || reviewing || week.members.length === 0}
                  aria-label={`Add shift for ${weekdays[index]}`}
                  onClick={() => openEditor({ date: day })}
                >
                  Add shift
                </button>
              )}
              {shifts?.length === 0 && (
                <p className="text-sm text-[#40564c]">No shifts</p>
              )}
              <ul className="space-y-2">
                {shifts?.map((shift) => (
                  <li
                    key={shift.id}
                    className="space-y-1 rounded-lg border border-[#cbd8cc] bg-[#faf8f1] p-2 text-sm"
                  >
                    <p className="font-semibold">
                      {shift.start}–{shift.end}
                    </p>
                    <p className="break-all">{shift.assigned_email}</p>
                    {shift.note && <p className="break-words">{shift.note}</p>}
                    {shift.availability && (
                      <AvailabilityMessage availability={shift.availability} />
                    )}
                    {draft && (
                      <div className="flex flex-wrap gap-2">
                        <button
                          className={linkClass}
                          disabled={busy || reviewing}
                          onClick={() => openEditor({ date: day, shift })}
                          aria-label={`Edit shift for ${shift.assigned_email} on ${weekdays[index]} at ${shift.start}`}
                        >
                          Edit
                        </button>
                        <button
                          className={linkClass}
                          disabled={busy || reviewing}
                          onClick={() => void removeShift(shift)}
                          aria-label={`Delete shift for ${shift.assigned_email} on ${weekdays[index]} at ${shift.start}`}
                        >
                          Delete
                        </button>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </li>
          )
        })}
      </ol>
    </section>
  )
}

function ShiftEditor({
  editor,
  monday,
  sunday,
  members,
  busy,
  onSave,
  onCancel,
  checkAvailability,
  onExpired,
}: {
  editor: Editor
  monday: string
  sunday: string
  members: TeamMember[]
  busy: boolean
  onSave: (shift: ShiftInput) => Promise<void>
  onCancel: () => void
  checkAvailability: (
    shift: ShiftInput,
  ) => Promise<{ availability: ShiftAvailability }>
  onExpired: () => void
}) {
  const [error, setError] = useState('')
  const [checking, setChecking] = useState(false)
  const [availability, setAvailability] = useState<ShiftAvailability | null>(
    editor.shift?.availability ?? null,
  )
  const employee = useRef<HTMLSelectElement>(null)

  useEffect(() => employee.current?.focus(), [])

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const data = new FormData(event.currentTarget)
    const member = String(data.get('member'))
    const date = String(data.get('date'))
    const start = String(data.get('start'))
    const end = String(data.get('end'))
    const note = String(data.get('note')).trim()
    if (!member || date < monday || date > sunday) {
      setError('Select a team member and a date in this roster week.')
      return
    }
    if (
      !wallTime.test(start) ||
      !(wallTime.test(end) || end === '24:00') ||
      start >= end
    ) {
      setError(
        'Enter a start and a later end in HH:MM. Only the end can be 24:00.',
      )
      return
    }
    const payload = {
      assigned_user_id: member,
      shift_date: date,
      start,
      end,
      note,
    }
    const submitter = (event.nativeEvent as SubmitEvent).submitter
    if (submitter?.getAttribute('value') !== 'check') {
      await onSave(payload)
      return
    }
    setChecking(true)
    try {
      setAvailability((await checkAvailability(payload)).availability)
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onExpired()
      else setError(errorMessage(cause))
    } finally {
      setChecking(false)
    }
  }

  return (
    <section className="rounded-xl border border-[#cbd8cc] bg-white p-4">
      <h3 className="mb-3 font-serif text-2xl">
        {editor.shift ? 'Edit shift' : 'Add shift'}
      </h3>
      <form
        noValidate
        onSubmit={submit}
        onChange={() => {
          setAvailability(null)
          setError('')
        }}
        aria-busy={busy || checking}
      >
        <fieldset
          disabled={busy || checking}
          className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4"
        >
          <label className="min-w-0 font-semibold">
            Team member
            <select
              name="member"
              ref={employee}
              className={fieldClass}
              defaultValue={editor.shift?.assigned_user_id ?? ''}
              required
            >
              <option value="" disabled>
                Select a team member
              </option>
              {members.map((member) => (
                <option key={member.id} value={member.id}>
                  {member.email}
                </option>
              ))}
            </select>
          </label>
          <label className="font-semibold">
            Shift date
            <input
              name="date"
              type="date"
              className={fieldClass}
              min={monday}
              max={sunday}
              defaultValue={editor.date}
              required
            />
          </label>
          <label className="font-semibold">
            Start time
            <input
              name="start"
              className={fieldClass}
              defaultValue={editor.shift?.start}
              placeholder="09:00"
              maxLength={5}
              required
            />
          </label>
          <label className="font-semibold">
            End time
            <input
              name="end"
              className={fieldClass}
              defaultValue={editor.shift?.end}
              placeholder="17:00"
              maxLength={5}
              required
            />
          </label>
          <label className="font-semibold sm:col-span-2">
            Shift note (optional)
            <input
              name="note"
              className={fieldClass}
              defaultValue={editor.shift?.note ?? ''}
              maxLength={200}
            />
          </label>
        </fieldset>
        <p className="mt-2 text-sm text-[#40564c]">
          Use Adelaide local time. The end may be 24:00 for midnight. The
          assigned member can read the note after publication.
        </p>
        {availability && (
          <div role="status" className="mt-2">
            <AvailabilityMessage availability={availability} />
          </div>
        )}
        {error && (
          <p role="alert" className="mt-2 text-[#852a24]">
            {error}
          </p>
        )}
        <div className="mt-4 flex flex-wrap gap-3">
          <button
            type="submit"
            className={buttonClass}
            disabled={busy || checking}
          >
            {busy ? 'Saving…' : 'Save shift'}
          </button>
          <button
            type="submit"
            value="check"
            className={linkClass}
            disabled={busy || checking}
          >
            {checking ? 'Checking availability…' : 'Check availability'}
          </button>
          <button
            type="button"
            className={linkClass}
            disabled={busy || checking}
            onClick={onCancel}
          >
            Cancel
          </button>
        </div>
      </form>
    </section>
  )
}
