const paths = {
  check: 'm5 12 4 4L19 6',
  history: 'M3 11a9 9 0 1 1 2 7 M3 5v6h6 M12 7v5l3 2',
  edit: 'm4 16 11-11 4 4L8 20H4z M13 7l4 4 M11 20h9',
  publish: 'm21 12-18-8 4 8-4 8z M7 12h14',
  cup: 'M4 7h13v5a6 6 0 0 1-6 6h-1a6 6 0 0 1-6-6z M17 8h2a2 2 0 0 1 0 4h-2 M2 21h18 M9 2v2 M13 2v2',
  store:
    'M4 11v10h16V11 M3 11l2-6h14l2 6 M3 11c0 3 4 3 4 0 0 3 5 3 5 0 0 3 5 3 5 0 0 3 4 3 4 0 M10 21v-5h4v5',
  pin: 'M19 10c0 5-7 11-7 11S5 15 5 10a7 7 0 1 1 14 0z M14 10a2 2 0 1 1-4 0 2 2 0 0 1 4 0z',
  arrow: 'M3 12h17m-6-6 6 6-6 6',
  overview: 'M3 10l9-7 9 7v10H3z M9 20v-6h6v6',
  shifts: 'M4 6h16v14H4z M8 3v6 M16 3v6 M4 11h16 M8 15h2 M14 15h2',
  availability: 'M12 22a10 10 0 1 0 0-20 10 10 0 0 0 0 20 M12 6v6l4 2',
  leave: 'M4 7h16v14H4z M8 3v7 M16 3v7 M8 16h8',
  cover: 'M3 7h17l-4-4 M21 17H4l4 4',
  team: 'M9 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8z M2 21v-3a4 4 0 0 1 4-4h6a4 4 0 0 1 4 4v3 M17 4a4 4 0 0 1 0 7 M18 14a4 4 0 0 1 4 4v3',
  plus: 'M12 5v14 M5 12h14',
  previous: 'm15 6-6 6 6 6',
  next: 'm9 6 6 6-6 6',
  search: 'M15 15l5 5 M17 10a7 7 0 1 1-14 0 7 7 0 0 1 14 0',
} as const

export type IconName = keyof typeof paths

export function Icon({ name }: { name: IconName }) {
  return (
    <svg
      aria-hidden="true"
      width="19"
      height="19"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.65"
      strokeLinecap="round"
      strokeLinejoin="round"
    >
      <path d={paths[name]} />
    </svg>
  )
}
