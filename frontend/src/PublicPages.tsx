import type { ReactNode } from 'react'
import { demoMode, type Organisation } from './api'
import { Icon } from './Icon'
import type { IconName } from './Icon'

const features = [
  {
    icon: 'shifts',
    title: 'Build the weekly roster',
    description:
      'Draft shifts, review availability and publish the week when it’s ready.',
  },
  {
    icon: 'availability',
    title: 'Plan around availability',
    description:
      'Staff can share recurring hours. Managers can see who’s available as they roster.',
  },
  {
    icon: 'leave',
    title: 'Review time off',
    description:
      'Staff request full days off and managers review them against existing shifts.',
  },
  {
    icon: 'cover',
    title: 'Coordinate covers and swaps',
    description:
      'Colleagues can agree to a change before a manager reviews it.',
  },
  {
    icon: 'team',
    title: 'Bring the team together',
    description:
      'Create a workplace and invite staff using individual invitation codes.',
  },
  {
    icon: 'check',
    title: 'Share published shifts',
    description:
      'Staff can see their own published schedule and track changes to their assignments.',
  },
] satisfies { icon: IconName; title: string; description: string }[]

export function PublicBrand() {
  const brand = `${import.meta.env.BASE_URL}brand/`
  return (
    <span className="public-brand">
      <img alt="" src={`${brand}rostaroo-mark.png`} width="36" height="36" />
      <img
        alt="Rostaroo"
        src={`${brand}rostaroo-wordmark.png`}
        width="120"
        height="20"
      />
    </span>
  )
}

export function PublicHeader({
  onHome,
  children,
}: {
  onHome?: () => void
  children?: ReactNode
}) {
  return (
    <header className="public-header">
      <div className="public-boundary public-header-inner">
        {onHome ? (
          <button
            type="button"
            aria-label="Rostaroo home"
            onClick={onHome}
            className="public-home"
          >
            <PublicBrand />
          </button>
        ) : (
          <PublicBrand />
        )}
        {children}
      </div>
    </header>
  )
}

export function PublicFooter({ welcome }: { welcome: boolean }) {
  return (
    <footer className="public-footer">
      <div className="public-boundary public-header-inner">
        <PublicBrand />
        <p>A rostering portfolio project from Adelaide, South Australia.</p>
        {welcome && <a href="#how-it-works">How it works</a>}
      </div>
    </footer>
  )
}

export function LandingPage({
  onLogin,
  onRegister,
  disclosure,
}: {
  onLogin: () => void
  onRegister: () => void
  disclosure?: ReactNode
}) {
  return (
    <>
      <section className="public-boundary landing-hero">
        <div>
          <p className="public-eyebrow">
            Staff rostering for Australian hospitality
          </p>
          <h1 tabIndex={-1}>A smoother week for your team.</h1>
          <p>
            {demoMode
              ? 'Explore Rostaroo’s workforce management experience. Choose a workspace to get started.'
              : 'Build and publish weekly rosters, see when staff can work, and manage time off and shift changes in one place.'}
          </p>
          <div className="public-actions">
            <button
              type="button"
              className="public-button"
              onClick={onRegister}
            >
              {demoMode ? 'Explore Manager Demo' : 'Create an account'}{' '}
              <Icon name="arrow" />
            </button>
            <button
              type="button"
              className="public-button public-button-outline"
              onClick={onLogin}
            >
              {demoMode ? 'Explore Employee Demo' : 'Log in'}
            </button>
          </div>
          {disclosure}
        </div>
        <div className="public-cafe landing-cafe" aria-hidden="true" />
      </section>
      <section
        className="landing-features"
        id="capabilities"
        aria-labelledby="capability-title"
      >
        <div className="public-boundary">
          <h2 id="capability-title">From the first draft to the next shift</h2>
          <ul className="landing-feature-list">
            {features.map(({ icon, title, description }) => (
              <li key={title}>
                <span className="public-feature-icon">
                  <Icon name={icon} />
                </span>
                <div>
                  <h3>{title}</h3>
                  <p>{description}</p>
                </div>
              </li>
            ))}
          </ul>
        </div>
      </section>
      <section
        className="public-boundary landing-workflow"
        id="how-it-works"
        aria-labelledby="workflow-title"
      >
        <h2 id="workflow-title">How it works</h2>
        <ol>
          <li>
            <strong>Set up your workplace</strong>
            <p>
              {demoMode
                ? 'Open a sample workplace with a synthetic profile.'
                : 'Create an organisation or join your team with an invitation code.'}
            </p>
          </li>
          <li>
            <strong>Share availability</strong>
            <p>Staff submit the hours they can work each week.</p>
          </li>
          <li>
            <strong>Publish the roster</strong>
            <p>
              Managers assign shifts and staff see their published schedules.
            </p>
          </li>
          <li>
            <strong>Handle changes</strong>
            <p>
              Review time off, and decide on cover or swaps after colleague
              consent.
            </p>
          </li>
        </ol>
      </section>
      <section className="public-boundary landing-close">
        <div>
          <h2>Bring your next roster together.</h2>
          <p>
            {demoMode
              ? 'Explore the sample roster and team.'
              : 'Set up a workplace or join the team that invited you.'}
          </p>
        </div>
        <button type="button" className="public-button" onClick={onRegister}>
          {demoMode ? 'Open Manager Demo' : 'Get started with Rostaroo'}{' '}
          <Icon name="arrow" />
        </button>
      </section>
    </>
  )
}

export function Onboarding({
  email,
  organisations,
  onSelect,
  children,
}: {
  email: string
  organisations: Organisation[]
  onSelect: (organisation: Organisation) => void
  children: ReactNode
}) {
  const choosing = organisations.length > 0
  return (
    <section
      className="public-boundary onboarding"
      aria-labelledby="onboarding-title"
    >
      <header className="onboarding-intro">
        <p className="public-eyebrow">Your workspace</p>
        <h1 id="onboarding-title" tabIndex={-1}>
          {choosing ? 'Choose your organisation' : 'Set up your workspace'}
        </h1>
        <p>
          {choosing
            ? 'Open one of your existing workplaces.'
            : 'Create a workplace for your team or join one by invitation.'}
        </p>
        {email && (
          <p className="onboarding-identity">
            <Icon name="team" />{' '}
            <span>
              Signed in as <strong>{email}</strong>
            </span>
          </p>
        )}
      </header>
      {choosing ? (
        <ul className="onboarding-grid">
          {organisations.map((organisation) => (
            <li key={organisation.id} className="public-card membership-card">
              <span className="public-feature-icon">
                <Icon name="store" />
              </span>
              <h2>{organisation.name}</h2>
              <p>
                {organisation.suburb}, {organisation.state}
              </p>
              <p className="membership-role">{organisation.role}</p>
              <button
                type="button"
                className="public-button"
                onClick={() => onSelect(organisation)}
              >
                Open {organisation.name} <Icon name="arrow" />
              </button>
            </li>
          ))}
        </ul>
      ) : (
        <div className="onboarding-grid">{children}</div>
      )}
    </section>
  )
}
