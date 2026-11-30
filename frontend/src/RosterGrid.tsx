import { Icon } from './Icon'
import { useState } from 'react'
import type { RosterShift, TeamMember } from './api'
import type { RosterContext } from './RosterContext'
import { calendarDate, dateFormat, weekdays } from './rosterDates'

export type RosterEditor = {
  date: string
  memberId?: string
  shift?: RosterShift
}

const statuses = [
  ['shift', 'Scheduled shift'],
  ['available', 'Available'],
  ['unavailable', 'Unavailable'],
  ['leave', 'Approved time off'],
  ['unknown', 'Not submitted'],
] as const

export function RosterGrid({
  days,
  members,
  shifts,
  context,
  draft,
  disabled,
  onEdit,
  onDelete,
}: {
  days: string[]
  members: TeamMember[]
  shifts: RosterShift[]
  context: RosterContext
  draft: boolean
  disabled: boolean
  onEdit: (editor: RosterEditor, trigger: HTMLButtonElement) => void
  onDelete: (shift: RosterShift) => void
}) {
  const [dayIndex, setDayIndex] = useState(0)
  const assignments = new Map<string, RosterShift[]>()
  for (const shift of shifts) {
    const key = `${shift.assigned_user_id}:${shift.shift_date}`
    const items = assignments.get(key) ?? []
    items.push(shift)
    assignments.set(key, items)
  }
  const availability = new Map(
    context.availability?.map((member) => [
      member.id,
      member.availability.days,
    ]),
  )
  const leave = new Map<string, NonNullable<RosterContext['leave']>>()
  for (const request of context.leave ?? []) {
    if (request.status !== 'approved') continue
    const items = leave.get(request.requester_email) ?? []
    items.push(request)
    leave.set(request.requester_email, items)
  }

  return (
    <section className="space-y-3" aria-labelledby="assignment-grid-title">
      <h3 id="assignment-grid-title" className="font-serif text-2xl">
        Assignments
      </h3>
      <ul aria-label="Roster legend" className="flex flex-wrap gap-2">
        {statuses.map(([status, label]) => (
          <li key={status} className={`schedule-status schedule-${status}`}>
            {label}
          </li>
        ))}
      </ul>
      {context.loading && (
        <p role="status" className="text-sm">
          Loading availability and approved time off…
        </p>
      )}
      {context.failed && (
        <p role="status" className="text-sm">
          Some scheduling context could not be loaded. Reopen the roster to
          retry. Assignment checks still apply when saving.
        </p>
      )}
      <label className="roster-day-picker">
        <span className="font-semibold">Roster day</span>
        <select
          value={dayIndex}
          onChange={(event) => setDayIndex(Number(event.target.value))}
        >
          {days.map((day, i) => (
            <option key={day} value={i}>
              {weekdays[i]} · {dateFormat.format(calendarDate(day))}
            </option>
          ))}
        </select>
      </label>
      <div
        className="schedule-scroll"
        tabIndex={0}
        role="region"
        aria-label="Roster schedule"
      >
        <table className="schedule-table">
          <caption className="sr-only">
            Employee assignments by date, Adelaide local time
          </caption>
          <thead>
            <tr>
              <th scope="col" className="schedule-person">
                Team member
              </th>
              {days.map((day, i) => (
                <th
                  scope="col"
                  key={day}
                  data-roster-day={i === dayIndex ? 'selected' : 'other'}
                >
                  {weekdays[i]}{' '}
                  <time className="block font-normal" dateTime={day}>
                    {dateFormat.format(calendarDate(day))}
                  </time>
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {members.map((member) => {
              const local = member.email.split('@')[0]
              const label = local.replace(/[._-]+/g, ' ')
              const initials = label
                .split(' ')
                .filter(Boolean)
                .slice(0, 2)
                .map((part) => part[0])
                .join('')
                .toUpperCase()
              const submitted = availability.get(member.id)
              return (
                <tr key={member.id}>
                  <th scope="row" className="schedule-person">
                    <div className="flex items-start gap-2">
                      <span aria-hidden="true" className="schedule-avatar">
                        {initials || '•'}
                      </span>
                      <div className="min-w-0">
                        <details>
                          <summary
                            className="cursor-pointer"
                            aria-label={`${label}: reveal ${member.email}`}
                          >
                            {label}
                          </summary>
                          <span className="block text-xs font-normal">
                            {member.email}
                          </span>
                        </details>
                        <span className="block text-xs font-normal capitalize">
                          {member.role}
                        </span>
                      </div>
                    </div>
                  </th>
                  {days.map((day, i) => {
                    const intervals = submitted?.find(
                      ({ weekday }) => weekday === i + 1,
                    )?.intervals
                    const approved = leave
                      .get(member.email)
                      ?.some(
                        ({ start_date, end_date }) =>
                          start_date <= day && day <= end_date,
                      )
                    const cellShifts = (
                      assignments.get(`${member.id}:${day}`) ?? []
                    ).sort((a, b) => a.start.localeCompare(b.start))
                    const target = `${member.email} on ${weekdays[i]} ${dateFormat.format(calendarDate(day))}`
                    return (
                      <td
                        key={day}
                        data-roster-day={i === dayIndex ? 'selected' : 'other'}
                      >
                        {approved && (
                          <span className="schedule-status schedule-leave">
                            Approved time off
                          </span>
                        )}
                        {intervals ? (
                          intervals.length ? (
                            <div className="schedule-status schedule-available">
                              Available{' '}
                              <span className="block">
                                {intervals
                                  .map(({ start, end }) => `${start}–${end}`)
                                  .join(', ')}
                              </span>
                            </div>
                          ) : (
                            <span className="schedule-status schedule-unavailable">
                              Unavailable
                            </span>
                          )
                        ) : (
                          <span className="schedule-status schedule-unknown">
                            {submitted === null
                              ? 'Not submitted'
                              : context.loading
                                ? 'Checking availability…'
                                : 'Availability unknown'}
                          </span>
                        )}
                        {cellShifts.map((shift) => (
                          <div
                            key={shift.id}
                            className={`schedule-assignment ${shift.availability === 'outside_hours' || shift.availability === 'unavailable' ? 'assignment-warning' : shift.availability === 'within_hours' ? 'assignment-available' : ''}`}
                            role="group"
                            aria-label={`Shift for ${target}, ${shift.start} to ${shift.end}`}
                          >
                            <p className="font-bold tabular-nums">
                              {shift.start}–{shift.end}
                            </p>
                            {shift.note && (
                              <p className="text-xs">{shift.note}</p>
                            )}
                            {shift.availability &&
                              shift.availability !== 'within_hours' && (
                                <p className="font-semibold text-[#874719]">
                                  Warning:{' '}
                                  {shift.availability === 'outside_hours'
                                    ? 'Some or all of this shift falls outside available hours'
                                    : shift.availability === 'unavailable'
                                      ? 'Unavailable on this day'
                                      : 'Availability not submitted'}
                                </p>
                              )}
                            {draft && (
                              <div className="flex flex-wrap gap-x-2">
                                <button
                                  type="button"
                                  className="schedule-action"
                                  disabled={disabled}
                                  aria-label={`Edit shift for ${target} at ${shift.start}`}
                                  onClick={(event) =>
                                    onEdit(
                                      { date: day, shift },
                                      event.currentTarget,
                                    )
                                  }
                                >
                                  Edit
                                </button>
                                <button
                                  type="button"
                                  className="schedule-action text-[#852a24]"
                                  disabled={disabled}
                                  aria-label={`Delete shift for ${target} at ${shift.start}`}
                                  onClick={() => onDelete(shift)}
                                >
                                  Delete
                                </button>
                              </div>
                            )}
                          </div>
                        ))}
                        {!cellShifts.length && (
                          <span className="block text-xs text-[#40564c]">
                            No shift
                          </span>
                        )}
                        {draft && (
                          <button
                            type="button"
                            className="schedule-add"
                            disabled={disabled || approved}
                            aria-label={`Add shift for ${target}`}
                            onClick={(event) =>
                              onEdit(
                                { date: day, memberId: member.id },
                                event.currentTarget,
                              )
                            }
                          >
                            <Icon name="plus" />
                          </button>
                        )}
                      </td>
                    )
                  })}
                </tr>
              )
            })}
          </tbody>
        </table>
        {!members.length && <p className="p-3">No team members to display.</p>}
      </div>
    </section>
  )
}
