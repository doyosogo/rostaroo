import { WorkspacePageHeader } from './WorkspacePageHeader'
import { TeamMetric } from './TeamPresentation'
import { RequestStatus } from './RequestPresentation'
import { Icon } from './Icon'
import { accountName } from './workspaceIdentity'
import { ReviewHeading } from './ReviewHeading'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError, fetchMyShifts, shiftChangeApi } from './api'
import type {
  ChangeReview,
  ChangeType,
  PersonalShift,
  ShiftChange,
  ShiftAvailability,
} from './api'
import { buttonClass, errorMessage, fieldClass, linkClass } from './Forms'
import { AssignmentDetails } from './RosterAmendments'

const statusText: Record<ShiftChange['status'], string> = {
  pending_target: 'Awaiting colleague',
  pending_manager: 'Awaiting manager',
  approved: 'Approved',
  declined: 'Declined',
  withdrawn: 'Withdrawn',
  stale: 'Stale · roster changed',
}
const availabilityText: Record<ShiftAvailability, string> = {
  not_submitted: 'Availability not submitted',
  unavailable: 'Unavailable that day',
  outside_hours: 'Outside submitted availability',
  within_hours: 'Within submitted availability',
}
type Props = { organisationId: string; onExpired: () => void }

function report(
  cause: unknown,
  onExpired: () => void,
  setError: (message: string) => void,
) {
  if (cause instanceof ApiError && cause.status === 401) onExpired()
  else setError(errorMessage(cause))
}

function isActive(row: ShiftChange) {
  return row.status === 'pending_target' || row.status === 'pending_manager'
}

function shiftLabel(shift: PersonalShift) {
  return `${shift.shift_date} · ${shift.start}–${shift.end}`
}

function PersonalRequestDetails({
  row,
  standalone,
}: {
  row: ShiftChange
  standalone: boolean
}) {
  const RequestHeading = standalone ? 'h3' : 'h5'
  const AssignmentHeading = standalone ? 'h4' : 'h6'
  const assignments = [
    {
      shift: row.source_snapshot,
      original: row.requester_email,
      proposed: row.target_email,
    },
    ...(row.target_snapshot
      ? [
          {
            shift: row.target_snapshot,
            original: row.target_email,
            proposed: row.requester_email,
          },
        ]
      : []),
  ]
  const outcome =
    row.status === 'declined'
      ? row.target_accepted_at
        ? 'Declined by a manager'
        : 'Declined by the colleague'
      : statusText[row.status]
  const tone =
    row.status === 'approved'
      ? 'scheduled'
      : isActive(row)
        ? 'pending'
        : row.status === 'declined' || row.status === 'stale'
          ? 'negative'
          : 'neutral'

  return (
    <>
      <div className="request-row-heading">
        <span className="dashboard-icon" data-tone="review">
          <Icon name="cover" />
        </span>
        <RequestHeading className="employee-request-title">
          {row.request_type === 'cover' ? 'Shift cover' : 'Shift swap'}
        </RequestHeading>
        <RequestStatus tone={tone}>{outcome}</RequestStatus>
      </div>
      {row.target_accepted_at && (
        <p className="requests-guidance">Colleague consent recorded.</p>
      )}
      <div className="request-comparison employee-comparison">
        <div className="request-comparison-panel">
          <AssignmentHeading className="employee-assignment-title">
            Original assignments
          </AssignmentHeading>
          {assignments.map(({ shift, original }, index) => (
            <div className="request-assignment" key={index}>
              <p className="request-person">{original}</p>
              <AssignmentDetails value={shift} />
            </div>
          ))}
        </div>
        <div className="request-comparison-panel request-proposed">
          <AssignmentHeading className="employee-assignment-title">
            {row.status === 'approved'
              ? 'Assignments at approval'
              : 'Proposed assignments'}
          </AssignmentHeading>
          {assignments.map(({ shift, proposed }, index) => (
            <div className="request-assignment" key={index}>
              <p className="request-person">{proposed}</p>
              <AssignmentDetails value={shift} />
            </div>
          ))}
          {row.request_type === 'swap' && !row.target_snapshot && (
            <p className="requests-guidance">
              No counterpart shift was selected.
            </p>
          )}
        </div>
      </div>
      {row.note && <p>Request note · {row.note}</p>}
      {row.manager_response && <p>Manager response · {row.manager_response}</p>}
    </>
  )
}

