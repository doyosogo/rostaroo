import type { ReactNode } from 'react'
import type { RosterDetail } from './api'
import { Icon } from './Icon'
import type { IconName } from './Icon'
import { durationLabel, shiftMinutes } from './shiftPresentation'

const publicationDate = new Intl.DateTimeFormat('en-AU', {
  dateStyle: 'medium',
  timeStyle: 'short',
  timeZone: 'Australia/Adelaide',
})

export function RosterStatus({
  roster,
  action,
}: {
  roster: RosterDetail
  action?: ReactNode
}) {
  const published = roster.status === 'published'
  return (
    <section
      className="roster-status-panel"
      data-published={published}
      aria-label="Roster status"
    >
      <span className="roster-status-icon">
        <Icon name={published ? 'check' : 'shifts'} />
      </span>
      <div className="roster-status-copy">
        <h2>{published ? 'Published roster' : 'Draft · Not published'}</h2>
        {published ? (
          <>
            <p>
              Published
              {roster.published_at && (
                <>
                  {' '}
                  on{' '}
                  <time dateTime={roster.published_at}>
                    {publicationDate.format(new Date(roster.published_at))}
                  </time>{' '}
                  Adelaide time
                </>
              )}
              {roster.publisher_email && ` by ${roster.publisher_email}`}.
            </p>
            <p className="roster-revision">
              <span>Published revision {roster.revision ?? 1}</span>
              {roster.last_amended_at && (
                <>
                  {' '}
                  · Schedule changed after publication. Last amended{' '}
                  <time dateTime={roster.last_amended_at}>
                    {publicationDate.format(new Date(roster.last_amended_at))}
                  </time>{' '}
                  Adelaide time
                </>
              )}
            </p>
          </>
        ) : (
          <p>Only owners and managers can see this draft.</p>
        )}
      </div>
      {action}
    </section>
  )
}

export function RosterMetrics({
  roster,
  memberCount,
}: {
  roster: RosterDetail | null
  memberCount: number
}) {
  const shifts = roster?.shifts ?? []
  const total = shifts.reduce(
    (minutes, shift) => minutes + shiftMinutes(shift.start, shift.end),
    0,
  )
  const metrics: {
    label: string
    value: number | string
    icon: IconName
    tone: string
  }[] = [
    {
      label: 'Team members',
      value: memberCount,
      icon: 'team',
      tone: 'scheduled',
    },
    {
      label: 'Total scheduled',
      value: durationLabel(total),
      icon: 'shifts',
      tone: 'pending',
    },
    { label: 'Shifts', value: shifts.length, icon: 'cup', tone: 'review' },
    {
      label: 'Conflicts',
      value: 'Unavailable',
      icon: 'availability',
      tone: 'pending',
    },
  ]

  return (
    <dl className="roster-metrics" aria-label="Weekly roster totals">
      {metrics.map(({ label, value, icon, tone }) => (
        <div className="dashboard-metric roster-metric" key={label}>
          <span className="dashboard-icon" data-tone={tone}>
            <Icon name={icon} />
          </span>
          <div>
            <dt>{label}</dt>
            <dd
              className={
                label === 'Conflicts' ? 'roster-metric-unavailable' : undefined
              }
            >
              {value}
            </dd>
          </div>
        </div>
      ))}
    </dl>
  )
}
