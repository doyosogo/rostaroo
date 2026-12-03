import { useEffect, useState } from 'react'
import { ApiError, rosterApi, shiftChangeApi, teamApi, timeOffApi } from './api'
import type {
  Organisation,
  RosterDetail,
  RosterSummary,
  ShiftChange,
  TeamMember,
  TimeOffReview,
} from './api'
import { DashboardRosterPreview } from './DashboardRosterPreview'
import { errorMessage } from './Forms'
import { Icon } from './Icon'
import type { IconName } from './Icon'
import { calendarDate, currentMonday, yearDateFormat } from './rosterDates'
import { accountName } from './workspaceIdentity'

const quickActions = [
  ['roster', 'Weekly Roster', 'Create and manage shifts', 'shifts'],
  ['team', 'Team', 'View and manage staff', 'team'],
  [
    'time-off-requests',
    'Time-Off Requests',
    'Review and approve leave',
    'leave',
  ],
  ['shift-changes', 'Shift Changes', 'Covers and swaps', 'cover'],
] as const

type Action = (typeof quickActions)[number][0]
type Tone = 'neutral' | 'scheduled' | 'pending' | 'review'

type DashboardData = {
  members: TeamMember[]
  summary: RosterSummary | undefined
  roster: RosterDetail | null
  timeOff: TimeOffReview[]
  changes: ShiftChange[]
}

async function loadDashboard(
  id: string,
  monday: string,
  signal: AbortSignal,
): Promise<DashboardData> {
  const week = async () => {
    const [summary] = await rosterApi.week(id, monday, signal)
    const detail =
      summary?.status === 'published'
        ? await rosterApi.detail(id, summary.id, signal)
        : null
    return {
      summary: detail ?? summary,
      roster: detail?.status === 'published' ? detail : null,
    }
  }
  const [members, roster, timeOff, changes] = await Promise.all([
    teamApi.members(id, signal),
    week(),
    timeOffApi.review(id, 'pending', signal),
    shiftChangeApi.list(id, 'management', signal),
  ])
  return { members, ...roster, timeOff, changes }
}

function DashboardIcon({
  icon,
  tone = 'neutral',
}: {
  icon: IconName
  tone?: Tone
}) {
  return (
    <span className="dashboard-icon" data-tone={tone}>
      <Icon name={icon} />
    </span>
  )
}

function StatusPill({ tone, children }: { tone: Tone; children: string }) {
  return (
    <span className="dashboard-status" data-tone={tone}>
      {children}
    </span>
  )
}

function MetricCard({
  label,
  value,
  icon,
  tone,
  status,
  context,
}: {
  label: string
  value: number
  icon: IconName
  tone: Tone
  status?: string
  context?: string
}) {
  return (
    <div className="dashboard-metric">
      <DashboardIcon icon={icon} tone={tone} />
      <div>
        <dt>{label}</dt>
        <dd>
          <strong>{value}</strong>
          {status && <StatusPill tone={tone}>{status}</StatusPill>}
        </dd>
        {context && <p>{context}</p>}
      </div>
    </div>
  )
}

type ReviewItem = {
  id: string
  view: 'time-off-requests' | 'shift-changes'
  title: string
  detail: string
  icon: IconName
  tone: Tone
  status: string
}

