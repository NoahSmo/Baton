import { describe, expect, it, vi } from 'vitest'
import { SentryClient, toEventDetails } from '../src/main/sentry'
import { normalizeCrashReporting } from '../src/main/crashReporting'
import { parseSentryTarget, sentryBase, sentryPrompt } from '../src/shared/sentry'
import type { SentryIssue } from '../src/shared/types'

vi.mock('electron', () => ({ safeStorage: {} }))
vi.mock('@sentry/electron/main', () => ({ init: vi.fn() }))

const access = { org: 'acme', token: 'tok' }

const issue: SentryIssue = {
  id: '1',
  shortId: 'WEB-4F2',
  title: 'TypeError: x is undefined',
  culprit: 'checkout',
  level: 'error',
  count: 12,
  userCount: 3,
  firstSeen: '2026-11-01',
  lastSeen: '2026-12-01',
  permalink: 'https://sentry.io/organizations/acme/issues/1/',
  projectId: '9',
  projectSlug: 'web',
  projectName: 'Web',
  trend: []
}

function respond(body: unknown, status = 200) {
  return vi.fn(async () => new Response(JSON.stringify(body), { status }))
}

describe('sentryBase', () => {
  it('defaults to sentry.io and cleans a self-hosted URL', () => {
    expect(sentryBase()).toBe('https://sentry.io')
    expect(sentryBase('  ')).toBe('https://sentry.io')
    expect(sentryBase('sentry.acme.dev/')).toBe('https://sentry.acme.dev')
    expect(sentryBase('http://localhost:9000')).toBe('http://localhost:9000')
  })
})

describe('SentryClient', () => {
  it('sends the token as a bearer and maps issues', async () => {
    const fetchImpl = respond([
      { id: '1', shortId: 'WEB-4F2', title: 'Boom', culprit: null, level: 'error', count: '7', userCount: 2, firstSeen: 'a', lastSeen: 'b', permalink: 'p', project: { id: '9', slug: 'web', name: 'Web' }, stats: { '24h': [[1, 0], [2, 5]] } }
    ])
    const client = new SentryClient(() => access, undefined, fetchImpl as unknown as typeof fetch)
    const [first] = await client.issues('9')
    expect(first).toMatchObject({ count: 7, culprit: '', projectId: '9', projectSlug: 'web', trend: [0, 5] })
    const [url, init] = fetchImpl.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toContain('https://sentry.io/api/0/organizations/acme/issues/?')
    expect(url).toContain('project=9')
    expect(url).toContain('query=is%3Aunresolved')
    expect((init.headers as Record<string, string>).Authorization).toBe('Bearer tok')
  })

  it('explains an unreachable host', async () => {
    const down = vi.fn(async () => {
      throw new TypeError('fetch failed')
    })
    const client = new SentryClient(() => ({ ...access, host: 'nowhere.example' }), undefined, down as unknown as typeof fetch)
    await expect(client.projects()).rejects.toThrow('Cannot reach Sentry at https://nowhere.example')
  })

  it('refuses without credentials and reports HTTP failures', async () => {
    await expect(new SentryClient(() => null).projects()).rejects.toThrow('Sentry is not connected.')
    const client = new SentryClient(() => access, undefined, respond({}, 403) as unknown as typeof fetch)
    await expect(client.orgName()).rejects.toThrow('HTTP 403')
  })
})

describe('toEventDetails', () => {
  it('takes the last exception and its frames', () => {
    const details = toEventDetails({
      entries: [{ type: 'exception', data: { values: [{ type: 'TypeError', value: 'x is undefined', stacktrace: { frames: [{ filename: 'a.js', function: 'main', lineNo: 3, inApp: true }, { absPath: '/lib/b.js' }] } }] } }]
    })
    expect(details.exception).toEqual({ type: 'TypeError', value: 'x is undefined' })
    expect(details.frames).toEqual([
      { filename: 'a.js', function: 'main', lineNo: 3, inApp: true },
      { filename: '/lib/b.js', function: null, lineNo: null, inApp: false }
    ])
  })

  it('copes with an event without exception', () => {
    expect(toEventDetails({})).toEqual({ exception: null, frames: [] })
  })
})

describe('sentryPrompt', () => {
  it('lists in-app frames innermost first and links the issue', () => {
    const prompt = sentryPrompt(issue, {
      exception: { type: 'TypeError', value: 'x is undefined' },
      frames: [
        { filename: 'outer.ts', function: 'outer', lineNo: 1, inApp: true },
        { filename: 'node_modules/lib.js', function: 'lib', lineNo: 9, inApp: false },
        { filename: 'inner.ts', function: null, lineNo: 42, inApp: true }
      ]
    })
    expect(prompt).toContain('Sentry WEB-4F2: TypeError: x is undefined')
    expect(prompt).toContain('at <anonymous> (inner.ts:42)\n  at outer (outer.ts:1)')
    expect(prompt).not.toContain('lib.js')
    expect(prompt.endsWith(`Sentry issue: ${issue.permalink}`)).toBe(true)
  })

  it('works without event details', () => {
    expect(sentryPrompt(issue, null)).not.toContain('Stack trace')
  })
})

describe('normalizeCrashReporting', () => {
  it('is off unless explicitly turned on', () => {
    expect(normalizeCrashReporting(undefined)).toEqual({ enabled: false, dsn: '' })
    expect(normalizeCrashReporting({ enabled: 'yes', dsn: 5 })).toEqual({ enabled: false, dsn: '' })
    expect(normalizeCrashReporting({ enabled: true, dsn: ' https://k@o.ingest.sentry.io/1 ' })).toEqual({
      enabled: true,
      dsn: 'https://k@o.ingest.sentry.io/1'
    })
  })
})

describe('parseSentryTarget', () => {
  it('takes the slug from a pasted URL', () => {
    expect(parseSentryTarget('https://wesurtech-5c.sentry.io/')).toEqual({ org: 'wesurtech-5c', host: undefined })
    expect(parseSentryTarget('https://sentry.io/organizations/acme/issues/')).toEqual({ org: 'acme', host: undefined })
  })
  it('treats a sentry.io subdomain in the host field as the organisation', () => {
    expect(parseSentryTarget('', 'https://acme.sentry.io/')).toEqual({ org: 'acme', host: undefined })
    expect(parseSentryTarget('acme', 'https://acme.sentry.io')).toEqual({ org: 'acme', host: undefined })
  })
  it('reads a bare word in the host field as the slug when the slug field holds a display name', () => {
    expect(parseSentryTarget('Wesur', 'wesurtech-5c')).toEqual({ org: 'wesurtech-5c', host: undefined })
    expect(parseSentryTarget('acme', 'other')).toEqual({ org: 'acme', host: undefined })
  })
  it('keeps a self-hosted host and a plain slug', () => {
    expect(parseSentryTarget(' acme ', 'sentry.acme.dev')).toEqual({ org: 'acme', host: 'sentry.acme.dev' })
  })
})
