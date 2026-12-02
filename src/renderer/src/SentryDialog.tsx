import { useEffect, useState, type FormEvent } from 'react'
import { parseSentryTarget } from '../../shared/sentry'
import { timeAgo } from '../../shared/time'
import {
  type CrashReportingSettings,
  type Feature,
  type LinearStatus,
  type Project,
  type SentryIssue,
  type SentryProject,
  type SentryStatus
} from '../../shared/types'
import { useLang, useT } from './i18n'
import { IntegrationHeader } from './IntegrationHeader'
import { cleanError } from './NewFeatureDialog'
import { DialogClose } from './DialogClose'
import { SentryLaunch } from './SentryLaunch'

interface Props {
  status: SentryStatus
  linear: LinearStatus
  projects: Project[]
  /** Repository the launch starts in until another is picked. */
  current?: Project
  onChange(status: SentryStatus): void
  onLaunched(feature: Feature): void
  onClose(): void
}

/** Opt-in crash reports about Guru itself: unrelated to the organisation connected above. */
function CrashReporting() {
  const t = useT()
  const [settings, setSettings] = useState<CrashReportingSettings | null>(null)
  const [saved, setSaved] = useState(false)

  useEffect(() => {
    void window.api.getCrashReporting().then(setSettings)
  }, [])

  function save(next: CrashReportingSettings) {
    setSettings(next)
    setSaved(false)
    void window.api.setCrashReporting(next).then(() => setSaved(true))
  }

  if (!settings) return null
  return (
    <details className="dialog-disclosure">
      <summary>
        <span>{t.sentry.crashTitle}</span>
        <span className={`disclosure-state${settings.enabled ? ' on' : ''}`}>
          {settings.enabled ? t.sentry.crashOn : t.sentry.crashOff}
        </span>
      </summary>
      <label className="settings-row">
        <span>{t.sentry.crashEnabled}</span>
        <input
          type="checkbox"
          className="switch"
          role="switch"
          checked={settings.enabled}
          onChange={(e) => save({ ...settings, enabled: e.target.checked })}
        />
      </label>
      {settings.enabled && (
        <>
          <label htmlFor="crash-dsn">{t.sentry.crashDsn}</label>
          <input
            id="crash-dsn"
            value={settings.dsn}
            onChange={(e) => setSettings({ ...settings, dsn: e.target.value })}
            onBlur={() => save(settings)}
            placeholder="https://…@o0.ingest.sentry.io/0"
          />
        </>
      )}
      <p className="hint" role="status">
        {saved ? t.sentry.crashSaved : t.sentry.crashHint}
      </p>
    </details>
  )
}

