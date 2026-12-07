import { demoMode } from './api'
import { useEffect, useState } from 'react'
import type { FormEvent } from 'react'
import { ApiError, teamApi } from './api'
import type {
  CreatedInvitation,
  Invitation,
  Organisation,
  TeamMember,
} from './api'
import {
  buttonClass,
  destructiveClass,
  errorMessage,
  fieldClass,
  linkClass,
} from './Forms'
import { Icon } from './Icon'
import { TeamMemberIdentity, TeamMetric } from './TeamPresentation'
import { WorkspacePageHeader } from './WorkspacePageHeader'

const expiryFormat = new Intl.DateTimeFormat('en-AU', {
  day: 'numeric',
  month: 'short',
  year: 'numeric',
  hour: 'numeric',
  minute: '2-digit',
  timeZoneName: 'short',
})

export function TeamManagement({
  organisation,
  onExpired,
}: {
  organisation: Organisation
  onExpired: () => void
}) {
  const [team, setTeam] = useState<{
    members: TeamMember[]
    invitations: Invitation[]
  } | null>(null)
  const [loadError, setLoadError] = useState('')
  const [attempt, setAttempt] = useState(0)
  const [actionError, setActionError] = useState<{
    message: string
    action: 'invite' | 'revoke'
  }>()
  const [feedback, setFeedback] = useState('')
  const [pending, setPending] = useState<'invite' | string | null>(null)
  const [created, setCreated] = useState<CreatedInvitation | null>(null)
  const [copyFeedback, setCopyFeedback] = useState('')
  const { id, role } = organisation

  useEffect(() => {
    const controller = new AbortController()
    Promise.all([
      teamApi.members(id, controller.signal),
      teamApi.invitations(id, controller.signal),
    ])
      .then(([members, invitations]) => {
        if (!controller.signal.aborted) setTeam({ members, invitations })
      })
      .catch((cause: unknown) => {
        if (controller.signal.aborted) return
        if (cause instanceof ApiError && cause.status === 401) onExpired()
        else setLoadError(errorMessage(cause))
      })
    return () => controller.abort()
  }, [id, attempt, onExpired])

  function handleError(cause: unknown, action: 'invite' | 'revoke') {
    if (cause instanceof ApiError && cause.status === 401) onExpired()
    else setActionError({ message: errorMessage(cause), action })
  }

  async function invite(event: FormEvent<HTMLFormElement>) {
    event.preventDefault()
    const form = event.currentTarget
    const data = new FormData(form)
    const email = String(data.get('email')).trim()
    const invitedRole = data.get('role')
    setFeedback('')
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/u.test(email) || email.length > 254) {
      setActionError({
        message: 'Enter a valid email address.',
        action: 'invite',
      })
      return
    }
    if (
      invitedRole !== 'employee' &&
      (invitedRole !== 'manager' || role !== 'owner')
    ) {
      setActionError({ message: 'Choose an available role.', action: 'invite' })
      return
    }
    setActionError(undefined)
    setPending('invite')
    try {
      const { code, ...invitation } = await teamApi.invite(id, {
        email,
        role: invitedRole,
      })
      setCreated({ ...invitation, code })
      setCopyFeedback('')
      setTeam(
        (current) =>
          current && {
            ...current,
            invitations: [invitation, ...current.invitations],
          },
      )
      form.reset()
    } catch (cause) {
      handleError(cause, 'invite')
    } finally {
      setPending(null)
    }
  }

  async function revoke(invitation: Invitation) {
    setActionError(undefined)
    setFeedback('')
    setPending(invitation.id)
    try {
      await teamApi.revoke(id, invitation.id)
      setTeam(
        (current) =>
          current && {
            ...current,
            invitations: current.invitations.filter(
              (item) => item.id !== invitation.id,
            ),
          },
      )
      setCreated((current) => (current?.id === invitation.id ? null : current))
      setFeedback('Invitation revoked.')
    } catch (cause) {
      handleError(cause, 'revoke')
    } finally {
      setPending(null)
    }
  }

  async function copy(code: string) {
    try {
      await navigator.clipboard.writeText(code)
      setCopyFeedback('Invitation code copied.')
    } catch {
      setCopyFeedback(
        'Clipboard access failed. Select and copy the code manually.',
      )
    }
  }

  const counts = { owner: 0, manager: 0, employee: 0 }
  for (const member of team?.members ?? []) counts[member.role] += 1

  return (
    <section className="team-page" aria-labelledby="team-title">
      <WorkspacePageHeader
        eyebrow="Team management"
        title="Team"
        headingId="team-title"
        context="Manage team membership and invitations."
        contextIcon="team"
      />
      <div className="team-page-body">
        {loadError && (
          <div className="dashboard-panel space-y-2">
            <p role="alert" className="team-error">
              {loadError}
            </p>
            <button
              type="button"
              className="roster-control"
              onClick={() => {
                setLoadError('')
                setAttempt((current) => current + 1)
              }}
            >
              Try again
            </button>
          </div>
        )}
        {!team && !loadError && <p role="status">Loading team…</p>}
        {team && (
          <>
            <dl className="team-metrics" aria-label="Team overview">
              <TeamMetric label="Team members" icon="team" tone="scheduled">
                <strong>{team.members.length}</strong>
              </TeamMetric>
              <TeamMetric label="Role breakdown" icon="overview" tone="neutral">
                <ul className="team-role-breakdown">
                  <li>
                    <strong>{counts.owner}</strong>{' '}
                    {counts.owner === 1 ? 'owner' : 'owners'}
                  </li>
                  <li>
                    <strong>{counts.manager}</strong>{' '}
                    {counts.manager === 1 ? 'manager' : 'managers'}
                  </li>
                  <li>
                    <strong>{counts.employee}</strong>{' '}
                    {counts.employee === 1 ? 'employee' : 'employees'}
                  </li>
                </ul>
              </TeamMetric>
              <TeamMetric
                label="Pending invitations"
                icon="availability"
                tone="pending"
              >
                <strong>{team.invitations.length}</strong>
              </TeamMetric>
            </dl>
            <div className="team-management-layout">
              <section
                className="dashboard-panel team-directory"
                aria-labelledby="team-directory-title"
              >
                <div className="team-directory-heading">
                  <h2 id="team-directory-title">Team directory</h2>
                  <a
                    className="roster-control team-invite-jump"
                    href="#team-invite-title"
                  >
                    <Icon name="plus" /> Invite
                  </a>
                </div>
                {team.members.length ? (
                  <table
                    className="team-directory-table"
                    aria-labelledby="team-directory-title"
                  >
                    <thead>
                      <tr>
                        <th scope="col">Team member</th>
                        <th scope="col">Role</th>
                        <th scope="col">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {team.members.map((member) => (
                        <tr key={member.id}>
                          <th scope="row">
                            <TeamMemberIdentity email={member.email} />
                          </th>
                          <td className="capitalize">{member.role}</td>
                          <td>
                            <span className="schedule-status schedule-available">
                              Member
                            </span>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                ) : (
                  <p className="team-empty">No team members yet.</p>
                )}
              </section>
              <div className="team-invitation-layout">
                <section
                  className="dashboard-panel"
                  aria-labelledby="team-invite-title"
                >
                  <h2 id="team-invite-title" tabIndex={-1}>
                    Invite a team member
                  </h2>
                  {demoMode ? (
                    <p className="team-empty">
                      New invitations are unavailable in the interactive demo.
                      You can review or revoke the synthetic invitation.
                    </p>
                  ) : (
                    <form
                      noValidate
                      onSubmit={invite}
                      className="team-invite-form"
                      aria-busy={pending === 'invite'}
                    >
                      <fieldset
                        disabled={pending !== null}
                        className="team-invite-fields"
                      >
                        <label>
                          <span>Invitee email</span>
                          <input
                            className={fieldClass}
                            type="email"
                            name="email"
                            required
                          />
                        </label>
                        <label>
                          <span>Role</span>
                          <select
                            className={fieldClass}
                            name="role"
                            defaultValue="employee"
                          >
                            <option value="employee">Employee</option>
                            {role === 'owner' && (
                              <option value="manager">Manager</option>
                            )}
                          </select>
                        </label>
                      </fieldset>
                      <button
                        disabled={pending !== null}
                        type="submit"
                        className={buttonClass}
                      >
                        {pending === 'invite'
                          ? 'Creating invitation…'
                          : 'Create invitation'}
                      </button>
                    </form>
                  )}
                  {actionError?.action === 'invite' && (
                    <p role="alert" className="team-error">
                      {actionError.message}
                    </p>
                  )}
                  {created && (
                    <div className="team-invite-code">
                      <p role="status">
                        <strong>Invitation created</strong>
                      </p>
                      <p>
                        Share this one-time code privately with{' '}
                        {created.invited_email}. Copy it before leaving this
                        view.
                      </p>
                      <code
                        className="block break-all select-all"
                        aria-label="New invitation code"
                      >
                        {created.code}
                      </code>
                      <button
                        type="button"
                        className={linkClass}
                        onClick={() => void copy(created.code)}
                      >
                        Copy invitation code
                      </button>
                      {copyFeedback && <p role="status">{copyFeedback}</p>}
                    </div>
                  )}
                </section>
                <section
                  className="dashboard-panel"
                  aria-labelledby="team-pending-title"
                >
                  <h2 id="team-pending-title">Pending invitations</h2>
                  {actionError?.action === 'revoke' && (
                    <p role="alert" className="team-error">
                      {actionError.message}
                    </p>
                  )}
                  {feedback && (
                    <p role="status" className="team-empty">
                      {feedback}
                    </p>
                  )}
                  {team.invitations.length ? (
                    <ul className="team-pending-list">
                      {team.invitations.map((invitation) => (
                        <li key={invitation.id}>
                          <div>
                            <p>
                              <strong>{invitation.invited_email}</strong>
                            </p>
                            <p className="team-invite-meta">
                              <span className="capitalize">
                                {invitation.invited_role}
                              </span>
                              {' · Expires '}
                              <time dateTime={invitation.expires_at}>
                                {expiryFormat.format(
                                  new Date(invitation.expires_at),
                                )}
                              </time>
                            </p>
                            <span
                              className="dashboard-status team-pending-chip"
                              data-tone="pending"
                            >
                              Pending
                            </span>
                          </div>
                          <button
                            type="button"
                            disabled={pending !== null}
                            className={`team-revoke ${destructiveClass} disabled:opacity-60`}
                            aria-label={`Revoke invitation for ${invitation.invited_email}`}
                            onClick={() => void revoke(invitation)}
                          >
                            {pending === invitation.id ? 'Revoking…' : 'Revoke'}
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="team-empty">No pending invitations.</p>
                  )}
                </section>
              </div>
            </div>
          </>
        )}
      </div>
    </section>
  )
}
