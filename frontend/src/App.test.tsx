import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import App from './App'

// Workflow tests isolate the landing-page requests from the workflow under test.
vi.mock('./WorkspaceOverview', () => ({ WorkspaceOverview: () => null }))
vi.mock('./ManagerDashboard', () => ({
  ManagerDashboard: ({ organisation }: { organisation: { name: string } }) => (
    <h1>{organisation.name}</h1>
  ),
}))

const organisation = {
  id: 'synthetic-organisation',
  name: 'Example Cafe',
  suburb: 'Adelaide',
  state: 'SA',
  role: 'owner',
}

function json(status: number, body: unknown) {
  return new Response(JSON.stringify(body), { status })
}

function mockGuest() {
  return vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(json(401, { detail: 'Please log in.' }))
}

async function openLogin() {
  fireEvent.click(await screen.findByRole('button', { name: 'Log in' }))
}

function enter(label: string, value: string) {
  fireEvent.change(screen.getByLabelText(label), { target: { value } })
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('introduces Rostaroo and withholds the dashboard and onboarding from guests', async () => {
  vi.stubGlobal('fetch', mockGuest())
  render(<App />)

  expect(
    within(screen.getByRole('banner')).getByRole('img', { name: 'Rostaroo' }),
  ).toBeTruthy()
  const main = within(screen.getByRole('main'))
  expect(
    await main.findByRole('heading', {
      level: 1,
      name: 'A smoother week for your team.',
    }),
  ).toBeTruthy()
  expect(
    main.getByText('Staff rostering for Australian hospitality'),
  ).toBeTruthy()
  expect(main.queryByText('Owner dashboard')).toBeNull()
  expect(main.queryByText('Set up your organisation')).toBeNull()
})

it('validates registration email and password before sending a request', async () => {
  const fetch = mockGuest()
  vi.stubGlobal('fetch', fetch)
  render(<App />)
  fireEvent.click(
    await screen.findByRole('button', { name: 'Create an account' }),
  )
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }))
  expect(screen.getByRole('alert').textContent).toBe(
    'Enter a valid email address.',
  )
  enter('Email address', 'owner@example.com')
  enter('Password', 'short')
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }))
  expect(screen.getByRole('alert').textContent).toBe(
    'Use a password of 15 to 128 characters.',
  )
  expect(fetch).toHaveBeenCalledTimes(1)
})

it('validates login and shows a server-side credential error', async () => {
  const fetch = mockGuest().mockResolvedValueOnce(
    json(401, { detail: 'Email or password is incorrect.' }),
  )
  vi.stubGlobal('fetch', fetch)
  render(<App />)
  await openLogin()
  enter('Email address', 'owner@example.com')
  fireEvent.click(screen.getByRole('button', { name: 'Log in' }))
  expect(screen.getByRole('alert').textContent).toBe('Enter your password.')
  expect(fetch).toHaveBeenCalledTimes(1)
  enter('Password', 'synthetic passphrase')
  fireEvent.click(screen.getByRole('button', { name: 'Log in' }))
  expect(
    (await screen.findByText('Email or password is incorrect.')).getAttribute(
      'role',
    ),
  ).toBe('alert')
  expect(fetch).toHaveBeenLastCalledWith(
    expect.stringMatching(/\/auth\/login$/),
    expect.objectContaining({
      credentials: 'include',
      headers: expect.objectContaining({ 'X-Rostaroo-CSRF': '1' }),
    }),
  )
})

it('shows session loading and recovers from a request failure', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockRejectedValueOnce(new TypeError())
    .mockResolvedValueOnce(json(401, { detail: 'Please log in.' }))
  vi.stubGlobal('fetch', fetch)
  render(<App />)
  expect(screen.getByRole('status').textContent).toBe('Checking your session…')
  expect((await screen.findByRole('alert')).textContent).toMatch(
    /Could not reach Rostaroo/,
  )
  fireEvent.click(screen.getByRole('button', { name: 'Try again' }))
  expect(await screen.findByRole('button', { name: 'Log in' })).toBeTruthy()
})

