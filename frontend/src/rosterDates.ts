export const dateFormat = new Intl.DateTimeFormat('en-AU', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'short',
})
export const yearDateFormat = new Intl.DateTimeFormat('en-AU', {
  timeZone: 'UTC',
  day: 'numeric',
  month: 'short',
  year: 'numeric',
})
const adelaideCalendar = new Intl.DateTimeFormat('en-AU', {
  timeZone: 'Australia/Adelaide',
  year: 'numeric',
  month: '2-digit',
  day: '2-digit',
})
export const weekdays = [
  'Monday',
  'Tuesday',
  'Wednesday',
  'Thursday',
  'Friday',
  'Saturday',
  'Sunday',
]
// UTC is only a calendar arithmetic tool here. Shift hours stay Adelaide wall-clock values.
export function calendarDate(day: string) {
  return new Date(`${day}T00:00:00Z`)
}

export function addDays(day: string, count: number) {
  const date = calendarDate(day)
  date.setUTCDate(date.getUTCDate() + count)
  return date.toISOString().slice(0, 10)
}

export function adelaideDay(now = new Date()) {
  const parts = adelaideCalendar.formatToParts(now)
  const part = (type: string) => parts.find((item) => item.type === type)?.value
  return `${part('year')}-${part('month')}-${part('day')}`
}

export function currentMonday(now = new Date()) {
  return mondayOf(adelaideDay(now))
}

export function mondayOf(day: string) {
  return addDays(day, -((calendarDate(day).getUTCDay() + 6) % 7))
}
