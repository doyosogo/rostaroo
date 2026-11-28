import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from '@testing-library/react'
import { afterEach, expect, it, vi } from 'vitest'
import type { Organisation } from './api'
import { OrganisationDashboard } from './Team'

const organisation: Organisation = {
  id: 'test-org',
  name: 'Example Cafe',
  suburb: 'Adelaide',
  state: 'SA',
  role: 'owner',
}

function reply(body: unknown, status = 200) {
  return new Response(JSON.stringify(body), { status })
}

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

it('opens and closes mobile navigation and selects a labelled workspace view', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reply([]))
      .mockResolvedValueOnce(reply([]))
      .mockResolvedValueOnce(reply({ shifts: [] })),
  )
  render(
    <OrganisationDashboard organisation={organisation} onExpired={vi.fn()} />,
  )
  const menu = screen.getByRole('button', { name: 'Menu · Overview' })
  const nav = screen.getByRole('navigation', { name: 'Organisation workspace' })
  expect(
    within(nav)
      .getByRole('button', { name: 'Overview' })
      .getAttribute('aria-current'),
  ).toBe('page')
  expect(menu.getAttribute('aria-expanded')).toBe('false')
  fireEvent.click(menu)
  expect(menu.getAttribute('aria-expanded')).toBe('true')
  fireEvent.keyDown(within(nav).getByRole('button', { name: 'My shifts' }), {
    key: 'Escape',
  })
  expect(menu.getAttribute('aria-expanded')).toBe('false')
  expect(document.activeElement).toBe(menu)
  await screen.findByText('No roster yet')
  fireEvent.click(menu)
  fireEvent.click(within(nav).getByRole('button', { name: 'My shifts' }))
  expect(menu.getAttribute('aria-expanded')).toBe('false')
  expect(
    within(nav)
      .getByRole('button', { name: 'Hide my shifts' })
      .getAttribute('aria-current'),
  ).toBe('page')
  expect(document.activeElement).toBe(
    nav.ownerDocument.getElementById('workspace-view'),
  )
})

it('loads an employee overview using personal endpoints and shows empty states', async () => {
  const fetchMock = vi
    .fn<typeof fetch>()
    .mockResolvedValueOnce(reply({ shifts: [] }))
    .mockResolvedValueOnce(reply({ days: null }))
  vi.stubGlobal('fetch', fetchMock)
  render(
    <OrganisationDashboard
      organisation={{ ...organisation, role: 'employee' }}
      onExpired={vi.fn()}
    />,
  )
  expect(screen.getByRole('status').textContent).toBe('Loading overview…')
  expect(await screen.findByText('No published shifts assigned')).toBeTruthy()
  expect(screen.getByText('Not submitted yet')).toBeTruthy()
  expect(screen.queryByRole('button', { name: 'Weekly roster' })).toBeNull()
  expect(fetchMock.mock.calls.map(([url]) => url)).toEqual([
    expect.stringContaining('/my-shifts?'),
    expect.stringContaining('/availability/me'),
  ])
})

it('reports overview errors and reloads real management data on retry', async () => {
  vi.stubGlobal(
    'fetch',
    vi
      .fn<typeof fetch>()
      .mockResolvedValueOnce(reply({}, 500))
      .mockResolvedValueOnce(reply([]))
      .mockResolvedValueOnce(reply([{ id: 'member' }]))
      .mockResolvedValueOnce(reply([{ status: 'published' }])),
  )
  render(
    <OrganisationDashboard organisation={organisation} onExpired={vi.fn()} />,
  )
  expect((await screen.findByRole('alert')).textContent).toContain(
    'Could not load the overview.',
  )
  fireEvent.click(screen.getByRole('button', { name: 'Retry overview' }))
  expect(await screen.findByText('Published')).toBeTruthy()
  expect(screen.getByText('1')).toBeTruthy()
})