it('restores onboarding, validates its fields and opens the new organisation dashboard', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(json(200, {}))
    .mockResolvedValueOnce(json(200, []))
    .mockResolvedValueOnce(json(201, organisation))
  vi.stubGlobal('fetch', fetch)
  render(<App />)
  const submit = await screen.findByRole('button', {
    name: 'Create organisation',
  })
  fireEvent.click(submit)
  expect(screen.getByRole('alert').textContent).toMatch(
    /business name, suburb and Australian state/,
  )
  expect(fetch).toHaveBeenCalledTimes(2)
  enter('Business name', organisation.name)
  enter('Suburb', organisation.suburb)
  enter('State or territory', organisation.state)
  fireEvent.click(submit)
  expect(
    await screen.findByRole('heading', { name: organisation.name }),
  ).toBeTruthy()
  expect(fetch).toHaveBeenLastCalledWith(
    expect.stringMatching(/\/organisations$/),
    expect.objectContaining({
      credentials: 'include',
      body: JSON.stringify({
        name: organisation.name,
        suburb: organisation.suburb,
        state: organisation.state,
      }),
    }),
  )
})

it('restores a protected dashboard and returns to login after logout', async () => {
  const fetch = vi
    .fn<typeof globalThis.fetch>()
    .mockResolvedValueOnce(json(200, {}))
    .mockResolvedValueOnce(json(200, [organisation]))
    .mockResolvedValueOnce(new Response(null, { status: 204 }))
  vi.stubGlobal('fetch', fetch)
  render(<App />)
  expect(
    await screen.findByRole('heading', { name: organisation.name }),
  ).toBeTruthy()
  fireEvent.click(screen.getByRole('button', { name: 'Log out' }))
  expect(
    await screen.findByRole('heading', { name: 'Log in to Rostaroo' }),
  ).toBeTruthy()
  expect(screen.queryByRole('heading', { name: organisation.name })).toBeNull()
})

it('registers, logs in and loads onboarding for the new account', async () => {
  const fetch = mockGuest()
    .mockResolvedValueOnce(json(201, {}))
    .mockResolvedValueOnce(json(200, {}))
    .mockResolvedValueOnce(json(200, {}))
    .mockResolvedValueOnce(json(200, []))
  vi.stubGlobal('fetch', fetch)
  render(<App />)
  fireEvent.click(
    await screen.findByRole('button', { name: 'Create an account' }),
  )
  enter('Email address', 'owner@example.com')
  enter('Password', 'synthetic registration passphrase')
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }))
  expect(
    await screen.findByRole('heading', { name: 'Set up your organisation' }),
  ).toBeTruthy()
  expect(fetch.mock.calls.map(([url]) => String(url).split('/api')[1])).toEqual(
    ['/auth/me', '/auth/register', '/auth/login', '/auth/me', '/organisations'],
  )
})

it('explains a session expiry and returns to login without leaving workspace controls', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(json(200, { email: 'owner@example.com' }))
      .mockResolvedValueOnce(json(200, [organisation]))
      .mockResolvedValueOnce(json(401, { detail: 'Please log in.' }))
      .mockResolvedValueOnce(json(401, { detail: 'Please log in.' })),
  )
  render(<App />)
  expect(
    screen
      .getByRole('link', { name: 'Skip to main content' })
      .getAttribute('href'),
  ).toBe('#main-content')
  fireEvent.click(await screen.findByRole('button', { name: 'Manage team' }))
  const notice = await screen.findByText(
    'Your session ended. Log in to continue.',
  )
  expect(document.activeElement).toBe(notice)
  expect(screen.getByRole('button', { name: 'Log in' })).toBeTruthy()
  expect(
    screen.queryByRole('navigation', { name: 'Organisation workspace' }),
  ).toBeNull()
})

