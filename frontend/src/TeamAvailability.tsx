import { useEffect, useState } from 'react'
import { ApiError, availabilityApi } from './api'
import type { TeamAvailabilityMember } from './api'
import { errorMessage } from './Forms'
import { Icon } from './Icon'
import { weekdays } from './rosterDates'
import { TeamMemberIdentity, TeamMetric } from './TeamPresentation'
import { WorkspacePageHeader } from './WorkspacePageHeader'

function WeeklyAvailabilityGrid({
  members,
}: {
  members: TeamAvailabilityMember[]
}) {
  const [dayIndex, setDayIndex] = useState(0)
  return (
    <>
      <label className="roster-day-picker">
        <span className="font-semibold">Availability day</span>
        <select
          value={dayIndex}
          onChange={(event) => setDayIndex(Number(event.target.value))}
        >
          {weekdays.map((day, index) => (
            <option key={day} value={index}>
              {day}
            </option>
          ))}
        </select>
      </label>
      <div
        className="schedule-scroll"
        role="region"
        aria-label="Weekly availability grid"
        tabIndex={0}
      >
        <table
          className="schedule-table team-availability-table"
          aria-labelledby="availability-grid-title"
        >
          <thead>
            <tr>
              <th scope="col" className="schedule-person">
                Team member
              </th>
              {weekdays.map((day, index) => (
                <th
                  key={day}
                  scope="col"
                  data-roster-day={index === dayIndex ? 'selected' : 'other'}
                >
                  <span className="sr-only">{day}</span>
                  <span aria-hidden="true">{day.slice(0, 3)}</span>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {members.map((member) => (
              <tr key={member.id}>
                <th scope="row" className="schedule-person">
                  <TeamMemberIdentity email={member.email} role={member.role} />
                </th>
                {weekdays.map((day, index) => {
                  const submitted = member.availability.days
                  const hours = submitted?.find(
                    ({ weekday }) => weekday === index + 1,
                  )?.intervals
                  return (
                    <td
                      key={day}
                      data-roster-day={
                        index === dayIndex ? 'selected' : 'other'
                      }
                    >
                      {submitted === null ? (
                        <span className="schedule-status schedule-unknown">
                          Not submitted
                        </span>
                      ) : hours?.length ? (
                        <div className="schedule-status schedule-available">
                          <strong>Available</strong>
                          <ul>
                            {hours.map(({ start, end }) => (
                              <li key={`${start}-${end}`}>
                                {start}–{end}
                              </li>
                            ))}
                          </ul>
                        </div>
                      ) : hours ? (
                        <span className="schedule-status schedule-unavailable">
                          Unavailable
                        </span>
                      ) : (
                        <span className="schedule-status schedule-unknown">
                          Availability unknown
                        </span>
                      )}
                    </td>
                  )
                })}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </>
  )
}
export function TeamAvailability({
  organisationId,
  onExpired,
}: {
  organisationId: string
  onExpired: () => void
}) {
  const [members, setMembers] = useState<TeamAvailabilityMember[] | null>(null)
  const [error, setError] = useState('')
  const [attempt, setAttempt] = useState(0)

  useEffect(() => {
    const controller = new AbortController()
    availabilityApi
      .team(organisationId, controller.signal)
      .then((result) => {
        if (!controller.signal.aborted) setMembers(result)
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        if (cause instanceof ApiError && cause.status === 401) onExpired()
        else setError(errorMessage(cause))
      })
    return () => controller.abort()
  }, [organisationId, onExpired, attempt])

  function refresh() {
    setMembers(null)
    setError('')
    setAttempt((current) => current + 1)
  }

  const submitted =
    members?.filter(({ availability }) => availability.days !== null).length ??
    0

  return (
    <section className="team-page" aria-labelledby="team-availability-title">
      <WorkspacePageHeader
        eyebrow="Team availability"
        title="Team availability"
        headingId="team-availability-title"
        context="Recurring weekly hours in Adelaide local time."
        contextIcon="availability"
      />
      <div className="team-page-body">
        {error && (
          <div className="dashboard-panel space-y-2">
            <p role="alert" className="team-error">
              {error}
            </p>
            <button type="button" className="roster-control" onClick={refresh}>
              Try again
            </button>
          </div>
        )}
        {!members && !error && <p role="status">Loading team availability…</p>}
        {members && (
          <>
            <dl
              className="team-metrics team-availability-metrics"
              aria-label="Availability overview"
            >
              <TeamMetric label="Team members" icon="team" tone="neutral">
                <strong>{members.length}</strong>
              </TeamMetric>
              <TeamMetric
                label="Submitted availability"
                icon="check"
                tone="scheduled"
              >
                <strong>{submitted}</strong>
              </TeamMetric>
              <TeamMetric
                label="Missing submissions"
                icon="availability"
                tone="pending"
              >
                <strong>{members.length - submitted}</strong>
              </TeamMetric>
            </dl>
            <section
              className="team-availability-grid"
              aria-labelledby="availability-grid-title"
            >
              <div className="roster-grid-heading">
                <h2 id="availability-grid-title">Weekly availability</h2>
                <button
                  type="button"
                  className="roster-control"
                  onClick={refresh}
                >
                  <Icon name="history" /> Refresh availability
                </button>
              </div>
              {members.length ? (
                <WeeklyAvailabilityGrid members={members} />
              ) : (
                <p className="dashboard-panel team-empty">
                  No team members yet.
                </p>
              )}
            </section>
          </>
        )}
      </div>
    </section>
  )
}
