/**
 * When a usage window resets: the time alone when it is today, with the day otherwise,
 * so a reset from yesterday or a weekly one is never read as a time of today.
 */
export function formatReset(epochSeconds: number | undefined, lang: string, now = Date.now()): string | undefined {
  if (!epochSeconds) return undefined
  const at = new Date(epochSeconds * 1000)
  const time = at.toLocaleTimeString(lang, { hour: '2-digit', minute: '2-digit' })
  if (at.toDateString() === new Date(now).toDateString()) return time
  const day = at.toLocaleDateString(lang, { weekday: 'short', day: 'numeric', month: 'short' })
  return `${day} ${time}`
}

const UNITS: [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 86400],
  ['month', 30 * 86400],
  ['week', 7 * 86400],
  ['day', 86400],
  ['hour', 3600],
  ['minute', 60]
]

/** How long ago an ISO date was, in the largest unit that fits: "3 hours ago", "yesterday". */
export function timeAgo(iso: string, lang: string, now = Date.now()): string {
  const seconds = Math.round((Date.parse(iso) - now) / 1000)
  const format = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' })
  for (const [unit, size] of UNITS) {
    if (Math.abs(seconds) >= size) return format.format(Math.round(seconds / size), unit)
  }
  return format.format(0, 'minute')
}
