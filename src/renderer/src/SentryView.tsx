import { useEffect, useState } from 'react'
import { createPortal } from 'react-dom'
import { timeAgo } from '../../shared/time'
import type { Feature, LinearStatus, Project, SentryIssue, SentryProject, SentryStatus } from '../../shared/types'
import { useLang, useT } from './i18n'
import { cleanError } from './NewFeatureDialog'
import { SentryLaunch } from './SentryLaunch'
import { usePersisted } from './usePersisted'

const SORTS = ['lastSeen', 'count', 'users'] as const
type Sort = (typeof SORTS)[number]

/** Levels from the most to the least severe; Sentry may send others, which come last. */
const LEVEL_ORDER = ['fatal', 'error', 'warning', 'info', 'debug']

const byLevel = (a: string, b: string) =>
  (LEVEL_ORDER.indexOf(a) + 1 || 99) - (LEVEL_ORDER.indexOf(b) + 1 || 99)

const SORTERS: Record<Sort, (a: SentryIssue, b: SentryIssue) => number> = {
  lastSeen: (a, b) => b.lastSeen.localeCompare(a.lastSeen),
  count: (a, b) => b.count - a.count,
  users: (a, b) => b.userCount - a.userCount
}

/** Events per hour over the last day, as bars scaled to the busiest hour. */
function Trend({ values, label }: { values: number[]; label: string }) {
  if (!values.length) return <span className="sentry-trend" />
  const max = Math.max(...values, 1)
  const width = 3
  const gap = 1
  return (
    <svg className="sentry-trend" viewBox={`0 0 ${values.length * (width + gap)} 20`} preserveAspectRatio="none" role="img" aria-label={label}>
      {values.map((v, i) => {
        // An hour with events never draws flat: one pixel says something happened.
        const h = v ? Math.max(2, (v / max) * 20) : 1
        return <rect key={i} x={i * (width + gap)} y={20 - h} width={width} height={h} rx={0.5} opacity={v ? 1 : 0.25} />
      })}
    </svg>
  )
}

interface Props {
  status: SentryStatus
  linear: LinearStatus
  projects: Project[]
  /** Repository an agent starts in unless another is picked. */
  defaultProjectId: string | null
  /** Where the list of Sentry projects is drawn: the sidebar, in place of the agents. */
  slot: HTMLElement | null
  onConnect(): void
  onLaunched(feature: Feature): void
}

