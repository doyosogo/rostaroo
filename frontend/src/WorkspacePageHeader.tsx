import { Icon } from './Icon'

export function WorkspacePageHeader({
  eyebrow,
  title,
  context,
  headingId,
}: {
  eyebrow: string
  title: string
  context?: string
  headingId?: string
}) {
  return (
    <header className="dashboard-header">
      <div className="dashboard-heading">
        <p>{eyebrow}</p>
        <h1 id={headingId}>{title}</h1>
        {context && (
          <div className="dashboard-location">
            <Icon name="pin" />
            {context}
          </div>
        )}
      </div>
      <div className="dashboard-hero" aria-hidden="true" />
    </header>
  )
}