export function PersonalShiftChanges({
  organisationId,
  onExpired,
  shifts,
  shiftsLoading = false,
  shiftsFailed = false,
  standalone = false,
}: Props & {
  shifts: PersonalShift[]
  shiftsLoading?: boolean
  shiftsFailed?: boolean
  standalone?: boolean
}) {
  const SectionHeading = standalone ? 'h2' : 'h4'
  const [lists, setLists] = useState<{
    incoming: ShiftChange[]
    outgoing: ShiftChange[]
    colleagues: { id: string; email: string }[]
  } | null>(null)
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const feedback = useRef<HTMLParagraphElement>(null)
  useEffect(() => {
    if (message) feedback.current?.focus()
  }, [message])
  const [proposal, setProposal] = useState<
    Parameters<typeof shiftChangeApi.create>[1] | null
  >(null)
  const proposalForm = useRef<HTMLFormElement>(null)
  const proposalReviewButton = useRef<HTMLButtonElement>(null)
  const restoreProposalFocus = useRef(false)
  const [responding, setResponding] = useState<ShiftChange | null>(null)

  const reserved = new Set([
    ...(lists?.outgoing.filter(isActive).map((row) => row.source_shift_id) ??
      []),
    ...(lists?.incoming.filter(isActive).map((row) => row.target_shift_id) ??
      []),
  ])
  const hasEligibleShift = shifts.some((shift) => !reserved.has(shift.id))

  useEffect(() => {
    const controller = new AbortController()
    const signal = controller.signal
    void Promise.all([
      shiftChangeApi.list(organisationId, 'incoming', signal),
      shiftChangeApi.list(organisationId, 'outgoing', signal),
      shiftChangeApi.colleagues(organisationId, signal),
    ])
      .then(([incoming, outgoing, colleagues]) => {
        if (!signal.aborted) setLists({ incoming, outgoing, colleagues })
      })
      .catch((cause: unknown) => {
        if (!signal.aborted) report(cause, onExpired, setError)
      })
    return () => controller.abort()
  }, [organisationId, onExpired, attempt])

  function reload() {
    setError('')
    setAttempt((value) => value + 1)
  }

  function review(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    setError('')
    const data = new FormData(event.currentTarget)
    const source_shift_id = String(data.get('shift'))
    const target_id = String(data.get('colleague'))
    if (!source_shift_id || !target_id) {
      setError('Select one of your shifts and a colleague.')
      return
    }
    if (
      !shifts.some((shift) => shift.id === source_shift_id) ||
      reserved.has(source_shift_id)
    ) {
      setError(
        'This shift already has an active request. Check Incoming or Outgoing requests.',
      )
      return
    }
    setProposal({
      request_type: data.get('kind') as ChangeType,
      source_shift_id,
      target_id,
      note: String(data.get('note')).trim(),
    })
  }

  useEffect(() => {
    if (!proposal && restoreProposalFocus.current) {
      proposalReviewButton.current?.focus()
      restoreProposalFocus.current = false
    }
  }, [proposal])

  function cancelProposal() {
    if (busy) return
    restoreProposalFocus.current = true
    setProposal(null)
  }

  async function mutate(
    action: () => Promise<ShiftChange>,
    result: string,
    sent = false,
  ) {
    setBusy(true)
    setError('')
    setMessage('')
    try {
      await action()
      if (sent) {
        proposalForm.current?.reset()
        setProposal(null)
      }
      setResponding(null)
      setMessage(result)
      reload()
    } catch (cause) {
      if (
        sent &&
        cause instanceof ApiError &&
        cause.status === 409 &&
        cause.message.includes('active request')
      ) {
        setProposal(null)
        reload()
        setError(
          'This shift already has an active request. Check Incoming or Outgoing requests.',
        )
      } else report(cause, onExpired, setError)
    } finally {
      setBusy(false)
    }
  }

  return (
    <section className="employee-shift-requests" aria-label="My shift requests">
      {!standalone && (
        <h3 className="font-serif text-2xl">My shift requests</h3>
      )}
      <div className="requests-toolbar">
        <p id="shift-request-explanation" className="requests-guidance">
          The roster changes after manager approval.
        </p>
        <button
          type="button"
          className="roster-control"
          disabled={busy}
          onClick={reload}
        >
          <Icon name="history" /> Refresh requests
        </button>
      </div>
      {error && (
        <p role="alert" className="request-blocker">
          {error}
        </p>
      )}
      {message && (
        <p role="status" ref={feedback} tabIndex={-1}>
          {message}
        </p>
      )}
      {!lists && !error && <p role="status">Loading shift requests…</p>}
      {lists && (
        <>
          <nav
            aria-label="Shift request sections"
            className="flex flex-wrap gap-2"
          >
            {[
              ['create-shift-request', 'Create request'],
              ['incoming-shift-requests', 'Incoming requests'],
              ['outgoing-shift-requests', 'Outgoing requests'],
            ].map(([id, label]) => (
              <a key={id} href={`#${id}`} className="roster-control">
                {label}
              </a>
            ))}
          </nav>
          <section
            aria-labelledby="create-shift-request"
            className="dashboard-panel employee-form"
          >
            <SectionHeading
              id="create-shift-request"
              tabIndex={-1}
              className="employee-section-title"
            >
              Create a request
            </SectionHeading>
            {shifts.some((shift) => reserved.has(shift.id)) && (
              <p className="request-warning">
                Shifts with active requests are unavailable for new requests.
                Check Incoming or Outgoing requests for their status.
              </p>
            )}
            {shifts.length === 0 && !shiftsLoading && !shiftsFailed && (
              <p>No assigned shifts to request for this week.</p>
            )}
            {shifts.length > 0 && (
              <form
                ref={proposalForm}
                onSubmit={review}
                className={proposal ? 'hidden' : 'employee-proposal-fields'}
                aria-describedby="shift-request-explanation"
                aria-busy={busy}
                noValidate
              >
                <label>
                  Request type
                  <select className={fieldClass} name="kind">
                    <option value="cover">Cover</option>
                    <option value="swap">Swap</option>
                  </select>
                </label>
                <label>
                  Your shift
                  <select className={fieldClass} name="shift">
                    <option value="">Choose your shift</option>
                    {shifts.map((shift) => (
                      <option
                        key={shift.id}
                        value={shift.id}
                        disabled={reserved.has(shift.id)}
                      >
                        {shiftLabel(shift)}
                        {reserved.has(shift.id) && ' · Active request'}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Colleague
                  <select className={fieldClass} name="colleague">
                    <option value="">Choose a colleague</option>
                    {lists.colleagues.map((member) => (
                      <option key={member.id} value={member.id}>
                        {member.email}
                      </option>
                    ))}
                  </select>
                </label>
                <label>
                  Optional request note
                  <input className={fieldClass} name="note" maxLength={200} />
                </label>
                <div>
                  <button
                    ref={proposalReviewButton}
                    className={buttonClass}
                    disabled={busy || !hasEligibleShift}
                  >
                    Review request
                  </button>
                </div>
              </form>
            )}
            {proposal && (
              <section
                className="employee-confirmation"
                aria-labelledby="confirm-shift-request-title"
                onKeyDown={(event) => {
                  if (event.key === 'Escape') cancelProposal()
                }}
              >
                <ReviewHeading id="confirm-shift-request-title">
                  Confirm shift request
                </ReviewHeading>
                <p>
                  Send this {proposal.request_type} request to{' '}
                  {
                    lists.colleagues.find(
                      (member) => member.id === proposal.target_id,
                    )?.email
                  }
                  ?
                </p>
                {shifts
                  .filter((shift) => shift.id === proposal.source_shift_id)
                  .map((shift) => (
                    <div key={shift.id}>
                      <AssignmentDetails value={shift} />
                    </div>
                  ))}
                {proposal.note && (
                  <p className="break-words">{proposal.note}</p>
                )}
                <button
                  className={buttonClass}
                  disabled={busy || reserved.has(proposal.source_shift_id)}
                  onClick={() =>
                    void mutate(
                      () => shiftChangeApi.create(organisationId, proposal),
                      'Request sent.',
                      true,
                    )
                  }
                >
                  {busy ? 'Sending request…' : 'Send request'}
                </button>{' '}
                <button
                  className={linkClass}
                  disabled={busy}
                  onClick={cancelProposal}
                >
                  Cancel request review
                </button>
              </section>
            )}
          </section>
          <div className="employee-request-columns">
            <section
              aria-labelledby="incoming-shift-requests"
              className="employee-history"
            >
              <SectionHeading
                id="incoming-shift-requests"
                tabIndex={-1}
                className="employee-section-title"
              >
                Incoming requests
              </SectionHeading>
              {!lists.incoming.length && <p>No incoming requests.</p>}
              <ul className="space-y-2">
                {lists.incoming.map((row) => (
                  <li key={row.id} className="dashboard-panel request-row">
                    <PersonalRequestDetails row={row} standalone={standalone} />
                    {row.status === 'pending_target' &&
                      responding?.id !== row.id && (
                        <button
                          className="roster-control"
                          disabled={busy}
                          onClick={() => setResponding(row)}
                        >
                          Respond
                        </button>
                      )}
                    {responding?.id === row.id &&
                      row.status === 'pending_target' && (
                        <TargetResponse
                          organisationId={organisationId}
                          row={row}
                          reserved={reserved}
                          busy={busy}
                          onExpired={onExpired}
                          onCancel={() => setResponding(null)}
                          onDecide={(decision, shift) =>
                            void mutate(
                              () =>
                                shiftChangeApi.respond(
                                  organisationId,
                                  row.id,
                                  decision,
                                  shift,
                                ),
                              decision === 'accept'
                                ? 'Accepted. Awaiting manager approval.'
                                : 'Request declined.',
                            )
                          }
                        />
                      )}
                  </li>
                ))}
              </ul>
            </section>
            <section
              aria-labelledby="outgoing-shift-requests"
              className="employee-history"
            >
              <SectionHeading
                id="outgoing-shift-requests"
                tabIndex={-1}
                className="employee-section-title"
              >
                Outgoing requests
              </SectionHeading>
              {!lists.outgoing.length && <p>No outgoing requests.</p>}
              <ul className="space-y-2">
                {lists.outgoing.map((row) => (
                  <li key={row.id} className="dashboard-panel request-row">
                    <PersonalRequestDetails row={row} standalone={standalone} />
                    {(row.status === 'pending_target' ||
                      row.status === 'pending_manager') && (
                      <button
                        className="roster-control request-decline"
                        disabled={busy}
                        onClick={() => {
                          if (window.confirm('Withdraw this shift request?'))
                            void mutate(
                              () =>
                                shiftChangeApi.withdraw(organisationId, row.id),
                              'Request withdrawn.',
                            )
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
        </>
      )}
    </section>
  )
}

function TargetResponse({
  organisationId,
  row,
  reserved,
  busy,
  onExpired,
  onCancel,
  onDecide,
}: Props & {
  row: ShiftChange
  reserved: ReadonlySet<string | null>
  busy: boolean
  onCancel: () => void
  onDecide: (decision: 'accept' | 'decline', shift?: string) => void
}) {
  const swap = row.request_type === 'swap'
  const [shifts, setShifts] = useState<PersonalShift[] | null>(null)
  const [choice, setChoice] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState('')
  useEffect(() => {
    if (!swap) return
    const controller = new AbortController()
    void fetchMyShifts(organisationId, row.week_start_date, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setShifts(data.shifts)
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) report(cause, onExpired, setError)
      })
    return () => controller.abort()
  }, [organisationId, row.week_start_date, swap, onExpired, attempt])

  return (
    <div className="space-y-2">
      <p>Accepting sends this request to a manager for final approval.</p>
      {error && (
        <div className="space-y-2">
          <p role="alert" className="request-blocker">
            {error}
          </p>
          <button
            type="button"
            className="roster-control"
            disabled={busy}
            onClick={() => {
              setError('')
              setAttempt(attempt + 1)
            }}
          >
            Retry eligible shifts
          </button>
        </div>
      )}
      {swap && !shifts && !error && (
        <p role="status">Loading your eligible shifts…</p>
      )}
      {swap && shifts && (
        <label className="block">
          Your shift to offer
          <select
            className={fieldClass}
            value={choice}
            disabled={busy}
            onChange={(event) => setChoice(event.target.value)}
          >
            <option value="">Choose your shift in this week</option>
            {shifts.map((shift) => (
              <option
                value={shift.id}
                key={shift.id}
                disabled={reserved.has(shift.id)}
              >
                {shiftLabel(shift)}
                {reserved.has(shift.id) && ' · Active request'}
              </option>
            ))}
          </select>
        </label>
      )}
      {swap && shifts?.length === 0 && (
        <p>You have no published shifts in this roster week to offer.</p>
      )}
      <div className="flex flex-wrap gap-3">
        <button
          className={buttonClass}
          disabled={busy || (swap && (!choice || reserved.has(choice)))}
          onClick={() => onDecide('accept', swap ? choice : undefined)}
        >
          Accept request
        </button>
        <button
          className="roster-control request-decline"
          disabled={busy}
          onClick={() => onDecide('decline')}
        >
          Decline request
        </button>
        <button className="roster-control" disabled={busy} onClick={onCancel}>
          Cancel response
        </button>
      </div>
    </div>
  )
}

export function ManageShiftChanges({
  organisationId,
  onExpired,
  initialRequestId,
}: Props & { initialRequestId?: string }) {
  const [rows, setRows] = useState<ShiftChange[] | null>(null)
  const [review, setReview] = useState<ChangeReview | null>(null)
  const [selected, setSelected] = useState(initialRequestId ?? '')
  const [attempt, setAttempt] = useState(0)
  const [ack, setAck] = useState(false)
  const [response, setResponse] = useState('')
  const [error, setError] = useState('')
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const reviewTrigger = useRef<HTMLButtonElement>(null)
  const reloadButton = useRef<HTMLButtonElement>(null)
  const restoreFocus = useRef(false)

  useEffect(() => {
    if (selected || !restoreFocus.current) return
    const trigger = reviewTrigger.current
    if (trigger?.isConnected) trigger.focus()
    else reloadButton.current?.focus()
    restoreFocus.current = false
  }, [selected])

  function closeReview() {
    if (busy) return
    restoreFocus.current = true
    setSelected('')
    setReview(null)
    setError('')
  }
  const needsAck =
    review?.availability.some((status) => status !== 'within_hours') ?? false

  useEffect(() => {
    const controller = new AbortController()
    void shiftChangeApi
      .list(organisationId, 'management', controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setRows(data)
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) report(cause, onExpired, setError)
      })
    return () => controller.abort()
  }, [organisationId, onExpired, attempt])

  useEffect(() => {
    if (!selected) return
    const controller = new AbortController()
    void shiftChangeApi
      .review(organisationId, selected, controller.signal)
      .then((data) => {
        if (!controller.signal.aborted) setReview(data)
      })
      .catch((cause: unknown) => {
        if (!controller.signal.aborted) report(cause, onExpired, setError)
      })
    return () => controller.abort()
  }, [organisationId, selected, onExpired, attempt])

  function reload() {
    setRows(null)
    setReview(null)
    setAck(false)
    setError('')
    setAttempt((value) => value + 1)
  }

  async function decide(decision: 'approve' | 'decline') {
    if (
      !review?.can_decide ||
      (decision === 'approve' &&
        (review.conflicts.length > 0 || (needsAck && !ack)))
    )
      return
    if (
      !window.confirm(
        `${decision === 'approve' ? 'Approve' : 'Decline'} this shift change?`,
      )
    )
      return
    setBusy(true)
    setError('')
    setMessage('')
    try {
      const saved = await shiftChangeApi.decide(
        organisationId,
        review.request.id,
        {
          decision,
          revision: review.request.roster_revision,
          acknowledge_warnings: ack,
          manager_response: response.trim(),
        },
      )
      setMessage(
        saved.status === 'approved'
          ? 'Approved. The published schedule has changed.'
          : 'Request declined.',
      )
      setSelected('')
      reload()
    } catch (cause) {
      report(cause, onExpired, setError)
      if (cause instanceof ApiError && cause.status === 409) {
        setReview(null)
        setError(
          `${cause.message} Reload shift requests and review the current assignments before trying again.`,
        )
      }
    } finally {
      setBusy(false)
    }
  }

  const pending =
    rows?.filter((row) => row.status === 'pending_manager').length ?? 0

  return (
    <section className="requests-page" aria-labelledby="shift-management-title">
      <WorkspacePageHeader
        eyebrow="Shift management"
        title="Shift change requests"
        headingId="shift-management-title"
        context="Review cover and swaps after colleague consent."
        contextIcon="cover"
      />
      <div className="requests-body">
        {rows && (
          <dl
            className="team-metrics request-metrics"
            aria-label="Consented shift change requests"
          >
            <TeamMetric
              label="Awaiting manager review"
              icon="availability"
              tone="pending"
            >
              <strong>{pending}</strong>
            </TeamMetric>
            <TeamMetric label="Cover requests" icon="cover" tone="neutral">
              <strong>
                {rows.filter((row) => row.request_type === 'cover').length}
              </strong>
            </TeamMetric>
            <TeamMetric label="Swap requests" icon="shifts" tone="neutral">
              <strong>
                {rows.filter((row) => row.request_type === 'swap').length}
              </strong>
            </TeamMetric>
          </dl>
        )}
        <div className="requests-toolbar">
          <h2>Consented requests</h2>
          <button
            type="button"
            className="roster-control"
            onClick={reload}
            ref={reloadButton}
            disabled={busy}
          >
            <Icon name="history" /> Reload shift requests
          </button>
        </div>
        {error && (
          <p role="alert" className="request-blocker">
            {error}
          </p>
        )}
        {message && <p role="status">{message}</p>}
        {!rows && !error && <p role="status">Loading manager requests…</p>}
        {rows?.length === 0 && (
          <p className="dashboard-panel">No consented requests to review.</p>
        )}
        <ul className="requests-list">
          {rows?.map((row) => (
            <li
              className="dashboard-panel request-row"
              key={row.id}
              data-resolved={row.status !== 'pending_manager'}
            >
              <div className="request-row-heading">
                <span className="dashboard-icon" data-tone="review">
                  <Icon name="cover" />
                </span>
                <h3>
                  {row.request_type === 'cover' ? 'Shift cover' : 'Shift swap'}
                </h3>
                <RequestStatus
                  tone={
                    row.status === 'approved'
                      ? 'scheduled'
                      : row.status === 'pending_manager'
                        ? 'pending'
                        : row.status === 'stale' || row.status === 'declined'
                          ? 'negative'
                          : 'neutral'
                  }
                >
                  {statusText[row.status]}
                </RequestStatus>
              </div>
              <details className="request-identities">
                <summary className="request-person capitalize">
                  {accountName(row.requester_email)} →{' '}
                  {accountName(row.target_email)}
                </summary>
                <p>Requester · {row.requester_email}</p>
                <p>Colleague · {row.target_email}</p>
              </details>
              <div>
                <strong>Requested shift</strong> ·{' '}
                <AssignmentDetails value={row.source_snapshot} />
              </div>
              {row.target_snapshot && (
                <div>
                  <strong>Offered in return</strong> ·{' '}
                  <AssignmentDetails value={row.target_snapshot} />
                </div>
              )}
              {row.note && <p>Request note · {row.note}</p>}
              {row.manager_response && (
                <p>Manager response · {row.manager_response}</p>
              )}
              {row.target_accepted_at && (
                <p className="requests-guidance">Colleague consent recorded.</p>
              )}
              <button
                type="button"
                className="roster-control"
                disabled={busy || selected === row.id}
                onClick={(event) => {
                  reviewTrigger.current = event.currentTarget
                  setError('')
                  setReview(null)
                  setAck(false)
                  setResponse('')
                  setSelected(row.id)
                }}
              >
                Review request
              </button>
            </li>
          ))}
        </ul>
        {selected && !review && !error && (
          <p role="status">Loading assignment review…</p>
        )}
        {review && (
          <section
            className="dashboard-panel request-review"
            aria-labelledby="manager-shift-review-title"
            onKeyDown={(event) => {
              if (event.key === 'Escape') closeReview()
            }}
          >
            <ReviewHeading id="manager-shift-review-title">
              Proposed assignments
            </ReviewHeading>
            <button
              type="button"
              className="roster-control"
              disabled={busy}
              onClick={closeReview}
            >
              Close review
            </button>
            <div className="request-comparison">
              <div className="request-comparison-panel">
                <h4 className="mb-2 font-semibold">Original assignments</h4>
                <p className="request-person">
                  {review.request.requester_email}
                </p>
                <AssignmentDetails value={review.request.source_snapshot} />
                {review.request.target_snapshot && (
                  <div className="mt-2">
                    <p className="request-person">
                      {review.request.target_email}
                    </p>
                    <AssignmentDetails value={review.request.target_snapshot} />
                  </div>
                )}
              </div>
              <div className="request-comparison-panel request-proposed">
                <h4 className="font-semibold">After approval</h4>
                {review.proposed.map((shift, index) => (
                  <div key={index} className="request-assignment">
                    <p className="request-person">
                      {shift.assigned_user_id === review.request.target_id
                        ? review.request.target_email
                        : review.request.requester_email}
                    </p>
                    <AssignmentDetails value={shift} />
                    <p
                      className={
                        review.availability[index] !== 'within_hours'
                          ? 'request-warning'
                          : 'requests-guidance'
                      }
                    >
                      {review.availability[index] !== 'within_hours' &&
                        'Warning: '}
                      {availabilityText[review.availability[index]]}
                    </p>
                  </div>
                ))}
              </div>
            </div>
            {review.conflicts.map((conflict) => (
              <p role="alert" className="request-blocker" key={conflict}>
                <strong>Blocks approval:</strong> {conflict}
              </p>
            ))}
            {review.can_decide && (
              <div className="request-decision">
                <h4>Manager decision</h4>
                {needsAck && (
                  <label className="flex items-center gap-2">
                    <input
                      type="checkbox"
                      checked={ack}
                      disabled={busy}
                      onChange={(event) => setAck(event.target.checked)}
                    />
                    I acknowledge availability warnings.
                  </label>
                )}
                <label>
                  Optional manager response
                  <input
                    className={fieldClass}
                    value={response}
                    maxLength={200}
                    disabled={busy}
                    onChange={(event) => setResponse(event.target.value)}
                  />
                </label>
                <div className="flex flex-wrap gap-3">
                  <button
                    className={buttonClass}
                    disabled={
                      busy || review.conflicts.length > 0 || (needsAck && !ack)
                    }
                    onClick={() => void decide('approve')}
                  >
                    Approve shift change
                  </button>
                  <button
                    className="roster-control request-decline"
                    disabled={busy}
                    onClick={() => void decide('decline')}
                  >
                    Decline shift change
                  </button>
                </div>
              </div>
            )}
          </section>
        )}
      </div>
    </section>
  )
}
