import type { ReactNode } from 'react'

export function RequestStatus({
  children,
  tone,
}: {
  children: ReactNode
  tone: 'scheduled' | 'pending' | 'review' | 'negative' | 'neutral'
}) {
  return (
    <span className="dashboard-status request-status" data-tone={tone}>
      {children}
    </span>
  )
}

export const requestDate = new Intl.DateTimeFormat('en-AU', {
  dateStyle: 'medium',
  timeZone: 'Australia/Adelaide',
})
