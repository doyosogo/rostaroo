import { Icon } from './Icon'
import type { IconName } from './Icon'
import { ManagerDashboard } from './ManagerDashboard'
import { accountInitials } from './workspaceIdentity'
import { WorkspaceOverview } from './WorkspaceOverview'
import { useEffect, useRef, useState } from 'react'
import type { FormEvent, ReactNode } from 'react'
import { ApiError, teamApi } from './api'
import { MyAvailability } from './Availability'
import { TeamAvailability } from './TeamAvailability'
import { TeamManagement } from './TeamManagement'
import { WeeklyRoster } from './Roster'
import { MyTimeOff, TimeOffManagement } from './TimeOff'
import { ManageShiftChanges } from './ShiftChanges'
import { MyShifts } from './MyShifts'
import type { Organisation } from './api'
import { buttonClass, errorMessage, fieldClass } from './Forms'

const panelClass = 'rounded-3xl border border-[#d7e1d6] bg-[#eef3e9] p-6 sm:p-8'
const alertClass = 'text-sm text-[#852a24]'
type WorkspaceView =
  | 'overview'
  | 'team'
  | 'availability'
  | 'team-availability'
  | 'time-off'
  | 'time-off-requests'
  | 'shift-changes'
  | 'roster'
  | 'shifts'
  | 'personal-shift-changes'

const personalViews = [
  ['shifts', 'My shifts'],
  ['availability', 'My availability'],
  ['time-off', 'My time off'],
  ['personal-shift-changes', 'Shift cover & swaps'],
] as const
const managementViews = [
  ['team', 'Manage team'],
  ['team-availability', 'Team availability'],
  ['roster', 'Weekly roster'],
  ['time-off-requests', 'Time-off requests'],
  ['shift-changes', 'Shift change requests'],
] as const

const viewIcons: Record<WorkspaceView, IconName> = {
  overview: 'overview',
  team: 'team',
  availability: 'availability',
  'team-availability': 'availability',
  'time-off': 'leave',
  'time-off-requests': 'leave',
  'shift-changes': 'cover',
  roster: 'shifts',
  shifts: 'shifts',
  'personal-shift-changes': 'cover',
}

const employeeBar = [
  ['overview', 'Home'],
  ['shifts', 'Rota'],
  ['availability', 'Availability'],
  ['time-off', 'Time Off'],
  ['personal-shift-changes', 'Cover'],
] as const
const managerBar = [
  ['overview', 'Home'],
  ['roster', 'Schedule'],
  ['team', 'Team'],
  ['time-off-requests', 'Time Off'],
  ['shift-changes', 'Changes'],
] as const