/** The Sentry side of the Issues tab: unresolved issues to triage and start agents from. */
export function SentryView({ status, linear, projects, defaultProjectId, slot, onConnect, onLaunched }: Props) {
  const t = useT()
  const lang = useLang()
  const [sentryProjects, setSentryProjects] = useState<SentryProject[] | null>(null)
  const [projectId, setProjectId] = useState<string | null>(null)
  const [issues, setIssues] = useState<SentryIssue[] | null>(null)
  const [error, setError] = useState('')
  const [reload, setReload] = useState(0)
  const [text, setText] = useState('')
  const [levels, setLevels] = useState<string[]>([])
  const [sort, setSort] = usePersisted<Sort>('sentry-sort', 'lastSeen', SORTS)
  const [openId, setOpenId] = useState<string | null>(null)

  useEffect(() => {
    if (!status.connected) return
    window.api.sentryProjects().then(setSentryProjects, (err) => setError(cleanError(err)))
  }, [status.connected, reload])

  useEffect(() => {
    if (!status.connected) return
    let stale = false
    setIssues(null)
    setOpenId(null)
    setError('')
    window.api.sentryIssues(projectId ?? undefined).then(
      (list) => !stale && setIssues(list),
      (err) => !stale && setError(cleanError(err))
    )
    return () => {
      stale = true
    }
  }, [status.connected, projectId, reload])

  if (!status.connected) {
    return (
      <div className="board-empty">
        <div className="empty">
          <h1>{t.sentryView.notConnectedTitle}</h1>
          <p>{t.sentryView.notConnectedBody}</p>
          <button className="primary" onClick={onConnect}>
            {t.statusbar.connectSentry}
          </button>
        </div>
      </div>
    )
  }

  const selected = sentryProjects?.find((p) => p.id === projectId) ?? null
  const present = [...new Set((issues ?? []).map((i) => i.level))].sort(byLevel)
  const needle = text.trim().toLowerCase()
  const shown = (issues ?? [])
    .filter((i) => !levels.length || levels.includes(i.level))
    .filter((i) => !needle || `${i.shortId} ${i.title} ${i.culprit}`.toLowerCase().includes(needle))
    .sort(SORTERS[sort])
  const toggleLevel = (level: string) =>
    setLevels((l) => (l.includes(level) ? l.filter((x) => x !== level) : [...l, level]))

  return (
    <div className="linear-view">
      {slot &&
        createPortal(
          <aside className="linear-projects">
            <button className={`linear-project${projectId === null ? ' selected' : ''}`} onClick={() => setProjectId(null)}>
              <span className="linear-project-name">{t.sentry.allProjects}</span>
            </button>
            <h2 className="sidebar-title">{t.linearView.projects}</h2>
            {!sentryProjects && <p className="hint">{t.project.loading}</p>}
            {sentryProjects?.map((p) => (
              <button
                key={p.id}
                className={`linear-project${projectId === p.id ? ' selected' : ''}`}
                onClick={() => {
                  setProjectId(p.id)
                  setLevels([])
                }}
              >
                <span className="linear-project-name">{p.name}</span>
                <span className="linear-project-repo">{p.slug}</span>
              </button>
            ))}
          </aside>,
          slot
        )}

      <section className="linear-issues">
        <header className="linear-head">
          <div className="linear-head-main">
            <h1>{selected?.name ?? t.sentry.allProjects}</h1>
            <p className="feature-meta">{issues ? t.sentry.unresolved(issues.length) : t.project.loading}</p>
          </div>
          <button onClick={() => setReload((n) => n + 1)}>{t.linearView.refresh}</button>
        </header>

        <div className="issues-toolbar">
          <input
            className="issues-search"
            value={text}
            onChange={(e) => setText(e.target.value)}
            placeholder={t.sentryView.filter}
            aria-label={t.sentryView.filter}
          />
          {present.length > 1 && (
            <div className="filters" role="group" aria-label={t.sentryView.levels}>
              <button type="button" className={`filter${levels.length ? '' : ' selected'}`} onClick={() => setLevels([])}>
                {t.linearView.allIssues} <span className="num">{issues?.length}</span>
              </button>
              {present.map((level) => (
                <button
                  type="button"
                  key={level}
                  className={`filter sentry-level-filter${levels.includes(level) ? ' selected' : ''}`}
                  data-level={level}
                  aria-pressed={levels.includes(level)}
                  onClick={() => toggleLevel(level)}
                >
                  <span className="sentry-level-dot" aria-hidden="true" />
                  {level} <span className="num">{issues?.filter((i) => i.level === level).length}</span>
                </button>
              ))}
            </div>
          )}
          <label className="issues-sort">
            {t.sentryView.sortBy}
            <select value={sort} onChange={(e) => setSort(e.target.value as Sort)}>
              {SORTS.map((s) => (
                <option key={s} value={s}>
                  {t.sentryView.sorts[s]}
                </option>
              ))}
            </select>
          </label>
        </div>

        {error && <p className="form-error linear-error" role="alert">{error}</p>}

        <div className="sentry-board" aria-busy={!issues}>
          {issues && shown.length > 0 && (
            <div className="sentry-board-head" aria-hidden="true">
              <span />
              <span>{t.sentryView.issue}</span>
              <span>{t.sentryView.last24h}</span>
              <span>{t.sentryView.events}</span>
              <span>{t.sentryView.users}</span>
              <span>{t.sentryView.lastSeen}</span>
            </div>
          )}
          {shown.map((i) => {
            const open = openId === i.id
            return (
              <div key={i.id} className={`sentry-issue sentry-board-issue${open ? ' open' : ''}`} data-level={i.level}>
                <button type="button" className="sentry-board-row" aria-expanded={open} onClick={() => setOpenId(open ? null : i.id)}>
                  <span className="sentry-level">{i.level}</span>
                  <span className="sentry-issue-main">
                    <span className="sentry-issue-title">{i.title}</span>
                    <span className="sentry-issue-culprit">
                      {i.shortId}
                      {i.culprit && ` · ${i.culprit}`}
                    </span>
                  </span>
                  <Trend values={i.trend} label={t.sentryView.trendLabel(i.trend.reduce((a, b) => a + b, 0))} />
                  <span className="sentry-num">{i.count.toLocaleString(lang)}</span>
                  <span className="sentry-num">{i.userCount.toLocaleString(lang)}</span>
                  <span className="sentry-seen">{timeAgo(i.lastSeen, lang)}</span>
                </button>
                {open && (
                  <SentryLaunch issue={i} linear={linear} projects={projects} defaultProjectId={defaultProjectId} onLaunched={onLaunched} />
                )}
              </div>
            )
          })}
          {issues && !shown.length && !error && (
            <div className="issues-empty">
              <p>{issues.length ? t.sentryView.noMatch : t.sentry.noIssues}</p>
            </div>
          )}
          {!issues && !error && <p className="hint linear-hint">{t.sentry.loading}</p>}
        </div>
      </section>
    </div>
  )
}
