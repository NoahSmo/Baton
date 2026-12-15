const PATHS = {
  plus: 'M8 3.5v9M3.5 8h9',
  close: 'M4 4l8 8M12 4l-8 8',
  check: 'M3.5 8.5l3 3 6-7',
  'chevron-down': 'M4 6l4 4 4-4',
  'chevron-right': 'M6 4l4 4-4 4',
  'arrow-up': 'M8 13V3M4 7l4-4 4 4',
  'arrow-down': 'M8 3v10M4 9l4 4 4-4',
  search: 'M7 12.5a5.5 5.5 0 1 0 0-11 5.5 5.5 0 0 0 0 11zM11 11l3.5 3.5',
  kanban: 'M2.5 3h3v10h-3zM6.5 3h3v6h-3zM10.5 3h3v8h-3z',
  issues: 'M2.5 9h3l1 2h3l1-2h3M4 3.5h8l1.5 5.5v4.5h-11V9z',
  linear: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM4.5 8h7M8 4.5v7',
  chat: 'M2.5 3.5h11v7h-6l-3 2.5v-2.5h-2z',
  terminal: 'M2.5 3.5h11v9h-11zM5 6.5l2 1.5-2 1.5M8.5 10h2.5',
  code: 'M6 4.5L2.5 8 6 11.5M10 4.5l3.5 3.5-3.5 3.5',
  branch: 'M5 2.5v11M11 5.5a1.5 1.5 0 1 0 .01 0M11 7v.5a2.5 2.5 0 0 1-2.5 2.5H5',
  settings: 'M3 5h10M3 11h10M6 3v4M10 9v4',
  chart: 'M3 13V8M8 13V3M13 13V6',
  pencil: 'M10.5 3.5l2 2L6 12l-3 1 1-3z',
  'folder-plus': 'M2.5 4.5h4l1.5 1.5h5.5v6.5h-11zM8 7.5v3M6.5 9h3',
  more: 'M3.5 8h.01M8 8h.01M12.5 8h.01',
  menu: 'M2.5 4.5h11M2.5 8h11M2.5 11.5h11',
  'panel-right': 'M2.5 3h11v10h-11zM9.5 3v10',
  sidebar: 'M2.5 3h11v10h-11zM6.5 3v10',
  artifact: 'M4 2.5h5l3 3v8H4zM9 2.5v3h3M6 9h4M6 11h2.5',
  user: 'M8 8a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5zM3 13.5c.6-2.3 2.6-3.5 5-3.5s4.4 1.2 5 3.5',
  bell: 'M4 11V7a4 4 0 0 1 8 0v4l1 1.5H3zM6.5 13.5a1.5 1.5 0 0 0 3 0',
  keyboard: 'M2 4.5h12v7H2zM4.5 7h.01M7 7h.01M9.5 7h.01M12 7h.01M5 9.5h6',
  trash: 'M3 4.5h10M6.5 4.5V3h3v1.5M4.5 4.5l.5 9h6l.5-9',
  contrast: 'M8 2.5a5.5 5.5 0 1 0 0 11 5.5 5.5 0 0 0 0-11zM8 2.5v11'
} as const

/** Brand marks, drawn filled in their own grid rather than stroked on the 16-unit one. */
const MARKS = {
  sentry: { viewBox: '0 -14.5 256 256', d: 'M148.37,12.4 C144.04,5.21 136.26,0.82 127.87,0.82 C119.47,0.82 111.7,5.21 107.37,12.4 L73.64,70.17 C126.07,96.34 160.69,148.34 164.62,206.81 L140.94,206.81 C137.02,156.69 106.87,112.4 61.7,90.36 L30.48,144.33 C55.85,155.7 73.68,179.21 77.79,206.7 L23.41,206.7 C22.1,206.61 20.93,205.86 20.29,204.72 C19.65,203.57 19.63,202.18 20.23,201.01 L35.3,175.39 C30.2,171.13 24.36,167.83 18.08,165.65 L3.17,191.28 C0.03,196.66 -0.82,203.07 0.81,209.08 C2.44,215.09 6.41,220.2 11.83,223.26 C15.37,225.25 19.35,226.31 23.41,226.33 L97.88,226.33 C100.7,191.62 85.14,157.97 56.88,137.61 L68.72,117.11 C104.4,141.62 124.47,183.15 121.51,226.33 L184.6,226.33 C187.59,160.9 155.56,98.82 100.5,63.35 L124.43,22.35 C125.54,20.49 127.94,19.87 129.81,20.96 C132.53,22.45 233.81,199.17 235.7,201.22 C236.38,202.44 236.36,203.93 235.64,205.13 C234.92,206.32 233.61,207.04 232.22,207.01 L207.82,207.01 C208.13,213.54 208.13,220.05 207.82,226.54 L232.32,226.54 C238.6,226.58 244.64,224.11 249.09,219.67 C253.54,215.23 256.03,209.2 256,202.91 C256,198.8 254.91,194.77 252.82,191.23 L148.37,12.4 Z' }
} as const

export type IconName = keyof typeof PATHS | keyof typeof MARKS

/** Inline stroke icon sized in em, so it follows the surrounding text and color. */
export function Icon({ name, size = 14 }: { name: IconName; size?: number }) {
  if (name in MARKS) {
    const mark = MARKS[name as keyof typeof MARKS]
    return (
      <svg className="icon-svg" width={size} height={size} viewBox={mark.viewBox} fill="currentColor" aria-hidden="true">
        <path d={mark.d} />
      </svg>
    )
  }
  return (
    <svg
      className="icon-svg"
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.5}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      <path d={PATHS[name as keyof typeof PATHS]} />
    </svg>
  )
}
