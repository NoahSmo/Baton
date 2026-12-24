import { useEffect, useState, type FormEvent } from 'react'
import { allTeams, issuePrompt, projectNames } from '../../shared/linear'
import {
  PERMISSION_MODES,
  type AgentEffort,
  type AgentModel,
  type Feature,
  type LinearIssue,
  type LinearProject,
  type PermissionMode,
  type Project,
  type PromptTemplate
} from '../../shared/types'
import { AttachButton, DraftAttachments } from './Attachments'
import { useT } from './i18n'
import { IssueStateFilter, matchesIssueFilter } from './IssueStateFilter'
import { loadLastSettings, saveLastSettings } from './lastSettings'
import { issuesOfProjects } from './linearIssues'
import { ModelPicker } from './ModelPicker'
import { EffortPicker } from './EffortPicker'
import { PresetPicker } from './PresetPicker'
import { TemplateChips } from './TemplatesDialog'
import { toMessageAttachments, useAttachments } from './useAttachments'
import { DialogClose } from './DialogClose'

interface Props {
  project: Project
  /** Repositories to choose from, when the issue does not point at one. */
  repositories?: Project[]
  linearConnected: boolean
  /** Issue to start from, when the dialog is opened from the Linear tab. */
  initialIssue?: LinearIssue
  /** Prompts offered in every project. */
  sharedTemplates: PromptTemplate[]
  onClose(): void
  onCreated(feature: Feature): void
}