export function OrganisationDashboard({
  organisation,
  accountEmail,
  accountControl,
  onExpired,
}: {
  organisation: Organisation
  accountEmail?: string
  accountControl?: ReactNode
  onExpired: () => void
}) {
  const [view, setView] = useState<WorkspaceView>('overview')
  const [requestId, setRequestId] = useState<string>()
  const [menuOpen, setMenuOpen] = useState(false)
  const [dirty, setDirty] = useState(false)
  const menu = useRef<HTMLButtonElement>(null)
  const content = useRef<HTMLElement>(null)
  const focusView = useRef(false)
  const canManage = organisation.role !== 'employee'
  const label =
    [...personalViews, ...managementViews].find(([key]) => key === view)?.[1] ??
    'Overview'
  const props = { organisationId: organisation.id, onExpired }

  useEffect(() => {
    if (!focusView.current) return
    content.current?.focus()
    focusView.current = false
  }, [view])

  function select(next: WorkspaceView, initialRequestId?: string) {
    const target = next === view ? 'overview' : next
    if (target === view) {
      setMenuOpen(false)
      menu.current?.focus()
      return
    }
    if (
      dirty &&
      !window.confirm(
        view === 'availability'
          ? 'Discard your unsaved availability changes?'
          : 'Discard your unsaved roster changes?',
      )
    )
      return
    setDirty(false)
    setMenuOpen(false)
    focusView.current = true
    setRequestId(initialRequestId)
    setView(target)
  }

  function navigationItem(key: WorkspaceView, text: string) {
    const current = view === key
    return (
      <button
        key={key}
        type="button"
        aria-current={current ? 'page' : undefined}
        aria-label={
          current && key === 'shifts'
            ? 'Hide my shifts'
            : current && key === 'roster'
              ? 'Hide weekly roster'
              : current && key === 'team'
                ? 'Hide team'
                : undefined
        }
        aria-controls="workspace-view"
        className="workspace-nav-item"
        onClick={() => select(key)}
      >
        <Icon name={viewIcons[key]} />
        {text}
      </button>
    )
  }

  return (
    <div className="workspace-shell">
      <aside
        className="workspace-rail"
        onKeyDown={(event) => {
          if (event.key === 'Escape' && menuOpen) {
            setMenuOpen(false)
            menu.current?.focus()
          }
        }}
      >
        <div className="workspace-brand">
          <img
            className="workspace-mark"
            src={`${import.meta.env.BASE_URL}brand/rostaroo-mark.png`}
            alt=""
          />
          <img
            className="workspace-wordmark"
            src={`${import.meta.env.BASE_URL}brand/rostaroo-wordmark.png`}
            alt="Rostaroo"
          />
        </div>
        <div className="workspace-organisation">
          <Icon name="store" />
          <span>{organisation.name}</span>
        </div>
        <button
          ref={menu}
          type="button"
          aria-expanded={menuOpen}
          aria-controls="workspace-navigation"
          className={canManage ? 'workspace-menu' : 'hidden'}
          onClick={() => setMenuOpen(!menuOpen)}
        >
          Menu · {label}
        </button>
        <nav
          id="workspace-navigation"
          aria-label="Organisation workspace"
          className={`workspace-desktop-nav ${menuOpen ? 'is-open' : ''}`}
        >
          {navigationItem('overview', 'Overview')}
          <div>
            <p className="px-3 text-sm font-semibold text-[#40564c]">
              Personal
            </p>
            {personalViews.map(([key, text]) => navigationItem(key, text))}
          </div>
          {canManage && (
            <div>
              <p className="px-3 text-sm font-semibold text-[#40564c]">
                Management
              </p>
              {managementViews.map(([key, text]) => navigationItem(key, text))}
            </div>
          )}
        </nav>
        {(accountEmail || accountControl) && (
          <div className="workspace-account">
            {accountEmail && (
              <>
                <span className="workspace-avatar" aria-hidden="true">
                  {accountInitials(accountEmail)}
                </span>
                <div className="workspace-account-identity">
                  <strong title={accountEmail}>{accountEmail}</strong>
                  <span>{organisation.role}</span>
                </div>
              </>
            )}
            {accountControl}
          </div>
        )}
      </aside>
      <nav
        className="workspace-bottom-nav"
        aria-label="Mobile workplace navigation"
      >
        {(canManage ? managerBar : employeeBar).map(([target, text]) => (
          <button
            key={target}
            type="button"
            aria-controls="workspace-view"
            aria-current={target === view ? 'page' : undefined}
            onClick={() => {
              if (target !== view) select(target)
            }}
          >
            <Icon name={viewIcons[target]} />
            <span>{text}</span>
          </button>
        ))}
      </nav>
      <section
        ref={content}
        tabIndex={-1}
        id="workspace-view"
        aria-label={`${label} workspace`}
        className={`workspace-content ${(view === 'overview' && canManage) || view === 'shifts' || view === 'personal-shift-changes' || view === 'roster' || view === 'team' || view === 'team-availability' || view === 'time-off-requests' || view === 'shift-changes' || view === 'availability' || view === 'time-off' ? 'workspace-content-edge' : ''}`}
      >
        {view === 'overview' && canManage && (
          <ManagerDashboard
            organisation={organisation}
            accountEmail={accountEmail}
            onOpen={select}
            onExpired={onExpired}
          />
        )}
        {view === 'overview' && !canManage && (
          <div className="workspace-card">
            <p className="mb-1 font-semibold capitalize text-[#40564c]">
              {organisation.role} dashboard
            </p>
            <h1 className="font-serif text-3xl tracking-tight sm:text-4xl">
              {organisation.name}
            </h1>
            <p className="mt-1 text-[#40564c]">
              {organisation.suburb}, {organisation.state}
            </p>
            {organisation.role === 'employee' && (
              <p className="mt-2">
                Your membership role is <strong>employee</strong>.
              </p>
            )}
            <WorkspaceOverview
              organisation={organisation}
              accountEmail={accountEmail}
              onOpen={select}
              onExpired={onExpired}
            />
          </div>
        )}
        {view === 'roster' && canManage && (
          <WeeklyRoster {...props} onDirtyChange={setDirty} />
        )}
        {view === 'team' && canManage && (
          <TeamManagement organisation={organisation} onExpired={onExpired} />
        )}
        {view === 'availability' && (
          <MyAvailability
            {...props}
            onDirtyChange={setDirty}
            onClose={() => {
              setDirty(false)
              focusView.current = true
              setView('overview')
            }}
          />
        )}
        {view === 'team-availability' && canManage && (
          <TeamAvailability {...props} />
        )}
        {view === 'time-off' && <MyTimeOff {...props} />}
        {view === 'time-off-requests' && canManage && (
          <TimeOffManagement {...props} initialRequestId={requestId} />
        )}
        {view === 'shift-changes' && canManage && (
          <ManageShiftChanges {...props} initialRequestId={requestId} />
        )}
        {(view === 'shifts' || view === 'personal-shift-changes') && (
          <MyShifts
            key={view}
            {...props}
            workplace={organisation.name}
            location={[organisation.suburb.trim(), organisation.state.trim()]
              .filter(Boolean)
              .join(', ')}
            onAvailability={() => select('availability')}
            requestsView={view === 'personal-shift-changes'}
          />
        )}
      </section>
    </div>
  )
}

