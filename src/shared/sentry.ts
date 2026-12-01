import type { SentryEventDetails, SentryIssue } from './types'

const DEFAULT_HOST = 'https://sentry.io'

/** Base URL of the Sentry to talk to, without trailing slash; sentry.io when none is given. */
export function sentryBase(host?: string): string {
  const trimmed = host?.trim().replace(/\/+$/, '')
  if (!trimmed) return DEFAULT_HOST
  return /^https?:\/\//.test(trimmed) ? trimmed : `https://${trimmed}`
}

/** Frames shown to the agent: the last ones of the stack, where the error was raised. */
const PROMPT_FRAMES = 12

/** First message sent to the agent for a feature created from a Sentry issue. */
export function sentryPrompt(issue: SentryIssue, details: SentryEventDetails | null): string {
  const lines = [`Sentry ${issue.shortId}: ${issue.title}`]
  lines.push(
    `Project ${issue.projectSlug} · ${issue.level} · ${issue.count} events, ${issue.userCount} users · last seen ${issue.lastSeen}`
  )
  if (issue.culprit) lines.push(`Culprit: ${issue.culprit}`)
  if (details?.exception) lines.push(`${details.exception.type}: ${details.exception.value}`)
  if (details?.frames.length) {
    const inApp = details.frames.filter((f) => f.inApp)
    // Library frames only matter when the error never touched the app's own code.
    const frames = (inApp.length ? inApp : details.frames).slice(-PROMPT_FRAMES).reverse()
    lines.push(
      'Stack trace, innermost first:\n' +
        frames.map((f) => `  at ${f.function ?? '<anonymous>'} (${f.filename}${f.lineNo ? `:${f.lineNo}` : ''})`).join('\n')
    )
  }
  lines.push(`Sentry issue: ${issue.permalink}`)
  return lines.join('\n\n')
}

/**
 * Organisation slug and host from what the user typed. Either field may hold a pasted Sentry URL:
 * `https://acme.sentry.io/` gives the slug `acme`, and `https://sentry.io/organizations/acme/` too.
 */
export function parseSentryTarget(org: string, host?: string): { org: string; host?: string } {
  let slug = org.trim()
  let base = host?.trim() || undefined
  for (const raw of [slug, base ?? '']) {
    if (!/^https?:\/\//.test(raw)) continue
    try {
      const url = new URL(raw)
      const fromPath = url.pathname.match(/^\/organizations\/([^/]+)/)?.[1]
      const fromSubdomain = url.hostname.match(/^([^.]+)\.sentry\.io$/)?.[1]
      if (raw === slug) slug = fromPath ?? fromSubdomain ?? ''
      else if (!slug && (fromPath ?? fromSubdomain)) slug = (fromPath ?? fromSubdomain)!
      if (raw === slug || raw === org.trim()) base = undefined === base ? url.origin : base
    } catch {
      // Not a URL after all: left as typed.
    }
  }
  // sentry.io subdomains are organisations, not hosts: the API answers on sentry.io itself.
  if (base && /^https?:\/\/[^.]+\.sentry\.io\/?$/.test(base)) {
    const sub = base.match(/^https?:\/\/([^.]+)\.sentry\.io/)![1]
    if (!slug) slug = sub
    base = undefined
  }
  if (base && /^https?:\/\/(www\.)?sentry\.io\/?$/.test(base)) base = undefined
  // A bare word is no host: it is the organisation slug typed in the wrong field.
  if (base && /^[a-z0-9][a-z0-9-]*$/i.test(base) && base !== 'localhost') {
    // Slugs are lowercase: a capitalised name in the slug field is the display name, not the slug.
    if (!slug || slug !== slug.toLowerCase() || /\s/.test(slug)) slug = base.toLowerCase()
    base = undefined
  }
  return { org: slug, host: base }
}