export function SentryDialog({ status, linear, projects, current, onChange, onLaunched, onClose }: Props) {
  const t = useT()
  const lang = useLang()
  const [org, setOrg] = useState('')
  const [token, setToken] = useState('')
  const [host, setHost] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const [sentryProjects, setSentryProjects] = useState<SentryProject[]>([])
  const [projectId, setProjectId] = useState('')
  const [issues, setIssues] = useState<SentryIssue[] | null>(null)
  const [picked, setPicked] = useState<SentryIssue | null>(null)

  useEffect(() => {
    if (!status.connected) return
    void window.api.sentryProjects().then(setSentryProjects, () => setSentryProjects([]))
  }, [status.connected])

  useEffect(() => {
    if (!status.connected) return
    let stale = false
    setIssues(null)
    setPicked(null)
    setError('')
    window.api.sentryIssues(projectId || undefined).then(
      (list) => !stale && setIssues(list),
      (err) => {
        if (stale) return
        setIssues([])
        setError(cleanError(err))
      }
    )
    return () => {
      stale = true
    }
  }, [status.connected, projectId])

  async function connect(e: FormEvent) {
    e.preventDefault()
    if (!org.trim() || !token.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      onChange(await window.api.sentryConnect({ org, token, host }))
      setToken('')
    } catch (err) {
      setError(cleanError(err))
    } finally {
      setBusy(false)
    }
  }

  async function disconnect() {
    await window.api.sentryDisconnect()
    onChange({ connected: false })
  }

  const slug = parseSentryTarget(org).org
  const tokenPage = `https://${slug ? `${slug}.` : ''}sentry.io/settings/account/api/auth-tokens/`

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className={`dialog integration-dialog${status.connected ? ' wide' : ''}`} onSubmit={connect}>
        <DialogClose onClose={onClose} />
        <IntegrationHeader
          icon="sentry"
          title={t.sentry.title}
          connected={status.connected}
          status={status.connected ? t.sentry.connectedAs(status.orgName ?? status.org ?? '') : t.sentry.notConnected}
        />
        {status.connected ? (
          <>
            <div className="sentry-toolbar">
              <select aria-label={t.sentry.project} value={projectId} onChange={(e) => setProjectId(e.target.value)}>
                <option value="">{t.sentry.allProjects}</option>
                {sentryProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
              {issues && <span className="hint">{t.sentry.unresolved(issues.length)}</span>}
            </div>
            <div className="sentry-issues" aria-busy={!issues}>
              {!issues ? (
                <p className="hint sentry-empty">{t.sentry.loading}</p>
              ) : !issues.length && !error ? (
                <p className="hint sentry-empty">{t.sentry.noIssues}</p>
              ) : (
                issues.map((i) => {
                  const open = picked?.id === i.id
                  return (
                    <div key={i.id} className={`sentry-issue${open ? ' open' : ''}`} data-level={i.level}>
                      <button
                        type="button"
                        className="sentry-issue-row"
                        aria-expanded={open}
                        onClick={() => setPicked(open ? null : i)}
                      >
                        <span className="sentry-level">{i.level}</span>
                        <span className="sentry-issue-main">
                          <span className="sentry-issue-title">{i.title}</span>
                          <span className="sentry-issue-culprit">
                            {i.shortId}
                            {i.culprit && ` · ${i.culprit}`}
                          </span>
                        </span>
                        <span className="sentry-issue-meta">
                          <span>{t.sentry.events(i.count, i.userCount)}</span>
                          <span>{t.sentry.seen(timeAgo(i.lastSeen, lang))}</span>
                        </span>
                      </button>
                      {open && (
                        <SentryLaunch
                          issue={i}
                          linear={linear}
                          projects={projects}
                          defaultProjectId={current?.id}
                          onLaunched={onLaunched}
                        />
                      )}
                    </div>
                  )
                })
              )}
            </div>
            {error && <p className="form-error" role="alert">{error}</p>}
            <CrashReporting />
            <div className="dialog-actions">
              <button type="button" className="danger" onClick={disconnect}>
                {t.sentry.disconnect}
              </button>
              <span className="dialog-actions-gap" />
              <button type="button" className="primary" onClick={onClose}>
                {t.sentry.done}
              </button>
            </div>
          </>
        ) : (
          <>
            <label htmlFor="sentry-org">{t.sentry.orgLabel}</label>
            <input id="sentry-org" autoFocus value={org} onChange={(e) => setOrg(e.target.value)} placeholder="my-org" />
            <p className="hint">{t.sentry.orgHint}</p>
            <div className="field-head">
              <label htmlFor="sentry-token">{t.sentry.tokenLabel}</label>
              <a href={tokenPage} target="_blank" rel="noreferrer">
                {t.sentry.tokenHelp}
              </a>
            </div>
            <input
              id="sentry-token"
              type="password"
              autoComplete="off"
              value={token}
              onChange={(e) => setToken(e.target.value)}
              placeholder="sntryu_…"
            />
            <p className="hint">{t.sentry.tokenHint}</p>
            <details className="dialog-disclosure" open={Boolean(host)}>
              <summary>
                <span>{t.sentry.selfHosted}</span>
              </summary>
              <label htmlFor="sentry-host">{t.sentry.hostLabel}</label>
              <input id="sentry-host" value={host} onChange={(e) => setHost(e.target.value)} placeholder="https://sentry.example.com" />
            </details>
            {error && <p className="form-error" role="alert">{error}</p>}
            <CrashReporting />
            <div className="dialog-actions">
              <button type="button" onClick={onClose}>
                {t.common.cancel}
              </button>
              <button type="submit" className="primary" disabled={!org.trim() || !token.trim() || busy}>
                {busy ? t.sentry.checking : t.sentry.connect}
              </button>
            </div>
          </>
        )}
      </form>
    </div>
  )
}
