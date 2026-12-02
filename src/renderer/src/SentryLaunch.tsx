import { useEffect, useState } from 'react'
import { sentryPrompt } from '../../shared/sentry'
import { DEFAULT_AGENT_MODEL, type Feature, type LinearProject, type LinearStatus, type Project, type SentryIssue } from '../../shared/types'
import { useT } from './i18n'
import { cleanError } from './NewFeatureDialog'

interface Props {
  issue: SentryIssue
  linear: LinearStatus
  projects: Project[]
  /** Repository the launch starts in until another is picked. */
  defaultProjectId?: string | null
  onLaunched(feature: Feature): void
}

/** Starts an agent from a Sentry issue, after filing it in Linear when asked to. Unfolds under the issue it is for. */
export function SentryLaunch({ issue, linear, projects, defaultProjectId, onLaunched }: Props) {
  const t = useT()
  const [repoId, setRepoId] = useState(
    projects.some((p) => p.id === defaultProjectId) ? defaultProjectId! : (projects[0]?.id ?? '')
  )
  const [linearProjects, setLinearProjects] = useState<LinearProject[]>([])
  const [withLinear, setWithLinear] = useState(false)
  const [linearProjectId, setLinearProjectId] = useState('')
  const [teamId, setTeamId] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    if (!linear.connected) return
    void window.api.linearProjects().then(setLinearProjects, () => setLinearProjects([]))
  }, [linear.connected])

  const repo = projects.find((p) => p.id === repoId)
  // Only the Linear projects the repository serves can take its issues.
  const links = new Set((repo?.linearProjects ?? []).map((l) => l.id))
  const candidates = linearProjects.filter((p) => links.has(p.id))
  const linearProject = candidates.find((p) => p.id === linearProjectId) ?? candidates[0]
  const team = linearProject?.teams.find((tm) => tm.id === teamId) ?? linearProject?.teams[0]
  const fileInLinear = withLinear && Boolean(team)

  async function launch() {
    if (!repo || busy) return
    setBusy(true)
    setError('')
    try {
      // The stack trace is a bonus: an issue without a readable event still gives a prompt.
      const details = await window.api.sentryEventDetails(issue.id).catch(() => null)
      const prompt = sentryPrompt(issue, details)
      const title = `${issue.shortId} ${issue.title}`
      const linearIssue =
        fileInLinear && team
          ? await window.api.linearCreateIssue({ title, description: prompt, teamId: team.id, projectId: linearProject?.id })
          : undefined
      onLaunched(
        await window.api.createFeature({
          projectId: repo.id,
          title: linearIssue ? `${linearIssue.identifier} ${linearIssue.title}` : title,
          prompt,
          permissionMode: 'default',
          agentModel: DEFAULT_AGENT_MODEL,
          ...(linearIssue ? { linearIssue } : {})
        })
      )
    } catch (err) {
      setError(cleanError(err))
      setBusy(false)
    }
  }

  return (
    <div className="sentry-launch">
      <div className="sentry-launch-fields">
        <label htmlFor={`sentry-repo-${issue.id}`}>{t.sentry.repository}</label>
        <select id={`sentry-repo-${issue.id}`} value={repoId} onChange={(e) => setRepoId(e.target.value)}>
          {projects.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
        {linear.connected && (
          <>
            <label className="settings-row">
              <span>{t.sentry.linearIssue}</span>
              <input
                type="checkbox"
                className="switch"
                role="switch"
                checked={withLinear && candidates.length > 0}
                disabled={!candidates.length}
                onChange={(e) => setWithLinear(e.target.checked)}
              />
            </label>
            {!candidates.length && <p className="hint">{t.sentry.linearNone}</p>}
            {withLinear && candidates.length > 1 && (
              <select aria-label={t.sentry.linearProject} value={linearProject?.id} onChange={(e) => setLinearProjectId(e.target.value)}>
                {candidates.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            {withLinear && (linearProject?.teams.length ?? 0) > 1 && (
              <select aria-label={t.sentry.linearTeam} value={team?.id} onChange={(e) => setTeamId(e.target.value)}>
                {linearProject?.teams.map((tm) => (
                  <option key={tm.id} value={tm.id}>
                    {tm.name}
                  </option>
                ))}
              </select>
            )}
          </>
        )}
      </div>
      {error && <p className="form-error" role="alert">{error}</p>}
      <div className="sentry-launch-actions">
        <a href={issue.permalink} target="_blank" rel="noreferrer">
          {t.sentry.open}
        </a>
        <button type="button" className="primary" disabled={busy || !repo} onClick={launch}>
          {busy ? t.sentry.launching : fileInLinear ? t.sentry.launchWithLinear : t.sentry.launch}
        </button>
      </div>
    </div>
  )
}
