import { useEffect, useState } from 'react'
import { ApiError, availabilityApi, timeOffApi } from './api'
import type { TeamAvailabilityMember, TimeOffReview } from './api'

export type RosterContext = {
  availability: TeamAvailabilityMember[] | null
  leave: TimeOffReview[] | null
  loading: boolean
  failed: boolean
}

export function useRosterContext(
  organisationId: string,
  monday: string,
  onExpired: () => void,
) {
  const [result, setResult] = useState<{
    week: string
    context: RosterContext
  }>()
  useEffect(() => {
    const controller = new AbortController()
    const { signal } = controller
    void Promise.allSettled([
      availabilityApi.team(organisationId, signal),
      timeOffApi.review(organisationId, 'approved', signal),
    ]).then(([availability, leave]) => {
      if (signal.aborted) return
      const errors = [availability, leave].filter(
        (entry) => entry.status === 'rejected',
      )
      if (
        errors.some(
          ({ reason }) => reason instanceof ApiError && reason.status === 401,
        )
      ) {
        onExpired()
        return
      }
      setResult({
        week: monday,
        context: {
          availability:
            availability.status === 'fulfilled' ? availability.value : null,
          leave:
            leave.status === 'fulfilled'
              ? leave.value.filter((request) => request.status === 'approved')
              : null,
          loading: false,
          failed: errors.length > 0,
        },
      })
    })
    return () => controller.abort()
  }, [organisationId, monday, onExpired])

  return result?.week === monday
    ? result.context
    : {
        availability: null,
        leave: null,
        loading: true,
        failed: false,
      }
}