function ActionRequired({
  items,
  onOpen,
}: {
  items: ReviewItem[]
  onOpen: (action: Action, requestId?: string) => void
}) {
  return (
    <section
      className="dashboard-panel dashboard-review"
      aria-labelledby="dashboard-actions-title"
    >
      <h2 id="dashboard-actions-title">Action required</h2>
      {items.length ? (
        <ul>
          {items.map((item) => (
            <li key={`${item.view}:${item.id}`}>
              <button type="button" onClick={() => onOpen(item.view, item.id)}>
                <DashboardIcon icon={item.icon} tone={item.tone} />
                <span className="dashboard-review-copy">
                  <strong>{item.title}</strong>
                  <span>{item.detail}</span>
                </span>
                <StatusPill tone={item.tone}>{item.status}</StatusPill>
                <Icon name="arrow" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <p className="dashboard-empty">You’re all caught up.</p>
      )}
    </section>
  )
}

function ManagerSummary({
  data,
  monday,
  accountEmail,
  onOpen,
}: {
  data: DashboardData
  monday: string
  accountEmail?: string
  onOpen: (action: Action, requestId?: string) => void
}) {
  const timeOff = data.timeOff.filter(({ status }) => status === 'pending')
  const changes = data.changes.filter(
    (change) =>
      change.status === 'pending_manager' &&
      change.requester_email !== accountEmail &&
      change.target_email !== accountEmail,
  )
  const reviewItems: ReviewItem[] = [
    ...timeOff.map((row): ReviewItem => {
      const start = yearDateFormat.format(calendarDate(row.start_date))
      const dates =
        row.end_date === row.start_date
          ? start
          : `${start} – ${yearDateFormat.format(calendarDate(row.end_date))}`
      return {
        id: row.id,
        view: 'time-off-requests',
        title: 'Time-off request',
        detail: `${accountName(row.requester_email)} · ${dates}`,
        icon: 'leave',
        tone: 'pending',
        status: 'Pending',
      }
    }),
    ...changes.map((row): ReviewItem => ({
      id: row.id,
      view: 'shift-changes',
      title:
        row.request_type === 'cover'
          ? 'Shift cover request'
          : 'Shift swap request',
      detail: `${accountName(row.requester_email)} → ${accountName(row.target_email)}`,
      icon: 'cover',
      tone: 'review',
      status: 'Awaiting review',
    })),
  ]
  return (
    <>
      <dl className="dashboard-grid dashboard-metrics">
        <MetricCard
          label="Team members"
          value={data.members.length}
          icon="team"
          tone="neutral"
        />
        <MetricCard
          label="Published roster"
          value={data.roster ? 1 : 0}
          icon="shifts"
          tone="scheduled"
          context={
            data.roster
              ? 'This week'
              : data.summary?.status === 'draft'
                ? 'Draft this week'
                : 'No roster yet'
          }
        />
        <MetricCard
          label="Time-off requests"
          value={timeOff.length}
          icon="availability"
          tone="pending"
          status="Pending"
        />
        <MetricCard
          label="Shift changes"
          value={changes.length}
          icon="cover"
          tone="review"
          status="Awaiting review"
        />
      </dl>
      <div className="dashboard-lower">
        <DashboardRosterPreview
          monday={monday}
          roster={data.roster}
          members={data.members}
          onOpen={() => onOpen('roster')}
        />
        <ActionRequired items={reviewItems} onOpen={onOpen} />
      </div>
    </>
  )
}

export function ManagerDashboard({
  organisation,
  accountEmail,
  onOpen,
  onExpired,
}: {
  organisation: Organisation
  accountEmail?: string
  onOpen: (action: Action, requestId?: string) => void
  onExpired: () => void
}) {
  const [data, setData] = useState<DashboardData | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [monday] = useState(currentMonday)
  const { id, name, suburb, state } = organisation
  const location = [suburb?.trim(), state?.trim()].filter(Boolean).join(', ')

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void loadDashboard(id, monday, signal)
      .then((result) => {
        if (!signal.aborted) setData(result)
      })
      .catch((cause: unknown) => {
        if (signal.aborted) return
        if (cause instanceof ApiError && cause.status === 401) onExpired()
        else setError(errorMessage(cause))
      })
    return () => controller.abort()
  }, [id, monday, attempt, onExpired])

  return (
    <div className="manager-dashboard">
      <header className="dashboard-header">
        <div className="dashboard-heading">
          <p>Manager dashboard</p>
          <h1>{name}</h1>
          {location && (
            <div className="dashboard-location">
              <Icon name="pin" />
              {location}
            </div>
          )}
        </div>
        <div className="dashboard-hero" aria-hidden="true" />
      </header>
      <div className="dashboard-body">
        <div
          className="dashboard-grid dashboard-quick-actions"
          role="group"
          aria-label="Quick actions"
        >
          {quickActions.map(([action, title, description, icon]) => (
            <button
              key={action}
              type="button"
              aria-label={title}
              aria-describedby={`dashboard-action-${action}`}
              className="dashboard-quick-action"
              onClick={() => onOpen(action)}
            >
              <DashboardIcon
                icon={icon}
                tone={action === 'roster' ? 'pending' : 'neutral'}
              />
              <span>
                <strong>{title}</strong>
                <small id={`dashboard-action-${action}`}>{description}</small>
              </span>
              <Icon name="next" />
            </button>
          ))}
        </div>
        {!data && !error && (
          <p className="dashboard-panel dashboard-empty" role="status">
            Loading overview…
          </p>
        )}
        {error && (
          <div className="dashboard-panel dashboard-empty">
            <p role="alert">Could not load the overview. {error}</p>
            <button
              type="button"
              className="dashboard-roster-link"
              onClick={() => {
                setError('')
                setAttempt((value) => value + 1)
              }}
            >
              Retry overview
            </button>
          </div>
        )}
        {data && (
          <ManagerSummary
            data={data}
            monday={monday}
            accountEmail={accountEmail}
            onOpen={onOpen}
          />
        )}
      </div>
    </div>
  )
}
