import type { RosterDetail, TeamMember } from './api'
import { Icon } from './Icon'
import {
  addDays,
  calendarDate,
  dateFormat,
  weekdays,
  yearDateFormat,
} from './rosterDates'
import { accountInitials, accountName } from './workspaceIdentity'

export function DashboardRosterPreview({
  monday,
  roster,
  members,
  onOpen,
}: {
  monday: string
  roster: RosterDetail | null
  members: TeamMember[]
  onOpen: () => void
}) {
  const sunday = addDays(monday, 6)
  const dates = weekdays.map((name, index) => ({
    name,
    day: addDays(monday, index),
  }))
  const startFormat =
    monday.slice(0, 4) === sunday.slice(0, 4) ? dateFormat : yearDateFormat
  const assignments = new Map<string, RosterDetail['shifts']>()
  const people = new Map(members.map(({ id, email }) => [id, email]))

  for (const shift of roster?.shifts ?? []) {
    const key = `${shift.assigned_user_id}:${shift.shift_date}`
    const dayShifts = assignments.get(key) ?? []
    dayShifts.push(shift)
    assignments.set(key, dayShifts)
    if (!people.has(shift.assigned_user_id)) {
      people.set(shift.assigned_user_id, shift.assigned_email)
    }
  }

  return (
    <section
      className="dashboard-panel"
      aria-labelledby="dashboard-roster-title"
    >
      <header className="dashboard-panel-header">
        <div>
          <h2 id="dashboard-roster-title">This week’s roster</h2>
          <p>
            {startFormat.format(calendarDate(monday))} –{' '}
            {yearDateFormat.format(calendarDate(sunday))} · Adelaide time
          </p>
        </div>
        <button
          type="button"
          className="dashboard-roster-link"
          onClick={onOpen}
        >
          View roster <Icon name="arrow" />
        </button>
      </header>
      {!roster ? (
        <p className="dashboard-empty">No published roster for this week.</p>
      ) : people.size === 0 ? (
        <p className="dashboard-empty">
          There are no team members or assignments to display.
        </p>
      ) : (
        <div
          className="dashboard-roster-scroll"
          tabIndex={0}
          role="region"
          aria-label="Roster preview table"
        >
          <table
            className="dashboard-roster-table"
            aria-labelledby="dashboard-roster-title"
          >
            <thead>
              <tr>
                <th scope="col">Team member</th>
                {dates.map(({ name, day }) => (
                  <th scope="col" key={day}>
                    <abbr title={name}>{name.slice(0, 3)}</abbr>
                    <time dateTime={day}>
                      {dateFormat.format(calendarDate(day))}
                    </time>
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {[...people].map(([id, email]) => (
                <tr key={id}>
                  <th scope="row">
                    <span className="dashboard-person" title={email}>
                      <span className="dashboard-initials" aria-hidden="true">
                        {accountInitials(email)}
                      </span>
                      {accountName(email)}
                      <span className="sr-only"> ({email})</span>
                    </span>
                  </th>
                  {dates.map(({ day }) => {
                    const shifts = assignments.get(`${id}:${day}`) ?? []
                    return (
                      <td key={day}>
                        {shifts.length ? (
                          shifts.map((shift) => (
                            <span key={shift.id} className="dashboard-shift">
                              {shift.start}–{shift.end}
                            </span>
                          ))
                        ) : (
                          <>
                            <span aria-hidden="true">—</span>
                            <span className="sr-only">No shift</span>
                          </>
                        )}
                      </td>
                    )
                  })}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </section>
  )
}
