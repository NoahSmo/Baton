import { useEffect, useState } from 'react'
import { formatReset } from '../../shared/time'
import type { AppStats, Feature, GitStatus, LinearStatus, SentryStatus, UpdateInfo, UsageWarning, UsageWindow } from '../../shared/types'
import { formatUsd } from '../../shared/format'
import { limitWindow } from '../../shared/i18n'
import { downloadPercent } from '../../shared/version'
import { BranchPicker } from './BranchPicker'
import { useLang, useT } from './i18n'

interface Props {
  features: Feature[]
  /** The feature on screen and its git status; absent when none is. */
  current?: { feature: Feature; git: GitStatus | null }
  linear: LinearStatus
  onOpenLinear(): void
  sentry: SentryStatus
  onOpenSentry(): void
  version: string
  update: UpdateInfo | null
  onOpenUpdate(): void
  /** Absent when no project is showing: a terminal belongs to one. */
  terminal?: { open: boolean; toggle(): void }
  /** Jumps to the agent that has waited longest for an answer, shortcut included in the label. */
  onNextWaiting(): void
  nextWaitingShortcut: string
  onOpenUsage(): void
}

const WINDOWS_KEY = 'usageWindows'

/** Both windows always show, empty until an agent reports on them. */
const METERS = [
  { kind: 'daily', type: 'five_hour' },
  { kind: 'weekly', type: 'seven_day' }
] as const

/** The last readings, kept across restarts until their window resets. */
function loadWindows(): UsageWindow[] {
  try {
    const stored = JSON.parse(localStorage.getItem(WINDOWS_KEY) ?? '[]') as UsageWindow[]
    return stored.filter((w) => !w.resetsAt || w.resetsAt * 1000 > Date.now())
  } catch {
    return []
  }
}

