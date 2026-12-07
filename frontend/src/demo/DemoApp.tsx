import { useCallback, useEffect, useRef, useState } from 'react'
import { LandingPage, PublicFooter, PublicHeader } from '../PublicPages'
import { OrganisationDashboard } from '../Team'
import {
  defaultEmployee,
  employees,
  identity,
  membership,
  type DemoProfile,
} from './fixtures'
import { readDemo, resetDemo, selectProfile, storageKey } from './store'
import './demo.css'

function SourceLink() {
  return (
    <a href="https://github.com/doyosogo/rostaroo">
      View full-stack source code on GitHub
    </a>
  )
}

export default function DemoApp() {
  const [profile, setProfile] = useState(() => readDemo().profile)
  const [version, setVersion] = useState(0)
  const main = useRef<HTMLElement>(null)
  const focusMain = useRef(false)

  const open = useCallback((next: DemoProfile | null) => {
    selectProfile(next)
    focusMain.current = true
    setProfile(next)
  }, [])
  const home = useCallback(() => open(null), [open])

  useEffect(() => {
    if (!focusMain.current) return
    const target = main.current?.querySelector<HTMLElement>('h1[tabindex="-1"]')
    ;(target ?? main.current)?.focus()
    focusMain.current = false
  }, [profile, version])

  useEffect(() => {
    function sync(event: StorageEvent) {
      if (event.key !== storageKey) return
      setProfile(readDemo().profile)
      setVersion((value) => value + 1)
    }
    window.addEventListener('storage', sync)
    return () => window.removeEventListener('storage', sync)
  }, [])

  function reset() {
    if (
      !window.confirm(
        'Reset the demo? This restores the original sample data and removes your simulated changes.',
      )
    )
      return
    resetDemo(profile)
    focusMain.current = true
    setVersion((value) => value + 1)
  }

  return (
    <div className={profile ? 'app-workspace' : 'public-shell'}>
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:self-start focus:p-2"
      >
        Skip to main content
      </a>
      {profile ? (
        <aside className="demo-bar" aria-label="Demo controls">
          <div>
            <strong>Interactive Demo · Synthetic Data</strong>
            <p>
              {profile === 'manager'
                ? 'Manager workspace'
                : 'Employee workspace'}{' '}
              · Actions stay in this browser. Use fictional details.
            </p>
            <SourceLink />
          </div>
          <div className="demo-actions">
            {profile === 'manager' ? (
              <button type="button" onClick={() => open(defaultEmployee)}>
                Switch to Employee
              </button>
            ) : (
              <>
                <button type="button" onClick={() => open('manager')}>
                  Switch to Manager
                </button>
                <select
                  aria-label="Demo employee"
                  value={profile}
                  onChange={(event) => {
                    const next = employees.find(
                      ({ id }) => id === event.target.value,
                    )
                    if (next) open(next.id)
                  }}
                >
                  <option value="alex">Alex Nguyen</option>
                  <option value="sam">Sam Patel</option>
                  <option value="tess">Tess Morgan</option>
                </select>
              </>
            )}
            <button type="button" onClick={reset}>
              Reset Demo
            </button>
            <button type="button" onClick={home}>
              Return to Landing Page
            </button>
          </div>
        </aside>
      ) : (
        <PublicHeader>
          <nav className="public-navigation" aria-label="Public navigation">
            <a href="#capabilities">Features</a>
            <a href="#how-it-works">How it works</a>
          </nav>
        </PublicHeader>
      )}
      <main
        ref={main}
        id="main-content"
        tabIndex={-1}
        className={
          profile ? 'flex flex-1 flex-col workspace-main' : 'public-main'
        }
      >
        {profile ? (
          <OrganisationDashboard
            key={`${profile}-${version}`}
            organisation={membership(profile)}
            accountEmail={identity(profile).email}
            onExpired={home}
          />
        ) : (
          <LandingPage
            onRegister={() => open('manager')}
            onLogin={() => open(defaultEmployee)}
            disclosure={
              <div className="demo-disclosure">
                <strong>Interactive demo · Synthetic data</strong>
                <p>
                  No account required. Actions are simulated locally and changes
                  stay in this browser.
                </p>
                <SourceLink />
              </div>
            }
          />
        )}
      </main>
      {!profile && <PublicFooter welcome />}
    </div>
  )
}