it('links to real landing sections and focuses the account form and home heading', async () => {
  vi.stubGlobal('fetch', mockGuest())
  render(<App />)
  const nav = within(
    await screen.findByRole('navigation', { name: 'Public navigation' }),
  )
  for (const [label, target] of [
    ['Features', 'capabilities'],
    ['How it works', 'how-it-works'],
  ]) {
    expect(nav.getByRole('link', { name: label }).getAttribute('href')).toBe(
      `#${target}`,
    )
    expect(document.getElementById(target)).toBeTruthy()
  }
  fireEvent.click(nav.getByRole('button', { name: 'Get started' }))
  const heading = screen.getByRole('heading', {
    name: 'Create your Rostaroo account',
  })
  expect(document.activeElement).toBe(heading)
  expect(screen.getByLabelText('Password').getAttribute('autocomplete')).toBe(
    'new-password',
  )
  fireEvent.click(screen.getByRole('button', { name: 'Back to home' }))
  expect(document.activeElement).toBe(screen.getByRole('heading', { level: 1 }))
  fireEvent.click(
    screen.getByRole('button', { name: 'Get started with Rostaroo' }),
  )
  expect(
    screen.getByRole('heading', { name: 'Create your Rostaroo account' }),
  ).toBeTruthy()
})

it('shows registration errors without attempting login or exposing the password', async () => {
  const fetch = mockGuest().mockResolvedValueOnce(
    json(409, { detail: 'An account already exists.' }),
  )
  vi.stubGlobal('fetch', fetch)
  render(<App />)
  fireEvent.click(
    await screen.findByRole('button', { name: 'Create an account' }),
  )
  enter('Email address', 'owner@example.com')
  enter('Password', 'synthetic registration passphrase')
  fireEvent.click(screen.getByRole('button', { name: 'Create account' }))
  expect((await screen.findByRole('alert')).textContent).toBe(
    'An account already exists.',
  )
  expect(screen.getByLabelText('Password').getAttribute('type')).toBe(
    'password',
  )
  expect(fetch).toHaveBeenCalledTimes(2)
})

it('opens the selected membership after login and withholds onboarding for existing members', async () => {
  const second = {
    ...organisation,
    id: 'second',
    name: 'Second Cafe',
    suburb: 'Norwood',
    role: 'employee',
  }
  const fetch = mockGuest()
    .mockResolvedValueOnce(json(200, {}))
    .mockResolvedValueOnce(json(200, { email: 'owner@example.com' }))
    .mockResolvedValueOnce(json(200, [organisation, second]))
  vi.stubGlobal('fetch', fetch)
  render(<App />)
  await openLogin()
  expect(screen.getByLabelText('Password').getAttribute('autocomplete')).toBe(
    'current-password',
  )
  enter('Email address', 'owner@example.com')
  enter('Password', 'synthetic passphrase')
  fireEvent.click(screen.getByRole('button', { name: 'Log in' }))
  const chooser = within(
    await screen.findByRole('region', { name: 'Choose your organisation' }),
  )
  expect(chooser.getByText('Norwood, SA')).toBeTruthy()
  expect(chooser.getByText('employee')).toBeTruthy()
  expect(chooser.getByText(/Signed in as/)).toBeTruthy()
  expect(
    chooser.queryByRole('button', { name: 'Create organisation' }),
  ).toBeNull()
  expect(
    chooser.queryByRole('button', { name: 'Accept invitation' }),
  ).toBeNull()
  fireEvent.click(chooser.getByRole('button', { name: 'Open Second Cafe' }))
  expect(
    await screen.findByRole('heading', { name: 'Second Cafe' }),
  ).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Manage team' })).toBeNull()
  expect(screen.getByRole('button', { name: 'Log out' })).toBeTruthy()
  expect(fetch).toHaveBeenCalledTimes(4)
})