export function JoinOrganisation({
  onJoined,
  onExpired,
}: {
  onJoined: (organisation: Organisation) => void
  onExpired: () => void
}) {
  const [error, setError] = useState('')
  const [pending, setPending] = useState(false)

  async function accept(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const code = String(new FormData(event.currentTarget).get('code')).trim()
    if (!/^[A-Za-z0-9_-]{43}$/u.test(code)) {
      setError('Enter the full invitation code.')
      return
    }
    setError('')
    setPending(true)
    try {
      onJoined(await teamApi.accept(code))
    } catch (cause) {
      if (cause instanceof ApiError && cause.status === 401) onExpired()
      else setError(errorMessage(cause))
    } finally {
      setPending(false)
    }
  }

  return (
    <section className={panelClass}>
      <h2 className="mb-4 font-serif text-3xl">Join a team</h2>
      <p id="join-help" className="mb-4 text-sm">
        Sign in with the email address your team invited and enter the code they
        shared with you.
      </p>
      <form
        noValidate
        onSubmit={accept}
        className="space-y-4"
        aria-busy={pending}
      >
        <label className="block space-y-1 font-semibold">
          <span>Invitation code</span>
          <input
            name="code"
            className={fieldClass}
            required
            disabled={pending}
            autoComplete="off"
            spellCheck={false}
            autoCapitalize="none"
            aria-describedby="join-help"
          />
        </label>
        {error && (
          <p role="alert" className={alertClass}>
            {error}
          </p>
        )}
        <button type="submit" disabled={pending} className={buttonClass}>
          {pending ? 'Joining…' : 'Accept invitation'}
        </button>
      </form>
    </section>
  )
}
