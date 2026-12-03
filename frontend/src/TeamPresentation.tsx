import type { ReactNode } from 'react'
import { Icon } from './Icon'
import type { IconName } from './Icon'
import { accountInitials, accountName } from './workspaceIdentity'
import type { TeamMember } from './api'

export function TeamMemberIdentity({
  email,
  role,
}: {
  email: string
  role?: TeamMember['role']
}) {
  return (
    <div className="team-identity">
      <span className="schedule-avatar" aria-hidden="true">
        {accountInitials(email) || '•'}
      </span>
      <div className="team-identity-copy">
        {role ? (
          <>
            <details>
              <summary
                className="cursor-pointer capitalize"
                aria-label={`${accountName(email)}: reveal ${email}`}
              >
                {accountName(email)}
              </summary>
              <span className="team-identity-detail">{email}</span>
            </details>
            <span className="team-availability-role capitalize">{role}</span>
          </>
        ) : (
          email
        )}
      </div>
    </div>
  )
}

export function TeamMetric({
  label,
  icon,
  tone,
  children,
}: {
  label: string
  icon: IconName
  tone: 'neutral' | 'scheduled' | 'pending'
  children: ReactNode
}) {
  return (
    <div className="dashboard-metric team-metric">
      <span className="dashboard-icon" data-tone={tone}>
        <Icon name={icon} />
      </span>
      <div>
        <dt>{label}</dt>
        <dd>{children}</dd>
      </div>
    </div>
  )
}
