import { Icon } from './Icon'
import type { IconName } from './Icon'

export function WorkspacePageHeader({
  eyebrow,
  title,
  context,
  headingId,
  contextIcon = 'pin',
}: {
  eyebrow: string
  title: string
  context?: string
  headingId?: string
  contextIcon?: IconName
}) {
  return (
    <header className="dashboard-header">
      <div className="dashboard-heading">
        <p>{eyebrow}</p>
        <h1 id={headingId}>{title}</h1>
        {context && (
          <div className="dashboard-location">
            <Icon name={contextIcon} />
            {context}
          </div>
        )}
      </div>
      <div className="dashboard-hero" aria-hidden="true" />
    </header>
  )
}
