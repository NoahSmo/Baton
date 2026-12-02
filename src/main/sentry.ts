import { DICTS, type Dict } from '../shared/i18n'
import { sentryBase } from '../shared/sentry'
import type { SentryEventDetails, SentryFrame, SentryIssue, SentryProject } from '../shared/types'

/** The organisation and host the token belongs to. */
export interface SentryAccess {
  org: string
  token: string
  host?: string
}

interface RawIssue {
  id: string
  shortId: string
  title: string
  culprit: string | null
  level: string
  count: string
  userCount: number
  firstSeen: string
  lastSeen: string
  permalink: string
  project: { id: string; slug: string; name: string }
  stats?: { '24h'?: [number, number][] }
}

interface RawFrame {
  filename?: string
  absPath?: string
  function?: string | null
  lineNo?: number | null
  inApp?: boolean
}

interface RawEvent {
  entries?: { type: string; data: { values?: { type?: string; value?: string; stacktrace?: { frames?: RawFrame[] } | null }[] } }[]
}

function toIssue({ project, culprit, count, stats, ...issue }: RawIssue): SentryIssue {
  return {
    ...issue,
    trend: (stats?.['24h'] ?? []).map(([, n]) => n),
    culprit: culprit ?? '',
    count: Number(count) || 0,
    projectId: project.id,
    projectSlug: project.slug,
    projectName: project.name
  }
}

/** The exception of an event and its stack, which Sentry lists oldest call first. */
export function toEventDetails(event: RawEvent): SentryEventDetails {
  const exception = event.entries?.find((e) => e.type === 'exception')?.data.values?.at(-1)
  const frames: SentryFrame[] = (exception?.stacktrace?.frames ?? []).map((f) => ({
    filename: f.filename || f.absPath || '<unknown>',
    function: f.function ?? null,
    lineNo: f.lineNo ?? null,
    inApp: Boolean(f.inApp)
  }))
  return { exception: exception ? { type: exception.type ?? 'Error', value: exception.value ?? '' } : null, frames }
}

export class SentryClient {
  constructor(
    private readonly getAccess: () => SentryAccess | null,
    private readonly t: () => Dict = () => DICTS.en,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  private async request<T>(path: string, access = this.getAccess()): Promise<T> {
    if (!access) throw new Error(this.t().errors.sentryNotConnected)
    const base = sentryBase(access.host)
    const res = await this.fetchImpl(`${base}/api/0${path}`, {
      headers: { Authorization: `Bearer ${access.token}` }
    }).catch(() => {
      throw new Error(this.t().errors.sentryUnreachable(base))
    })
    if (!res.ok) throw new Error(this.t().errors.sentryHttp(res.status))
    return (await res.json()) as T
  }

  private org(): string {
    const access = this.getAccess()
    if (!access) throw new Error(this.t().errors.sentryNotConnected)
    return encodeURIComponent(access.org)
  }

  /** Display name of the organisation; throws when the token or the organisation is rejected. */
  async orgName(access?: SentryAccess): Promise<string> {
    const target = access ?? this.getAccess()
    if (!target) throw new Error(this.t().errors.sentryNotConnected)
    const data = await this.request<{ name: string }>(`/organizations/${encodeURIComponent(target.org)}/`, target)
    return data.name
  }

  async projects(): Promise<SentryProject[]> {
    const data = await this.request<SentryProject[]>(`/organizations/${this.org()}/projects/`)
    return data.map(({ id, slug, name }) => ({ id, slug, name }))
  }

  /** Unresolved issues, newest activity first; of one project when given, else of all the member's projects. */
  async issues(projectId?: string): Promise<SentryIssue[]> {
    const params = new URLSearchParams({ query: 'is:unresolved', sort: 'date', limit: '50' })
    if (projectId) params.set('project', projectId)
    const data = await this.request<RawIssue[]>(`/organizations/${this.org()}/issues/?${params}`)
    return data.map(toIssue)
  }

  /** Exception and stack trace of the issue's latest event. */
  async eventDetails(issueId: string): Promise<SentryEventDetails> {
    return toEventDetails(await this.request<RawEvent>(`/issues/${encodeURIComponent(issueId)}/events/latest/`))
  }
}
