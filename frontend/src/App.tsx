import {
  LandingPage,
  Onboarding,
  PublicFooter,
  PublicHeader,
} from './PublicPages'
import { useCallback, useEffect, useRef, useState } from 'react'
import { api, ApiError, demoMode } from './api'
import DemoApp from './demo/DemoApp'
import { JoinOrganisation, OrganisationDashboard } from './Team'
import type { Organisation } from './api'
import { AuthForm, errorMessage, linkClass, OrganisationForm } from './Forms'

type Session =
  | { status: 'loading' | 'guest' }
  | { status: 'error'; message: string }
  | {
      status: 'authenticated'
      email: string
      organisation: Organisation | null
      organisations: Organisation[]
    }

function FullStackApp() {
  const [session, setSession] = useState<Session>({ status: 'loading' })
  const [page, setPage] = useState<'welcome' | 'register' | 'login'>('welcome')
  const [attempt, setAttempt] = useState(0)
  const [signingOut, setSigningOut] = useState(false)
  const [logoutError, setLogoutError] = useState('')
  const [expired, setExpired] = useState(false)
  const mainContent = useRef<HTMLElement>(null)
  const focusMain = useRef(false)
  const expiredNotice = useRef<HTMLParagraphElement>(null)

  useEffect(() => {
    if (expired && session.status === 'guest' && page === 'login')
      expiredNotice.current?.focus()
  }, [expired, session.status, page])

  useEffect(() => {
    if (session.status === 'loading' || !focusMain.current) return
    if (!expired) {
      const heading =
        mainContent.current?.querySelector<HTMLElement>('h1[tabindex="-1"]')
      if (heading) heading.focus()
      else mainContent.current?.focus()
    }
    focusMain.current = false
  }, [session, page, expired])

  useEffect(() => {
    const controller = new AbortController()

    async function restoreSession() {
      try {
        const { email } = await api.me(controller.signal)
        const organisations = await api.organisations(controller.signal)
        if (!controller.signal.aborted) {
          setSession({
            status: 'authenticated',
            email,
            organisations,
            organisation: organisations.length === 1 ? organisations[0] : null,
          })
        }
      } catch (cause) {
        if (controller.signal.aborted) return
        if (cause instanceof ApiError && cause.status === 401) {
          setSession({ status: 'guest' })
        } else {
          setSession({ status: 'error', message: errorMessage(cause) })
        }
      }
    }

    void restoreSession()
    return () => controller.abort()
  }, [attempt])

  function refreshSession() {
    focusMain.current = true
    setExpired(false)
    setSession({ status: 'loading' })
    setAttempt((current) => current + 1)
  }

  const returnToLogin = useCallback(() => {
    focusMain.current = true
    setPage('login')
    setSession({ status: 'guest' })
  }, [])

  const expireSession = useCallback(() => {
    setExpired(true)
    returnToLogin()
  }, [returnToLogin])

  function navigateGuest(next: typeof page) {
    setExpired(false)
    if (next === page) {
      mainContent.current?.querySelector('h1')?.focus()
      return
    }
    focusMain.current = true
    setPage(next)
  }

  function showOrganisation(organisation: Organisation) {
    focusMain.current = true
    setSession((current) =>
      current.status === 'authenticated'
        ? { ...current, organisation }
        : current,
    )
  }

  async function logout() {
    setSigningOut(true)
    setLogoutError('')
    try {
      await api.logout()
      returnToLogin()
    } catch (cause) {
      setLogoutError(errorMessage(cause))
    } finally {
      setSigningOut(false)
    }
  }

  const workspace =
    session.status === 'authenticated' && session.organisation !== null
  const logoutControl = (
    <button
      className={linkClass}
      disabled={signingOut}
      onClick={() => void logout()}
    >
      {signingOut ? 'Logging out…' : 'Log out'}
    </button>
  )

  return (
    <div className={workspace ? 'app-workspace' : 'public-shell'}>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:self-start focus:p-2"
      >
        Skip to main content
      </a>
      {!workspace && (
        <PublicHeader
          onHome={
            session.status === 'guest'
              ? () => navigateGuest('welcome')
              : undefined
          }
        >
          {session.status === 'guest' && page === 'welcome' && (
            <nav className="public-navigation" aria-label="Public navigation">
              <a href="#capabilities">Features</a>
              <a href="#how-it-works">How it works</a>
              <button
                type="button"
                className="public-button public-button-outline"
                aria-label="Log in to your account"
                onClick={() => navigateGuest('login')}
              >
                Log in
              </button>
              <button
                type="button"
                className="public-button"
                onClick={() => navigateGuest('register')}
              >
                Get started
              </button>
            </nav>
          )}
          {session.status === 'guest' && page !== 'welcome' && (
            <button
              type="button"
              className="public-button public-button-outline"
              onClick={() => navigateGuest('welcome')}
            >
              Back to home
            </button>
          )}
          {session.status === 'authenticated' && logoutControl}
        </PublicHeader>
      )}

      <main
        ref={mainContent}
        id="main-content"
        tabIndex={-1}
        className={
          workspace ? 'flex flex-1 flex-col workspace-main' : 'public-main'
        }
      >
        {logoutError && session.status === 'authenticated' && (
          <p role="alert" className="mb-4 text-[#852a24]">
            {logoutError}
          </p>
        )}
        {session.status === 'loading' && (
          <p className="public-boundary public-session" role="status">
            Checking your session…
          </p>
        )}
        {session.status === 'error' && (
          <section className="public-boundary public-session">
            <h1>Unable to check your session</h1>
            <p role="alert" className="public-error">
              {session.message}
            </p>
            <button
              type="button"
              className="public-button"
              onClick={refreshSession}
            >
              Try again
            </button>
          </section>
        )}
        {session.status === 'guest' && page === 'welcome' && (
          <LandingPage
            onRegister={() => navigateGuest('register')}
            onLogin={() => navigateGuest('login')}
          />
        )}
        {session.status === 'guest' && page === 'login' && expired && (
          <p
            ref={expiredNotice}
            tabIndex={-1}
            role="status"
            className="public-boundary public-expired"
          >
            Your session ended. Log in to continue.
          </p>
        )}
        {session.status === 'guest' && page !== 'welcome' && (
          <AuthForm
            key={page}
            mode={page}
            onLogin={refreshSession}
            onSwitch={() =>
              navigateGuest(page === 'login' ? 'register' : 'login')
            }
          />
        )}
        {session.status === 'authenticated' &&
          (session.organisation ? (
            <OrganisationDashboard
              key={session.organisation.id}
              organisation={session.organisation}
              accountEmail={session.email}
              accountControl={logoutControl}
              onExpired={expireSession}
            />
          ) : (
            <Onboarding
              email={session.email}
              organisations={session.organisations}
              onSelect={showOrganisation}
            >
              <OrganisationForm
                onCreated={showOrganisation}
                onExpired={expireSession}
              />
              <JoinOrganisation
                onJoined={showOrganisation}
                onExpired={expireSession}
              />
            </Onboarding>
          ))}
      </main>

      {!workspace && (
        <PublicFooter
          welcome={session.status === 'guest' && page === 'welcome'}
        />
      )}
    </div>
  )
}

export default demoMode ? DemoApp : FullStackApp
