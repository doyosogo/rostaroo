import { useEffect, useState } from 'react'
import {
  ApiError,
  availabilityApi,
  fetchMyShifts,
  rosterApi,
  teamApi,
} from './api'
import type { Organisation } from './api'
import { errorMessage, linkClass } from './Forms'
import { currentMonday } from './rosterDates'

type Summary = { heading: string; value: string }

export function WorkspaceOverview({
  organisation,
  onExpired,
}: {
  organisation: Organisation
  onExpired: () => void
}) {
  const [summary, setSummary] = useState<Summary[] | null>(null)
  const [error, setError] = useState('')
  const [attempt, retry] = useState(0)
  const { id, role } = organisation

  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    async function load() {
      try {
        const monday = currentMonday()
        const cards =
          role === 'employee'
            ? await Promise.all([
                fetchMyShifts(id, monday, signal).then(({ shifts }) => ({
                  heading: 'Published shifts this week',
                  value: shifts.length
                    ? String(shifts.length)
                    : 'No published shifts assigned',
                })),
                availabilityApi.own(id, signal).then(({ days }) => ({
                  heading: 'Recurring availability',
                  value: days === null ? 'Not submitted yet' : 'Submitted',
                })),
              ])
            : await Promise.all([
                teamApi.members(id, signal).then((members) => ({
                  heading: 'Team members',
                  value: members.length
                    ? String(members.length)
                    : 'No team members',
                })),
                rosterApi.week(id, monday, signal).then(([roster]) => ({
                  heading: 'Roster this week',
                  value: roster
                    ? roster.status === 'draft'
                      ? 'Draft'
                      : 'Published'
                    : 'No roster yet',
                })),
              ])
        if (!signal.aborted) setSummary(cards)
      } catch (cause) {
        if (signal.aborted) return
        if (cause instanceof ApiError && cause.status === 401) onExpired()
        else setError(errorMessage(cause))
      }
    }
    void load()
    return () => controller.abort()
  }, [id, role, attempt, onExpired])

  if (error)
    return (
      <div className="mt-5 space-y-2">
        <p role="alert">Could not load the overview. {error}</p>
        <button
          className={linkClass}
          onClick={() => {
            setError('')
            retry(attempt + 1)
          }}
        >
          Retry overview
        </button>
      </div>
    )
  if (!summary)
    return (
      <p role="status" className="mt-5">
        Loading overview…
      </p>
    )
  return (
    <dl className="mt-5 grid gap-3 sm:grid-cols-2">
      {summary.map(({ heading, value }) => (
        <div
          key={heading}
          className="rounded-xl border border-[#cbd8cc] bg-white px-4 py-3"
        >
          <dt className="text-sm text-[#40564c]">{heading}</dt>
          <dd className="mt-1 font-semibold">{value}</dd>
        </div>
      ))}
    </dl>
  )
}
