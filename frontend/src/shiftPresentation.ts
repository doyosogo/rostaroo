import type { PersonalShift } from './api'
import { addDays, adelaideDay } from './rosterDates'

const clock = new Intl.DateTimeFormat('en-GB', {
  timeZone: 'Australia/Adelaide',
  hour: '2-digit',
  minute: '2-digit',
  second: '2-digit',
  hourCycle: 'h23',
})

export function upcomingShift(shifts: PersonalShift[], now: Date) {
  const today = adelaideDay(now)
  const time = clock.format(now)
  return shifts
    .filter(
      (shift) =>
        shift.shift_date > today ||
        (shift.shift_date === today && `${shift.start}:00` >= time),
    )
    .sort(
      (a, b) =>
        a.shift_date.localeCompare(b.shift_date) ||
        a.start.localeCompare(b.start),
    )[0]
}

export function relativeDay(day: string, now: Date) {
  const today = adelaideDay(now)
  if (day === today) return 'Today'
  if (day === addDays(today, 1)) return 'Tomorrow'
  return null
}

function minuteOfDay(value: string) {
  const [hour, minute] = value.split(':').map(Number)
  return hour * 60 + minute
}

export function shiftMinutes(start: string, end: string) {
  return minuteOfDay(end) - minuteOfDay(start)
}

export function durationLabel(total: number) {
  const hours = Math.floor(total / 60)
  const remainder = total % 60
  return [
    hours || !remainder ? `${hours} h` : '',
    remainder ? `${remainder} min` : '',
  ]
    .filter(Boolean)
    .join(' ')
}