export function StatusBar({ features, current, linear, onOpenLinear, sentry, onOpenSentry, version, update, onOpenUpdate, terminal, onNextWaiting, nextWaitingShortcut, onOpenUsage }: Props) {
  const t = useT()
  const lang = useLang()
  const count = (...statuses: Feature['status'][]) => features.filter((f) => statuses.includes(f.status)).length
  const cost = features.reduce((sum, f) => sum + f.costUsd, 0)
  const [warning, setWarning] = useState<UsageWarning | null>(null)
  const [stats, setStats] = useState<AppStats | null>(null)

  useEffect(() => {
    const poll = () => void window.api.getAppStats().then(setStats, () => {})
    poll()
    const timer = setInterval(poll, 5000)
    return () => clearInterval(timer)
  }, [])

  useEffect(() => {
    void window.api.getUsageWarning().then(setWarning)
    return window.api.onUsageWarning(setWarning)
  }, [])

  const [windows, setWindows] = useState<UsageWindow[]>(loadWindows)

  useEffect(() => {
    void window.api.getUsageWindows().then((fresh) => setWindows((known) => (fresh.length ? fresh : known)))
    return window.api.onUsageWindows(setWindows)
  }, [])

  useEffect(() => localStorage.setItem(WINDOWS_KEY, JSON.stringify(windows)), [windows])

  // A window that has reset is full again: its last reading no longer holds.
  useEffect(() => {
    const next = Math.min(...windows.map((w) => (w.resetsAt ? w.resetsAt * 1000 : Infinity)))
    if (!Number.isFinite(next)) return
    const timer = setTimeout(() => setWindows((all) => all.filter((w) => !w.resetsAt || w.resetsAt * 1000 > Date.now())), Math.max(0, next - Date.now()) + 1000)
    return () => clearTimeout(timer)
  }, [windows])

  // The warning goes once its window has reset.
  useEffect(() => {
    if (!warning?.resetsAt) return
    const timer = setTimeout(() => setWarning(null), Math.max(0, warning.resetsAt * 1000 - Date.now()))
    return () => clearTimeout(timer)
  }, [warning])

  const resetTime = formatReset(warning?.resetsAt, lang)

  return (
    <footer className="statusbar">
      <span className="statusbar-counts">
        <Count dot="working still" label={t.statusbar.working(count('working'))} n={count('working')} />
        {count('waiting') > 0 ? (
          <button className="statusbar-linear statusbar-count" title={`${t.statusbar.nextWaiting(count('waiting'))} · ${nextWaitingShortcut}`} onClick={onNextWaiting}>
            <span className="dot waiting" /> <span className="num strong">{count('waiting')}</span> {t.statusbar.waitingShort} →
          </button>
        ) : (
          <Count dot="waiting" label={t.statusbar.waiting(0)} n={0} />
        )}
        {count('queued') > 0 && <Count dot="queued" label={t.statusbar.queued(count('queued'))} n={count('queued')} />}
        <Count dot="done" label={t.statusbar.done(count('done'))} n={count('done')} />
        {count('error', 'limited') > 0 && <Count dot="error" label={t.statusbar.stopped(count('error', 'limited'))} n={count('error', 'limited')} />}
      </span>
      <span className="statusbar-sep" />
      {current && (current.feature.branch || current.git) && <BranchPicker feature={current.feature} git={current.git} above />}
      <span className="statusbar-stats">
        {stats && (
          <>
            <span className="num">{stats.memoryMb} MB</span>
            {' · '}
            <span className="num">{stats.cpuPercent} % CPU</span>
          </>
        )}
      </span>
      <span className="statusbar-spacer" />
      {METERS.map(({ kind, type }) => {
        const w = windows.find((x) => limitWindow(x.limitType) === kind)
        if (!w) {
          return (
            <span key={type} className="credit-meter unknown" title={t.statusbar.creditUnknown(kind)} role="img" aria-label={t.statusbar.creditUnknown(kind)}>
              <span className="credit-label">{t.statusbar.meterLabel(kind)}</span>
              <span className="credit-bar">
                <span />
              </span>
              <span className="num">—</span>
            </span>
          )
        }
        const used = Math.min(1, Math.max(0, w.utilization))
        const level = used >= 0.95 ? ' critical' : used >= 0.8 ? ' high' : ''
        const reset = formatReset(w.resetsAt, lang)
        const text = t.statusbar.creditUsed(kind, Math.round(used * 100), reset)
        return (
          <span key={type} className={`credit-meter${level}`} title={text} role="img" aria-label={text}>
            <span className="credit-label">{t.statusbar.meterLabel(kind)}</span>
            <span className="credit-bar">
              <span style={{ width: `${used * 100}%` }} />
            </span>
            <span className="num strong">{Math.round(used * 100)}%</span>
            {reset && <span className={`credit-reset ${kind}`}>{t.statusbar.creditReset(reset)}</span>}
          </span>
        )
      })}
      {warning && <span className="statusbar-warning">{t.statusbar.usageNear(resetTime, warning.utilization, warning.limitType)}</span>}
      <button className="statusbar-linear" title={t.usage.title} onClick={onOpenUsage}>
        {t.statusbar.cost} <span className="num strong">{formatUsd(cost)}</span>
      </button>
      <span className="statusbar-right">
        {update ? (
          <button className="statusbar-update" onClick={onOpenUpdate}>
            {update.progress?.phase === 'downloading' || update.progress?.phase === 'preparing' ? (
              <>
                <progress
                  className="statusbar-update-progress"
                  value={downloadPercent(update.progress)}
                  max={downloadPercent(update.progress) === undefined ? undefined : 100}
                />
                {update.progress.phase === 'preparing' ? t.update.preparing : t.update.downloadingShort(downloadPercent(update.progress))}
              </>
            ) : update.progress?.phase === 'ready' ? (
              t.update.restartToUpdate
            ) : (
              t.update.available(update.version)
            )}
          </button>
        ) : (
          version && <span>v{version}</span>
        )}
      </span>
      {terminal && (
        <button
          className={`statusbar-linear${terminal.open ? ' strong' : ''}`}
          aria-pressed={terminal.open}
          title={t.feature.toggleTerminalHint}
          onClick={terminal.toggle}
        >
          {'>_'} {t.feature.terminal}
        </button>
      )}
      {/* The name alone: who is connected is in the tooltip and the dialog. */}
      <button
        className="statusbar-linear"
        title={linear.connected ? `Linear · ${linear.userName ?? t.statusbar.linearConnected}` : t.statusbar.connectLinear}
        onClick={onOpenLinear}
      >
        <span className={`dot ${linear.connected ? 'done' : ''}`} />
        Linear
      </button>
      <button
        className="statusbar-linear"
        title={sentry.connected ? `Sentry · ${sentry.orgName ?? sentry.org}` : t.statusbar.connectSentry}
        onClick={onOpenSentry}
      >
        <span className={`dot ${sentry.connected ? 'done' : ''}`} />
        Sentry
      </button>
    </footer>
  )
}

/** One status as its dot and count; the words are in the tooltip, as in the sidebar filters. */
function Count({ dot, label, n }: { dot: string; label: string; n: number }) {
  return (
    <span className={`statusbar-count${n ? '' : ' zero'}`} title={label} aria-label={label}>
      <span className={`dot ${dot}`} /> <span className="num">{n}</span>
    </span>
  )
}
