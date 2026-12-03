import { WorkspacePageHeader } from './WorkspacePageHeader'
import { RosterMetrics, RosterStatus } from './RosterSummary'
import { Icon } from './Icon'
import { RosterGrid } from './RosterGrid'
import type { RosterEditor as Editor } from './RosterGrid'
import { useRosterContext } from './RosterContext'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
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
import { ReviewHeading } from './ReviewHeading'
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

type LoadedWeek = { roster: RosterDetail | null; members: TeamMember[] }

export function WeeklyRoster({
  organisationId,
  onExpired,
  onDirtyChange,
}: {
  organisationId: string
  onExpired: () => void
  onDirtyChange?: (dirty: boolean) => void
}) {
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('all')
  const [monday, setMonday] = useState(currentMonday)
  const [week, setWeek] = useState<LoadedWeek | null>(null)
  const [loadError, setLoadError] = useState('')
  const [actionError, setActionError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [editor, setEditor] = useState<Editor | null>(null)
  const [feedback, setFeedback] = useState('')
  const [dirty, setDirty] = useState(false)
  const editorTrigger = useRef<HTMLButtonElement | null>(null)
  const publishTrigger = useRef<HTMLButtonElement>(null)
  const weekControls = useRef<HTMLElement>(null)
  const weekFocus = useRef<string | null>(null)
  const restorePublicationFocus = useRef(false)
  const [reviewing, setReviewing] = useState(false)
  const [acknowledged, setAcknowledged] = useState(false)
  const context = useRosterContext(organisationId, monday, onExpired)
  const visibleMembers = week?.members.filter((member) => {
    const email = member.email.toLowerCase()
    const term = query.trim().toLowerCase()
    return (
      (roleFilter === 'all' || member.role === roleFilter) &&
      (email.includes(term) ||
        email
          .split('@')[0]
          .replace(/[._-]+/g, ' ')
          .includes(term))
    )
  })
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

  useEffect(() => {
    onDirtyChange?.(dirty)
    if (!dirty) return
    function preventLoss(event: BeforeUnloadEvent) {
      event.preventDefault()
      event.returnValue = ''
    }
    window.addEventListener('beforeunload', preventLoss)
    return () => window.removeEventListener('beforeunload', preventLoss)
  }, [dirty, onDirtyChange])

  useEffect(() => {
    if (!editor && !busy && editorTrigger.current) {
      editorTrigger.current.focus()
      editorTrigger.current = null
    }
    if (!reviewing && !busy && restorePublicationFocus.current) {
      publishTrigger.current?.focus()
      restorePublicationFocus.current = false
    }
  }, [editor, busy, reviewing])

  useEffect(() => {
    if ((!week && !loadError) || !weekFocus.current) return
    if (document.activeElement === document.body) {
      weekControls.current
        ?.querySelector<HTMLButtonElement>(
          `[data-week-control="${weekFocus.current}"]`,
        )
        ?.focus()
    }
    weekFocus.current = null
  }, [week, loadError])

  function canDiscard() {
    return !dirty || window.confirm('Discard your unsaved roster changes?')
  }

  function navigate(next: string, control: string) {
    if (next === monday || !canDiscard()) return
    weekFocus.current = control
    setDirty(false)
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

  function cancelPublication() {
    if (busy) return
    restorePublicationFocus.current = true
    setReviewing(false)
    setActionError('')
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

  function openEditor(next: Editor, trigger: HTMLButtonElement) {
    if (
      editor?.date === next.date &&
      editor.shift?.id === next.shift?.id &&
      editor.memberId === next.memberId
    )
      return
    if (!canDiscard()) return
    setDirty(false)
    editorTrigger.current = trigger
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
      setDirty(false)
      setFeedback('Shift saved.')
    } catch (cause) {
      handleError(cause)
    } finally {
      setBusy(false)
    }
  }

  async function removeShift(shift: RosterShift) {
    if (
      !week?.roster ||
      !draft ||
      (editor?.shift?.id === shift.id && !canDiscard()) ||
      !window.confirm('Delete this draft shift?')
    )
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
      if (editor?.shift?.id === shift.id) {
        setEditor(null)
        setDirty(false)
      }
      setFeedback('Shift deleted.')
    } catch (cause) {
      handleError(cause)
    } finally {
      setBusy(false)
    }
  }

  function renderSummary({
    amend,
    history,
    busy: amendmentBusy,
  }: {
    amend?: ReactNode
    history?: ReactNode
    busy?: boolean
  } = {}) {
    return (
      <>
        <div className="schedule-toolbar">
          {week && (
            <>
              <label className="schedule-search">
                <Icon name="search" />
                <span className="sr-only">Search employees</span>
                <input
                  type="search"
                  value={query}
                  placeholder="Search employees"
                  onChange={(event) => setQuery(event.target.value)}
                />
              </label>
              <label className="schedule-filter">
                <span className="sr-only">Filter by role</span>
                <select
                  value={roleFilter}
                  onChange={(event) => setRoleFilter(event.target.value)}
                >
                  <option value="all">All roles</option>
                  <option value="owner">Owners</option>
                  <option value="manager">Managers</option>
                  <option value="employee">Employees</option>
                </select>
              </label>
            </>
          )}
          <nav
            ref={weekControls}
            aria-label="Roster week"
            className="week-controls"
          >
            <button
              disabled={busy || amendmentBusy}
              className="roster-control"
              data-week-control="previous"
              onClick={() => navigate(addDays(monday, -7), 'previous')}
            >
              <Icon name="previous" />
              <span className="sr-only">Previous week</span>
            </button>
            <button
              disabled={busy || amendmentBusy}
              className="roster-control"
              data-week-control="current"
              onClick={() => navigate(currentMonday(), 'current')}
            >
              This week
            </button>
            <button
              disabled={busy || amendmentBusy}
              className="roster-control"
              data-week-control="next"
              onClick={() => navigate(addDays(monday, 7), 'next')}
            >
              <Icon name="next" />
              <span className="sr-only">Next week</span>
            </button>
          </nav>
          <div className="roster-primary-action">
            {amend}
            {draft && !reviewing && (
              <button
                type="button"
                className="roster-control roster-publish"
                ref={publishTrigger}
                disabled={busy || editor !== null}
                onClick={() => void reviewPublication()}
              >
                <Icon name="publish" /> Publish roster
              </button>
            )}
          </div>
        </div>
        {roster && <RosterStatus roster={roster} action={history} />}
      </>
    )
  }

  const range = `${yearDateFormat.format(calendarDate(monday))} – ${yearDateFormat.format(calendarDate(sunday))} · Adelaide time`

  return (
    <section aria-labelledby="roster-title" className="schedule-workspace">
      <WorkspacePageHeader
        eyebrow="Scheduling"
        title="Weekly roster"
        headingId="roster-title"
        context={range}
        contextIcon="shifts"
      />
      <div className="roster-body">
        {roster && !draft && week ? (
          <RosterAmendments
            key={`${roster.id}:${roster.revision ?? 1}`}
            organisationId={organisationId}
            roster={roster}
            members={week.members}
            onExpired={onExpired}
            onDirtyChange={setDirty}
            renderSummary={renderSummary}
            onChanged={(latest, message) => {
              setWeek((current) =>
                current?.roster?.id === latest.id
                  ? { ...current, roster: latest }
                  : current,
              )
              setFeedback(message)
            }}
          />
        ) : (
          renderSummary()
        )}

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
          <div className="roster-detail-panel space-y-3">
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
        {draft && reviewing && (
          <section
            aria-labelledby="publication-title"
            onKeyDown={(event) => {
              if (event.key === 'Escape') cancelPublication()
            }}
            className="roster-detail-panel space-y-3"
          >
            <ReviewHeading id="publication-title">
              Review publication
            </ReviewHeading>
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
                        <AvailabilityMessage
                          availability={shift.availability}
                        />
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
                onClick={cancelPublication}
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
            key={editor.shift?.id ?? `${editor.memberId}:${editor.date}`}
            editor={editor}
            monday={monday}
            sunday={sunday}
            members={week.members}
            busy={busy}
            onSave={saveShift}
            onChange={() => setDirty(true)}
            onCancel={() => {
              if (!canDiscard()) return
              setDirty(false)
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
        {week && (
          <RosterMetrics
            roster={week.roster}
            memberCount={week.members.length}
          />
        )}
        {week?.roster?.shifts.length === 0 && <p>No shifts assigned yet.</p>}
        {week && visibleMembers?.length === 0 && week.members.length > 0 && (
          <p role="status">No team members match these filters.</p>
        )}
        {week && (visibleMembers?.length || !week.members.length) ? (
          <RosterGrid
            days={days}
            members={visibleMembers ?? []}
            shifts={roster?.shifts ?? []}
            context={context}
            draft={draft}
            disabled={busy || reviewing}
            onEdit={openEditor}
            onDelete={(shift) => void removeShift(shift)}
          />
        ) : null}
      </div>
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
  onChange,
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
  onChange: () => void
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
    <section className="roster-detail-panel">
      <h3 className="mb-3 font-serif text-2xl">
        {editor.shift ? 'Edit shift' : 'Add shift'}
      </h3>
      <form
        noValidate
        onSubmit={submit}
        onChange={() => {
          onChange()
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
              defaultValue={
                editor.shift?.assigned_user_id ?? editor.memberId ?? ''
              }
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
              aria-describedby="shift-hours-help"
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
              aria-describedby="shift-hours-help"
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
        <p id="shift-hours-help" className="mt-2 text-sm text-[#40564c]">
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