export function NewFeatureDialog({
  project: initialProject,
  repositories = [],
  linearConnected,
  initialIssue,
  sharedTemplates,
  onClose,
  onCreated
}: Props) {
  const t = useT()
  const [project, setProject] = useState(initialProject)
  const [title, setTitle] = useState(initialIssue ? `${initialIssue.identifier} ${initialIssue.title}` : '')
  const [prompt, setPrompt] = useState(initialIssue ? issuePrompt(initialIssue) : '')
  const attachments = useAttachments()
  const [last] = useState(() => loadLastSettings(initialProject.id))
  const [mode, setMode] = useState<PermissionMode>(last.permissionMode)
  const [model, setModel] = useState<AgentModel>(last.model)
  const [effort, setEffort] = useState<AgentEffort | null>(last.effort)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [issues, setIssues] = useState<LinearIssue[] | null>(null)
  const [issuesError, setIssuesError] = useState('')
  const [issueFilter, setIssueFilter] = useState('')
  const [stateFilter, setStateFilter] = useState<string[]>([])
  const [issue, setIssue] = useState<LinearIssue | null>(initialIssue ?? null)
  const [linearProjects, setLinearProjects] = useState<LinearProject[]>([])
  const [newProjectId, setNewProjectId] = useState('')
  const [newTeamId, setNewTeamId] = useState('')
  const [creatingIssue, setCreatingIssue] = useState(false)

  const links = project.linearProjects
  const linkKey = links.map((l) => l.id).join()
  const hasLinks = links.length > 0

  useEffect(() => {
    // A repository linked to Linear projects starts its agents from their issues;
    // any other gets a title and a prompt written by hand.
    if (!linearConnected || !hasLinks) return
    let stale = false
    setIssues(null)
    setIssuesError('')
    issuesOfProjects(links).then(
      (list) => !stale && setIssues(list),
      (err) => !stale && setIssuesError(cleanError(err))
    )
    return () => {
      stale = true
    }
  }, [linearConnected, linkKey])

  // A new issue goes in one of the Linear projects the repository serves, or in none.
  useEffect(() => {
    if (!linearConnected) return
    let stale = false
    window.api.linearProjects().then(
      (list) => {
        if (stale) return
        setLinearProjects(list)
        const matching = list.filter((p) => links.some((l) => l.id === p.id))
        setNewProjectId((current) => (matching.some((p) => p.id === current) ? current : (matching[0]?.id ?? '')))
      },
      () => !stale && setLinearProjects([])
    )
    return () => {
      stale = true
    }
  }, [linearConnected, linkKey])

  const linkedProjects = linearProjects.filter((p) => links.some((l) => l.id === p.id))
  const newProject = linkedProjects.find((p) => p.id === newProjectId)
  const newTeams = newProject ? newProject.teams : allTeams(linearProjects)
  const newTeam = newTeams.find((tm) => tm.id === newTeamId) ?? newTeams[0]

  async function createIssue() {
    if (!newTeam || !title.trim() || creatingIssue) return
    setCreatingIssue(true)
    setError('')
    try {
      const created = await window.api.linearCreateIssue({
        title: title.trim(),
        description: prompt.trim(),
        teamId: newTeam.id,
        ...(newProject ? { projectId: newProject.id } : {})
      })
      setIssue(created)
      setTitle(`${created.identifier} ${created.title}`)
    } catch (err) {
      setError(cleanError(err))
    } finally {
      setCreatingIssue(false)
    }
  }

  function pickIssue(picked: LinearIssue) {
    setIssue(picked)
    setTitle(`${picked.identifier} ${picked.title}`)
    setPrompt(issuePrompt(picked))
  }

  const shownIssues = (issues ?? []).filter((i) => matchesIssueFilter(i, stateFilter, issueFilter))

  /** Another repository brings its own last settings, unless the ones shown were changed by hand. */
  function changeProject(next: Project) {
    const from = loadLastSettings(project.id)
    if (mode === from.permissionMode && model === from.model && effort === from.effort) {
      const to = loadLastSettings(next.id)
      setMode(to.permissionMode)
      setModel(to.model)
      setEffort(to.effort)
    }
    setProject(next)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (!title.trim() || busy) return
    setBusy(true)
    setError('')
    try {
      const input = {
        projectId: project.id,
        title,
        prompt,
        attachments: toMessageAttachments(attachments.drafts),
        permissionMode: mode,
        agentModel: model,
        agentEffort: effort,
        ...(issue ? { linearIssue: issue } : {})
      }
      const created = await window.api.createFeature(input)
      saveLastSettings(project.id, { model, effort, permissionMode: mode })
      onCreated(created)
    } catch (err) {
      setError(cleanError(err))
      setBusy(false)
    }
  }

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="dialog" onSubmit={submit}>
        <DialogClose onClose={onClose} />
        <h2>
          {t.newFeature.title} <span className="dialog-context">{t.newFeature.inProject(project.name)}</span>
        </h2>

        {repositories.length > 1 && (
          <>
            <label htmlFor="nf-repo">{t.linearView.repository}</label>
            <select
              id="nf-repo"
              value={project.id}
              onChange={(e) => changeProject(repositories.find((p) => p.id === e.target.value) ?? project)}
            >
              {repositories.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name}
                </option>
              ))}
            </select>
          </>
        )}

        {linearConnected && (hasLinks || issue) && (
          <>
            <label className="issue-source">{hasLinks ? t.newFeature.issueOf(projectNames(links)) : t.newFeature.linearIssue}</label>
            {issue ? (
              <div className="issue-picked">
                <span className="issue-id">{issue.identifier}</span>
                <span className="issue-title">{issue.title}</span>
                <button type="button" onClick={() => setIssue(null)}>
                  {t.newFeature.unlink}
                </button>
              </div>
            ) : issuesError ? (
              <p className="form-error" role="alert">{issuesError}</p>
            ) : !issues ? (
              <p className="hint">{t.newFeature.loadingIssues}</p>
            ) : (
              <>
                <input
                  value={issueFilter}
                  onChange={(e) => setIssueFilter(e.target.value)}
                  placeholder={t.newFeature.filterIssues}
                />
                <IssueStateFilter issues={issues} selected={stateFilter} onChange={setStateFilter} />
                <div className="issue-list">
                  {shownIssues.map((i) => (
                    <button type="button" key={i.id} className="issue-row" onClick={() => pickIssue(i)}>
                      <span className="issue-id">{i.identifier}</span>
                      <span className="issue-title">{i.title}</span>
                      <span className="issue-state">{i.stateName}</span>
                    </button>
                  ))}
                  {!shownIssues.length && hasLinks && (
                    <p className="hint">{t.newFeature.noIssueIn(projectNames(links))}</p>
                  )}
                </div>
              </>
            )}
          </>
        )}

        {linearConnected && !issue && linearProjects.length > 0 && (
          <div className="issue-create">
            <p className="hint">{t.newFeature.newIssue}</p>
            {linkedProjects.length > 0 && (
              <select
                aria-label={t.newFeature.newIssueProject}
                value={newProject?.id ?? ''}
                onChange={(e) => setNewProjectId(e.target.value)}
              >
                <option value="">{t.linearView.newIssueNoProject}</option>
                {linkedProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            {newTeams.length > 1 && (
              <select
                aria-label={t.newFeature.newIssueTeam}
                value={newTeam?.id}
                onChange={(e) => setNewTeamId(e.target.value)}
              >
                {newTeams.map((tm) => (
                  <option key={tm.id} value={tm.id}>
                    {tm.name}
                  </option>
                ))}
              </select>
            )}
            {!newTeam && <p className="hint">{t.newFeature.newIssueNoTeam}</p>}
            <button type="button" disabled={!title.trim() || !newTeam || creatingIssue} onClick={createIssue}>
              {creatingIssue ? t.newFeature.newIssueCreating : t.newFeature.newIssueCreate}
            </button>
          </div>
        )}

        <label htmlFor="nf-title">{t.newFeature.titleLabel}</label>
        <input
          id="nf-title"
          autoFocus
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={t.newFeature.titlePlaceholder}
        />

        <label htmlFor="nf-prompt">{t.newFeature.promptLabel}</label>
        <TemplateChips
          templates={[...project.templates, ...sharedTemplates]}
          onPick={(text) => setPrompt((current) => (current.trim() ? `${current.trimEnd()}\n${text}` : text))}
        />
        <textarea
          id="nf-prompt"
          rows={6}
          value={prompt}
          onChange={(e) => setPrompt(e.target.value)}
          onPaste={attachments.onPaste}
          onDragOver={attachments.onDragOver}
          onDrop={attachments.onDrop}
          placeholder={t.newFeature.promptPlaceholder}
        />
        <div className="dialog-attach">
          <AttachButton onPick={(files) => void attachments.add(files)} />
          <DraftAttachments drafts={attachments.drafts} rejected={attachments.rejected} onRemove={attachments.remove} />
        </div>

        <label>{t.presets.label}</label>
        <PresetPicker
          model={model}
          effort={effort}
          mode={mode}
          onPick={(preset) => {
            setModel(preset.model)
            setEffort(preset.effort)
            setMode(preset.permissionMode)
          }}
        />

        <details className="dialog-disclosure">
          <summary>
            <span>{t.newFeature.agentSettings}</span>
            <span className="disclosure-state">
              {t.models[model].label} · {t.efforts[effort ?? 'default'].label} · {t.modes[mode].label}
            </span>
          </summary>
          <label>{t.newFeature.permissions}</label>
          <div className="modes">
            {PERMISSION_MODES.map((m) => (
              <button
                type="button"
                key={m}
                className={`mode${mode === m ? ' selected' : ''}`}
                onClick={() => setMode(m)}
                title={t.modes[m].hint}
              >
                {t.modes[m].label}
              </button>
            ))}
          </div>
          <p className="hint">{t.modes[mode].hint}</p>

          <label>{t.newFeature.model}</label>
          <div>
            <ModelPicker value={model} onChange={setModel} />
          </div>
          <p className="hint">{t.models[model].hint}</p>

          <label>{t.newFeature.effort}</label>
          <div>
            <EffortPicker value={effort} onChange={setEffort} />
          </div>
          <p className="hint">{t.efforts[effort ?? 'default'].hint}</p>
        </details>

        {error && <p className="form-error" role="alert">{error}</p>}

        <div className="dialog-actions">
          <button type="button" onClick={onClose}>
            {t.common.cancel}
          </button>
          <button type="submit" className="primary" disabled={!title.trim() || busy}>
            {busy ? t.newFeature.creating : t.newFeature.create}
          </button>
        </div>
      </form>
    </div>
  )
}

/** Strips the "Error invoking remote method …: Error:" prefix Electron adds to IPC failures. */
export function cleanError(err: unknown): string {
  const message = err instanceof Error ? err.message : String(err)
  return message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
}
