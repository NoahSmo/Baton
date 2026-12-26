import { getSessionMessages, listSessions } from '@anthropic-ai/claude-agent-sdk'
import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import type { Dict } from '../shared/i18n'
import { needsAttention, nextStatus, slugify } from '../shared/status'
import type { SlashCommandInfo } from '../shared/slashCommands'
import {
  DEFAULT_AGENT_EFFORT,
  DEFAULT_AGENT_MODEL,
  DEFAULT_QA,
  type AgentEffort,
  type AgentModel,
  type QaConfig,
  type AppState,
  type CreateFeatureInput,
  type Feature,
  type GitBranch,
  type GitChange,
  type GitStatus,
  type AgentTurn,
  type CommitAction,
  type HandoffDraft,
  type ImageInput,
  type LaunchCommand,
  type LinearIssue,
  type MessageAttachments,
  type PermissionDecision,
  type PermissionMode,
  type Project,
  type ProjectInput,
  type ProjectPatch,
  type PromptTemplate,
  type ConflictCheck,
  type ConflictEdit,
  type ConflictResolution,
  type MergeMethod,
  type PullRequestDraft,
  type PullRequestStatus,
  type RepoInfo,
  type StoredEvent,
  type TrashEntry,
  type TurnCost,
  type UiEvent,
  type UsageWarning,
  type UsageWindow,
  type BackgroundTask,
  worksInPlace
} from '../shared/types'
import { DEFAULT_ACCOUNT, isLoginError, projectAccountKeys } from '../shared/accounts'
import { parseAgentSettings } from '../shared/agentSettings'
import { pullRequestEvent, type PullRequestEvent } from '../shared/pullRequest'
import type { AgentTask } from '../shared/splitWork'
import { sanitizeTemplates } from '../shared/templates'
import { AgentSession, type AgentOutput } from './agent'
import { removeAttachments, saveFiles, saveImages, withFiles } from './attachments'
import { sessionEvents } from './cliImport'
import { accountKeys, accountName, configDirOf, copySession, getActiveKey } from './claudeAccount'
import { conversationText } from './handoff'
import { abortMerge, checkConflicts, finishMerge, mergeUpstream, resolveConflicts } from './conflicts'
import { changesSince, commitChanges, commitOp, gitStatus, hasLanded, isPushed, lastGitActivity, listBranches, pull, push, snapshotTree, strayWorktrees, switchBranch } from './git'
import type { LinearClient } from './linear'
import type { ContextSnapshot } from '../shared/context'
import { baseBranch, createPullRequest, failedChecks, mergePullRequest, pullRequestStatus } from './pullRequest'
import type { Store } from './store'
import { applyChanges, captureChanges, discardTrash, listTrash, readMeta, saveToTrash } from './trash'
import { addWorktreeOnBranch, createWorktree, fetchRemotes, git, removeWorktree, repoState, type Worktree } from './worktree'

/** A merge is often followed by a last word with the agent: a feature just touched is left alone. */
const MERGED_GRACE_MS = 60 * 60 * 1000

/** The prompt cache lives an hour: past that, the next request pays for the whole conversation again. */
const CACHE_TTL_MS = 60 * 60 * 1000

/** Below this, a summary would cost about as much as it saves. */
const COMPACT_MIN_TOKENS = 60_000

/** How long to hold back when the limit refuses a request without saying when it resets. */
const UNKNOWN_RESET_MS = 5 * 60 * 1000

/** Timers stand still while the computer sleeps: the clock is checked at least this often. */
const LIMIT_CHECK_MS = 30_000

/** A message held back until an agent slot frees up. */
interface PendingMessage {
  text: string
  images: ImageInput[]
  /** When the agent last did anything, to tell at dispatch time whether its cache is gone. */
  idleSince: number | null
}

/** The renderer downsizes avatars to a small PNG; anything else, or anything bulky, is dropped. */
const MAX_IMAGE_CHARS = 200_000
const sanitizeImage = (image: string | null | undefined): string | null =>
  image && image.startsWith('data:image/png;base64,') && image.length <= MAX_IMAGE_CHARS ? image : null

/** How long a pull request with nothing going on is left alone between two looks. */
const PR_QUIET_MS = 5 * 60 * 1000

const isActive = (f: Feature) => f.status === 'working' || f.status === 'waiting'

export interface ManagerSink {
  event(ev: StoredEvent): void
  feature(feature: Feature): void
  featureRemoved(featureId: string): void
  projectRemoved(projectId: string): void
  stream(featureId: string, text: string): void
  backgroundTasks(featureId: string, tasks: BackgroundTask[]): void
  /** Called when a feature moves to a status worth notifying about. */
  attention(feature: Feature): void
  /** Checks of a feature's pull request failed, or nothing stands in the way of its merge any more. */
  pullRequest(feature: Feature, event: PullRequestEvent): void
  /** A usage window is nearly used up (called once per window), or null once the limit lifted. */
  usageWarning(warning: UsageWarning | null): void
  /** What the agents last reported of each usage window; empty once the limit lifted. */
  usageWindows(windows: UsageWindow[]): void
  /** A turn ended: what the account has used has moved. */
  usageSpent(): void
  /** The usage limit reset: these agents were stopped by it and may need a thread to carry on. */
  limitLifted(stopped: Feature[]): void
}

export class Manager {
  private sessions = new Map<string, AgentSession>()
  /** Messages of agents waiting for a slot, oldest agent first. */
  private queue = new Map<string, PendingMessage[]>()
  private warnedWindows = new Set<string>()
  private windows = new Map<string, UsageWindow>()
  /**
   * Accounts whose usage limit refuses requests, with the epoch milliseconds it lasts until: agents
   * move to another account, or queue behind it when none is left. `type` is the usage window that
   * refused the last request, so an unrelated one allowing requests does not lift it.
   */
  private limits = new Map<string, { until: number; type: string | undefined; timer: ReturnType<typeof setTimeout> }>()
  /** Pull request of each agent as last seen, and when it was looked at. */
  private pullRequests = new Map<string, { status?: PullRequestStatus; at: number }>()
  private refreshingPullRequests = false
  /** What the running turn of each agent was sent, to send again under another account if its own runs out. */
  private inflight = new Map<string, PendingMessage[]>()
  /** Sessions replaced by one under another account: whatever they still say is stale. */
  private retired = new WeakSet<AgentSession>()

  constructor(
    private readonly store: Store,
    private readonly worktreesRoot: string,
    /** Images sent to the agents, one folder per feature. */
    private readonly attachmentsRoot: string,
    /** Uncommitted work of removed features, kept for a few days. */
    private readonly trashRoot: string,
    private readonly linear: LinearClient,
    /** Messages in the language currently selected in the app. */
    private readonly t: () => Dict,
    /** Agents allowed to run a turn at once; 0 for no limit. */
    private readonly maxRunning: () => number,
    private readonly sink: ManagerSink
  ) {
    // No agent process survives an app restart: anything left mid-turn is idle now.
    for (const f of store.listFeatures()) {
      if (isActive(f) || f.status === 'queued') {
        // Nobody is left to receive an answer to the questions that turn was asking.
        for (const requestId of this.openPermissionRequests(f.id)) {
          this.record(f.id, { kind: 'permission_resolved', requestId, behavior: 'deny' })
        }
        this.record(f.id, { kind: 'notice', notice: { code: 'app_closed' } })
        this.patch(f.id, { status: 'idle' })
      } else if (f.status === 'limited') {
        // The limit may have lifted while the app was closed; if not, keep waiting it out.
        if (f.limitResetsAt && f.limitResetsAt * 1000 > Date.now()) this.limitAccount(f.accountId ?? DEFAULT_ACCOUNT, f.limitResetsAt * 1000)
        else this.patch(f.id, { status: 'idle', limitResetsAt: null })
      }
    }
  }

  getState(): AppState {
    return { projects: this.store.listProjects(), features: this.store.listFeatures().map((f) => this.view(f)) }
  }

  /** A feature as the interface shows it: with its place in the queue, which the store does not know. */
  private view(feature: Feature): Feature {
    const place = [...this.queue.keys()].indexOf(feature.id)
    return { ...feature, queuePosition: place === -1 ? null : place + 1, pr: this.pullRequests.get(feature.id)?.status }
  }

  /** The queue changed: every queued agent may have a new place. */
  private republishQueue(): void {
    for (const id of this.queue.keys()) {
      const feature = this.store.getFeature(id)
      if (feature) this.sink.feature(this.view(feature))
    }
  }

  setPinned(featureId: string, pinned: boolean): void {
    this.mustGet(featureId)
    this.patch(featureId, { pinned })
  }

  /**
   * Archives an agent, or brings it back. With `removeWorktreeOnArchive` the worktree goes
   * too, its uncommitted work set aside; it is made again, work included, on unarchiving.
   */
  async setArchived(featureId: string, archived: boolean): Promise<void> {
    const feature = this.mustGet(featureId)
    const project = this.store.getProject(feature.projectId)
    if (!project || worksInPlace(feature, project)) return this.patch(featureId, { archived })
    if (!archived) {
      // Only a worktree this app removed on archiving is made again.
      if (existsSync(feature.worktreePath) || !existsSync(this.shelfDir(featureId))) return this.patch(featureId, { archived })
      const worktreePath = await this.restoreWorktree(feature, project)
      return this.patch(featureId, { archived, worktreePath })
    }
    this.patch(featureId, { archived })
    // An agent mid-turn still needs its worktree.
    const idle = feature.status !== 'working' && feature.status !== 'waiting'
    if (this.removeWorktreeOnArchive && idle && existsSync(feature.worktreePath)) {
      await this.shelveWorktree(feature, project).catch(() => {
        // Left as it was: an archived agent with its worktree is what the setting is off.
      })
    }
  }

  /** Whether archiving an agent removes its worktree. */
  removeWorktreeOnArchive = false

  private shelfDir(featureId: string): string {
    return join(dirname(this.trashRoot), 'archive', featureId)
  }

  /** Removes a worktree, keeping its uncommitted work and the commit it was at. */
  private async shelveWorktree(feature: Feature, project: Project): Promise<void> {
    const dir = this.shelfDir(feature.id)
    await rm(dir, { recursive: true, force: true })
    await mkdir(dir, { recursive: true })
    const head = await git(feature.worktreePath, 'rev-parse', 'HEAD').catch(() => '')
    await captureChanges(feature.worktreePath, dir)
    await writeFile(join(dir, 'head'), head)
    this.sessions.get(feature.id)?.close()
    this.sessions.delete(feature.id)
    await removeWorktree(project.path, feature.worktreePath)
  }

  /** Makes the worktree of an archived agent again, on its branch, with the work it held. */
  private async restoreWorktree(feature: Feature, project: Project): Promise<string> {
    const dir = this.shelfDir(feature.id)
    const head = await readFile(join(dir, 'head'), 'utf8').catch(() => '')
    const worktree = await addWorktreeOnBranch(project.path, this.projectWorktrees(project), slugify(feature.title), feature.branch, head || 'HEAD')
    await applyChanges(dir, worktree.path).catch(() => {})
    await rm(dir, { recursive: true, force: true })
    return worktree.path
  }

  /** Puts a queued agent first in line. */
  promoteQueued(featureId: string): void {
    const messages = this.queue.get(featureId)
    if (!messages) return
    const rest = [...this.queue].filter(([id]) => id !== featureId)
    this.queue = new Map([[featureId, messages], ...rest])
    this.republishQueue()
  }

  turnCosts(): TurnCost[] {
    return this.store.listTurnCosts()
  }

  async inspectFolder(path: string): Promise<RepoInfo> {
    return {
      path,
      name: basename(path),
      ...(await repoState(path)),
      existingProjectId: this.store.getProjectByPath(path)?.id ?? null
    }
  }

  async createProject(input: ProjectInput): Promise<Project> {
    if (this.store.getProjectByPath(input.path)) throw new Error(this.t().errors.folderTaken)
    const { isGit } = await repoState(input.path)
    const project: Project = {
      id: randomUUID(),
      name: input.name.trim() || basename(input.path),
      path: input.path,
      color: input.color,
      image: sanitizeImage(input.image),
      linearProjects: input.linearProjects,
      linearLabels: [],
      commands: [],
      templates: [],
      worktrees: isGit && input.worktrees,
      pullBranch: isGit ? (input.pullBranch ?? null) : null,
      accountIds: input.accountIds ?? [],
      connectors: input.connectors ?? true,
      qa: DEFAULT_QA
    }
    this.store.insertProject(project)
    return project
  }

  async updateProject(projectId: string, patch: ProjectPatch): Promise<Project> {
    const project = this.store.getProject(projectId)
    if (!project) throw new Error(this.t().errors.unknownProject)
    const updated: Project = {
      ...project,
      name: patch.name.trim() || project.name,
      color: patch.color,
      image: sanitizeImage(patch.image),
      linearProjects: patch.linearProjects,
      linearLabels: [],
      worktrees: patch.worktrees && (await repoState(project.path)).isGit,
      pullBranch: patch.pullBranch ?? null,
      accountIds: patch.accountIds ?? [],
      connectors: patch.connectors ?? project.connectors
    }
    this.store.updateProject(updated)
    // A Linear project has one main repository: the others lose the flag.
    const main = new Set(updated.linearProjects.filter((l) => l.primary).map((l) => l.id))
    for (const other of this.store.listProjects()) {
      if (other.id === updated.id || !other.linearProjects.some((l) => l.primary && main.has(l.id))) continue
      this.store.updateProject({ ...other, linearProjects: other.linearProjects.map((l) => (main.has(l.id) ? { ...l, primary: false } : l)) })
    }
    return updated
  }

  setProjectCommands(projectId: string, commands: LaunchCommand[]): Project {
    const project = this.store.getProject(projectId)
    if (!project) throw new Error(this.t().errors.unknownProject)
    const updated: Project = {
      ...project,
      commands: commands
        .map((c) => ({ id: c.id || randomUUID(), name: c.name.trim(), command: c.command.trim() }))
        .filter((c) => c.command)
    }
    this.store.updateProject(updated)
    return updated
  }

  setProjectQa(projectId: string, qa: QaConfig): Project {
    const project = this.store.getProject(projectId)
    if (!project) throw new Error(this.t().errors.unknownProject)
    const command = qa.command.trim()
    // Tests with nothing to run cannot be on.
    const updated: Project = { ...project, qa: { enabled: qa.enabled && Boolean(command), command } }
    this.store.updateProject(updated)
    return updated
  }

  setProjectTemplates(projectId: string, templates: PromptTemplate[]): Project {
    const project = this.store.getProject(projectId)
    if (!project) throw new Error(this.t().errors.unknownProject)
    const updated: Project = {
      ...project,
      templates: sanitizeTemplates(templates)
    }
    this.store.updateProject(updated)
    return updated
  }

  /** Forgets a project. Nothing on disk is touched, which is why its features must be gone first. */
  removeProject(projectId: string): void {
    if (this.store.listFeatures().some((f) => f.projectId === projectId)) {
      throw new Error(this.t().errors.projectHasFeatures)
    }
    this.store.deleteProject(projectId)
    this.sink.projectRemoved(projectId)
  }

  renameFeature(featureId: string, title: string): void {
    this.mustGet(featureId)
    if (!title.trim()) throw new Error(this.t().errors.needTitle)
    this.patch(featureId, { title: title.trim() })
  }

  /** Ties an agent to an issue after the fact, or unties it. The branch keeps its name. */
  linkIssue(featureId: string, issue: LinearIssue | null): void {
    const feature = this.mustGet(featureId)
    this.patch(featureId, {
      linear: issue ? { issueId: issue.id, identifier: issue.identifier, url: issue.url } : null
    })
    // An agent already at work means the issue has started; otherwise its first message says so.
    if (issue && feature.sessionId) void this.startLinearIssue(this.mustGet(featureId))
  }

  /** Takes effect at once, in the middle of a turn included. */
  async setPermissionMode(featureId: string, mode: PermissionMode): Promise<void> {
    this.mustGet(featureId)
    this.patch(featureId, { permissionMode: mode })
    await this.sessions.get(featureId)?.setPermissionMode(mode)
  }

  /** Takes effect from the agent's next request. */
  async setAgentModel(featureId: string, model: AgentModel): Promise<void> {
    this.mustGet(featureId)
    this.patch(featureId, { agentModel: model })
    await this.sessions.get(featureId)?.setModel(model)
  }

  /** Slash commands the agent's process offers; null while it is not running. */
  async slashCommands(featureId: string): Promise<SlashCommandInfo[] | null> {
    this.mustGet(featureId)
    return (await this.sessions.get(featureId)?.commands()) ?? null
  }

  /**
   * The agent's context window by category: asked of its process when it runs, and kept;
   * otherwise the breakdown kept from its last turn. Null when there never was one.
   */
  async contextUsage(featureId: string): Promise<ContextSnapshot | null> {
    this.mustGet(featureId)
    const usage = await this.sessions.get(featureId)?.contextUsage().catch(() => null)
    if (usage) {
      const at = Date.now()
      this.store.setContextUsage(featureId, { usage, at })
      return { usage, at, live: true }
    }
    const kept = this.store.getContextUsage(featureId)
    return kept && { ...kept, live: false }
  }

  /** Takes effect from the agent's next request. */
  async setAgentEffort(featureId: string, effort: AgentEffort | null): Promise<void> {
    this.mustGet(featureId)
    this.patch(featureId, { agentEffort: effort })
    await this.sessions.get(featureId)?.setEffort(effort)
  }

  /** Folder a terminal or the editor works in. */
  featureRoot(featureId: string): string {
    return this.mustGet(featureId).worktreePath
  }

  /** Branch the project's agents start from, which their work goes back to; null for the repository's default. */
  pullBranchOf(featureId: string): string | null {
    return this.store.getProject(this.mustGet(featureId).projectId)?.pullBranch ?? null
  }

  /** The branch is read back each time: the agent and the terminal switch it without telling. */
  async gitStatus(featureId: string): Promise<GitStatus> {
    const status = await gitStatus(this.featureRoot(featureId))
    if (status.branch && status.branch !== this.store.getFeature(featureId)?.branch) {
      this.patch(featureId, { branch: status.branch })
    }
    return status
  }

  async projectBranches(path: string): Promise<GitBranch[]> {
    return listBranches(path).catch(() => [])
  }

  /** Branches of the feature's worktree, those in use elsewhere named after their feature or project. */
  async gitBranches(featureId: string): Promise<GitBranch[]> {
    const { projects, features } = this.getState()
    const owner = (path: string) =>
      features.find((f) => f.worktreePath === path)?.title ?? projects.find((p) => p.path === path)?.name ?? basename(path)
    const branches = await listBranches(this.featureRoot(featureId))
    return branches.map((b) => (b.heldBy ? { ...b, heldBy: owner(b.heldBy) } : b))
  }

  private isBusy(featureId: string): boolean {
    const { status } = this.mustGet(featureId)
    return status === 'working' || status === 'waiting'
  }

  async switchBranch(featureId: string, branch: string): Promise<void> {
    const feature = this.mustGet(featureId)
    // Files changing under a running turn would leave the agent working on a tree it never read.
    if (this.isBusy(featureId)) throw new Error(this.t().errors.agentBusy)
    await switchBranch(feature.worktreePath, branch)
    this.patch(featureId, { branch })
  }

  /** Cherry-picks or reverts a commit, or opens a branch at it. Rewriting files is refused under a running turn. */
  async commitAction(featureId: string, hash: string, action: CommitAction, name?: string): Promise<void> {
    if (action !== 'branch' && this.isBusy(featureId)) throw new Error(this.t().errors.agentBusy)
    await commitOp(this.featureRoot(featureId), hash, action, name)
  }

  /** Each message sent to the agent and the result that answered it, read back from the journal. */
  agentTurns(featureId: string): AgentTurn[] {
    const turns: AgentTurn[] = []
    let start: number | null = null
    for (const { at, event } of this.store.listEvents(featureId)) {
      if (event.kind === 'user') start = at
      else if (event.kind === 'result' && start !== null) {
        turns.push({ start, end: at, costUsd: event.turnCostUsd })
        start = null
      }
    }
    return turns
  }

  async commitChanges(featureId: string, message: string, paths: string[]): Promise<void> {
    await commitChanges(this.featureRoot(featureId), message, paths)
  }

  async pull(featureId: string): Promise<void> {
    // Like a checkout, a pull rewrites files under a running turn.
    if (this.isBusy(featureId)) throw new Error(this.t().errors.agentBusyPull)
    await pull(this.featureRoot(featureId))
  }

  async push(featureId: string): Promise<void> {
    const root = this.featureRoot(featureId)
    // The caller looked for conflicts; what is left of the upstream goes in cleanly.
    await mergeUpstream(root)
    await push(root)
    void this.detectPullRequest(featureId)
  }

  async checkConflicts(featureId: string): Promise<ConflictCheck | null> {
    return checkConflicts(this.featureRoot(featureId), this.pullBranchOf(featureId))
  }

  async resolveConflicts(featureId: string, target: string, abort: AbortController): Promise<ConflictResolution> {
    // Resolving rewrites files under a running turn, like a pull.
    if (this.isBusy(featureId)) throw new Error(this.t().errors.agentBusyPull)
    return resolveConflicts(this.featureRoot(featureId), target, abort, this.pullBranchOf(featureId))
  }

  async finishMerge(featureId: string, edits: ConflictEdit[]): Promise<void> {
    const root = this.featureRoot(featureId)
    await finishMerge(root, edits)
    await push(root)
  }

  async abortMerge(featureId: string): Promise<void> {
    await abortMerge(this.featureRoot(featureId))
  }

  /** `parentId`: the agent creating this one, when it is not the user. */
  async createFeature(input: CreateFeatureInput, parentId: string | null = null): Promise<Feature> {
    const project = this.store.getProject(input.projectId)
    if (!project) throw new Error(this.t().errors.unknownProject)
    const title = input.title.trim()
    if (!title) throw new Error(this.t().errors.needTitle)

    const issue = input.linearIssue
    const worktree = project.worktrees
      ? await createWorktree(
          project.path,
          this.projectWorktrees(project),
          slugify(issue ? `${issue.identifier} ${issue.title}` : title),
          issue?.branchName || undefined,
          undefined,
          project.pullBranch
        )
      : await this.inPlace(project)
    return this.register(project, worktree, input, parentId)
  }

  /** Whether agents may hand part of their work to new agents. */
  splitWork = true

  /**
   * Whether this agent may create others. One that was created that way may not, or a
   * request could multiply without end; and without worktrees they would all edit the same files.
   */
  private canSplit(feature: Feature): boolean {
    return this.splitWork && !feature.parentId && Boolean(this.store.getProject(feature.projectId)?.worktrees)
  }

  /** Creates an agent per task, set up like the one asking, and tells it what became of each. */
  private async createAgentsFrom(featureId: string, tasks: AgentTask[], signal?: AbortSignal): Promise<string> {
    // The setting or the project may have changed since the process started.
    if (!this.canSplit(this.mustGet(featureId))) throw new Error('Creating agents is turned off here: do the work yourself.')
    const created: Feature[] = []
    const lines: string[] = []
    // One at a time: git locks the repository while it adds a worktree.
    for (const { title, prompt } of tasks) {
      if (signal?.aborted) {
        lines.push(`- "${title}": not created, the user stopped the turn.`)
        continue
      }
      try {
        const { projectId, permissionMode, agentModel, agentEffort } = this.mustGet(featureId)
        const agent = await this.createFeature({ projectId, title, prompt, permissionMode, agentModel, agentEffort }, featureId)
        created.push(agent)
        lines.push(`- "${title}": ${agent.status === 'queued' ? 'queued, starts when a slot frees up' : 'started'}, on branch ${agent.branch}.`)
      } catch (err) {
        lines.push(`- "${title}": not created (${err instanceof Error ? err.message : String(err)}).`)
      }
    }
    if (created.length) this.record(featureId, { kind: 'notice', notice: { code: 'agents_created', titles: created.map((f) => f.title) } })
    const text = lines.join('\n')
    if (!created.length) throw new Error(text)
    return text
  }

  /** The project folder itself, on whatever branch it is on; no branch at all outside a repository. */
  private async inPlace(project: Project): Promise<Worktree> {
    return { branch: (await repoState(project.path)).branch ?? '', path: project.path }
  }

  /** Keyed by id as well: two projects may share a folder name, and names can be edited. */
  private projectWorktrees(project: Project): string {
    return join(this.worktreesRoot, `${basename(project.path)}-${project.id.slice(0, 8)}`)
  }

  /** Records a feature whose worktree exists, and sends its first message. */
  private register(project: Project, worktree: Worktree, input: CreateFeatureInput, parentId: string | null = null): Feature {
    const issue = input.linearIssue
    const now = Date.now()
    const feature: Feature = {
      id: randomUUID(),
      projectId: project.id,
      title: input.title.trim(),
      linear: issue ? { issueId: issue.id, identifier: issue.identifier, url: issue.url } : (input.linear ?? null),
      branch: worktree.branch,
      worktreePath: worktree.path,
      status: 'idle',
      permissionMode: input.permissionMode,
      agentModel: input.agentModel ?? DEFAULT_AGENT_MODEL,
      agentEffort: input.agentEffort === undefined ? DEFAULT_AGENT_EFFORT : input.agentEffort,
      accountId: null,
      sessionId: null,
      model: null,
      costUsd: 0,
      contextTokens: 0,
      limitResetsAt: null,
      pinned: false,
      archived: false,
      queuePosition: null,
      prUrl: null,
      turnBase: null,
      parentId,
      createdAt: now,
      updatedAt: now
    }
    this.store.insertFeature(feature)
    this.sink.feature(feature)
    const { images = [], files = [] } = input.attachments ?? {}
    if (input.prompt.trim() || images.length || files.length) {
      this.send(feature.id, input.prompt.trim(), input.attachments)
    }
    return this.view(this.store.getFeature(feature.id)!)
  }

  /**
   * Starts a new agent from another's work: a branch cut from the old one's, its
   * uncommitted changes carried over, and the summary as first message. The old agent
   * keeps its own worktree, so the two cannot step on each other.
   */
  async continueFeature(featureId: string, handoff: HandoffDraft): Promise<Feature> {
    const source = this.mustGet(featureId)
    const project = this.store.getProject(source.projectId)
    if (!project) throw new Error(this.t().errors.unknownProject)
    const title = handoff.title.trim() || source.title
    // Without worktrees, the new agent shares the folder, and with it the work in progress.
    if (!project.worktrees) {
      return this.register(project, await this.inPlace(project), {
        projectId: project.id,
        title,
        prompt: this.t().handoff.prompt(source.title, handoff.summary),
        permissionMode: source.permissionMode,
        agentModel: source.agentModel,
        agentEffort: source.agentEffort,
        linear: source.linear ?? undefined
      })
    }
    const worktree = await createWorktree(project.path, this.projectWorktrees(project), slugify(title), undefined, source.branch, project.pullBranch)
    const carry = await mkdtemp(join(tmpdir(), 'guru-carry-'))
    try {
      if (await captureChanges(source.worktreePath, carry)) await applyChanges(carry, worktree.path)
    } catch {
      // The new agent starts from the committed work; the summary says what was in progress.
    } finally {
      await rm(carry, { recursive: true, force: true })
    }
    return this.register(project, worktree, {
      projectId: project.id,
      title,
      prompt: this.t().handoff.prompt(source.title, handoff.summary),
      permissionMode: source.permissionMode,
      agentModel: source.agentModel,
      agentEffort: source.agentEffort,
      linear: source.linear ?? undefined
    })
  }

  getEvents(featureId: string): StoredEvent[] {
    return this.store.listEvents(featureId)
  }

  /** Folder holding the images and documents sent to a feature's agent. */
  attachmentsDir(featureId: string): string {
    return join(this.attachmentsRoot, this.mustGet(featureId).id)
  }

  send(featureId: string, text: string, { images = [], files = [] }: MessageAttachments = {}): void {
    const feature = this.mustGet(featureId)
    const dir = this.attachmentsDir(featureId)
    // Documents first: they are the ones that can be refused, and nothing should be left behind then.
    const fileRefs = saveFiles(dir, files)
    // Kept on disk so the journal stays small and the transcript can show them again.
    const imageRefs = saveImages(dir, images)
    // Read before this message joins the journal.
    const idleSince = this.store.lastEventAt(featureId)
    // An agent already in a turn takes the message along; another one needs a free slot.
    const runNow = isActive(feature) || (feature.status !== 'queued' && this.hasFreeSlot() && !this.isLimited(feature))
    // A turn begins: remember the worktree as it is, to show later what the turn changed.
    if (!isActive(feature) && feature.status !== 'queued') void this.snapshotTurn(featureId)
    // The first message is when work on the issue actually begins.
    if (feature.linear && !feature.sessionId) void this.startLinearIssue(feature)
    this.record(featureId, {
      kind: 'user',
      text,
      ...(imageRefs.length ? { images: imageRefs } : {}),
      ...(fileRefs.length ? { files: fileRefs } : {})
    })
    const message: PendingMessage = { text: withFiles(text, dir, fileRefs), images, idleSince }
    if (runNow) {
      this.dispatch(feature, [message])
      return
    }
    const waiting = this.queue.get(featureId)
    if (waiting) waiting.push(message)
    else {
      this.queue.set(featureId, [message])
      this.record(featureId, { kind: 'notice', notice: { code: 'queued', maxRunning: this.maxRunning() } })
    }
    this.patch(featureId, { status: 'queued' })
    this.republishQueue()
  }

  private async snapshotTurn(featureId: string): Promise<void> {
    try {
      const turnBase = await snapshotTree(this.featureRoot(featureId))
      this.patch(featureId, { turnBase })
    } catch {
      // Not a repository any more, or the feature is gone: nothing to compare with.
    }
  }

  /** What the agent changed since its last turn began; null without a snapshot of that moment. */
  async turnChanges(featureId: string): Promise<{ base: string; changes: GitChange[] } | null> {
    const { turnBase, worktreePath } = this.mustGet(featureId)
    if (!turnBase) return null
    return { base: turnBase, changes: await changesSince(worktreePath, turnBase) }
  }

  /** Starts queued agents while slots are free; called whenever one may have freed up. */
  startQueued(): void {
    for (const [featureId, messages] of this.queue) {
      if (!this.hasFreeSlot()) return
      const feature = this.store.getFeature(featureId)
      // Behind a limit that holds every account its project may use: the next ones may be luckier.
      if (feature && this.isLimited(feature)) continue
      this.queue.delete(featureId)
      if (!feature) continue
      this.patch(featureId, { status: 'working' })
      this.dispatch(feature, messages)
      void this.snapshotTurn(featureId)
    }
    this.republishQueue()
  }

  private hasFreeSlot(): boolean {
    const max = this.maxRunning()
    return max <= 0 || this.store.listFeatures().filter(isActive).length < max
  }

  /** `switched`: the conversation was just copied to another account, whose prompt cache has none of it. */
  private dispatch(feature: Feature, messages: PendingMessage[], switched = false): void {
    let current = feature
    let resumed = true
    // A turn in progress stays on its account; a new one takes the best account that is free.
    if (!isActive(feature)) {
      const account = this.pickAccount(feature) ?? feature.accountId ?? accountKeys()[0]
      if (account !== feature.accountId) {
        ;({ feature: current, resumed } = this.moveToAccount(feature, account))
        switched = resumed && configDirOf(feature.accountId) !== configDirOf(account)
      }
    }
    this.inflight.set(feature.id, [...(this.inflight.get(feature.id) ?? []), ...messages])
    if (!resumed) messages = this.withContext(current, messages)
    const session = this.sessionFor(current)
    const compactFirst = (m: PendingMessage) => this.isBig(current) && (switched || this.isCold(m.idleSince))
    messages.forEach((m, i) => session.send(m.text, m.images, i === 0 && compactFirst(m)))
  }

  /** A conversation big enough to be worth summarising before it is sent again uncached. */
  private isBig(feature: Feature): boolean {
    return Boolean(feature.sessionId) && feature.contextTokens >= COMPACT_MIN_TOKENS
  }

  /** Whether the agent's prompt cache has expired since it went quiet. */
  private isCold(idleSince: number | null): boolean {
    return idleSince !== null && Date.now() - idleSince >= CACHE_TTL_MS
  }

  private async startLinearIssue(feature: Feature): Promise<void> {
    const { issueId, identifier } = feature.linear!
    try {
      const state = await this.linear.markStarted(issueId)
      if (state) this.record(feature.id, { kind: 'notice', notice: { code: 'linear_moved', identifier, state } })
    } catch (err) {
      const reason = err instanceof Error ? err.message : String(err)
      this.record(feature.id, { kind: 'notice', notice: { code: 'linear_failed', identifier, reason } })
    }
  }

  respondPermission(featureId: string, requestId: string, decision: PermissionDecision): void {
    if (!this.sessions.get(featureId)?.respond(requestId, decision)) {
      // The process that asked is gone; close the card so the UI is not stuck on it.
      this.record(featureId, { kind: 'permission_resolved', requestId, behavior: 'deny' })
    }
  }

  async interrupt(featureId: string): Promise<void> {
    if (this.queue.delete(featureId)) {
      // Never sent: the agent knows nothing of these messages.
      this.record(featureId, { kind: 'result', isError: false, interrupted: true, text: '', turnCostUsd: 0 })
      this.republishQueue()
      return
    }
    await this.sessions.get(featureId)?.interrupt()
  }

  /**
   * Stops the agent's process so Claude Code can take the conversation over: two
   * processes writing the same session would corrupt it. The next message here
   * starts the agent again, resuming the session from disk.
   */
  async releaseSession(featureId: string): Promise<void> {
    await this.interrupt(featureId)
    this.sessions.get(featureId)?.close()
    this.sessions.delete(featureId)
  }

  /** Where the conversation stood when its terminal was handed to the Claude Code CLI. */
  private cliHandoffs = new Map<string, { messages: number; at: number }>()

  /** Frees the conversation for the CLI, and notes how far it had got so only what the CLI adds is imported. */
  async beginCli(featureId: string): Promise<void> {
    const feature = this.mustGet(featureId)
    await this.releaseSession(featureId)
    if (!feature.sessionId) return
    const messages = await getSessionMessages(feature.sessionId, { dir: feature.worktreePath }).catch(() => [])
    this.cliHandoffs.set(featureId, { messages: messages.length, at: Date.now() })
  }

  /** Brings back into the transcript whatever the CLI wrote, and follows the session if it carried on in a new one. */
  async endCli(featureId: string): Promise<void> {
    const handoff = this.cliHandoffs.get(featureId)
    const feature = this.store.getFeature(featureId)
    if (!handoff || !feature?.sessionId) return
    this.cliHandoffs.delete(featureId)
    const dir = feature.worktreePath
    // A resumed conversation may have been given a session of its own: the most recent one then carries on.
    const latest = (await listSessions({ dir, limit: 1 }).catch(() => []))[0]
    const sessionId = latest && latest.lastModified >= handoff.at && latest.sessionId !== feature.sessionId ? latest.sessionId : feature.sessionId
    const messages = await getSessionMessages(sessionId, { dir }).catch(() => [])
    for (const event of sessionEvents(messages.slice(handoff.messages))) this.sink.event(this.store.appendEvent(featureId, event))
    if (sessionId !== feature.sessionId) this.patch(featureId, { sessionId })
  }

  async removeFeature(featureId: string): Promise<void> {
    const feature = this.mustGet(featureId)
    const project = this.store.getProject(feature.projectId)
    this.sessions.get(featureId)?.close()
    this.sessions.delete(featureId)
    if (this.queue.delete(featureId)) this.republishQueue()
    // The project folder is the user's own: only a worktree made for the agent goes with it.
    if (project && !worksInPlace(feature, project)) {
      // Whatever was not committed would be lost with the worktree: it is kept for a few days.
      await saveToTrash(this.trashRoot, feature, project.name).catch(() => null)
      await removeWorktree(project.path, feature.worktreePath)
    }
    removeAttachments(this.attachmentsDir(featureId))
    this.store.deleteFeature(featureId)
    this.pullRequests.delete(featureId)
    this.sink.featureRemoved(featureId)
  }

  trashList(): Promise<TrashEntry[]> {
    return listTrash(this.trashRoot)
  }

  trashDiscard(id: string): Promise<void> {
    return discardTrash(this.trashRoot, id)
  }

  /** Brings a removed feature back: a worktree on its branch, holding the changes it had. */
  async trashRestore(id: string): Promise<Feature> {
    const meta = await readMeta(this.trashRoot, id)
    if (!meta) throw new Error(this.t().errors.trashGone)
    const project = this.store.getProject(meta.projectId)
    if (!project) throw new Error(this.t().errors.unknownProject)
    const worktree = await addWorktreeOnBranch(project.path, this.projectWorktrees(project), slugify(meta.title), meta.branch, meta.head)
    await applyChanges(join(this.trashRoot, id), worktree.path)
    await discardTrash(this.trashRoot, id)
    const settings = parseAgentSettings(JSON.stringify(meta.settings ?? null))
    return this.register(project, worktree, {
      projectId: project.id,
      title: meta.title,
      prompt: '',
      permissionMode: settings?.permissionMode ?? 'default',
      agentModel: settings?.model ?? DEFAULT_AGENT_MODEL,
      agentEffort: settings?.effort,
      linear: meta.linear ?? undefined
    })
  }

  /** Pushes the branch when it has nothing to compare with, then opens its pull request. */
  async createPullRequest(featureId: string, draft: PullRequestDraft): Promise<string> {
    const feature = this.mustGet(featureId)
    const status = await gitStatus(feature.worktreePath)
    if (!status.branch) throw new Error(this.t().errors.detachedHead)
    if (status.ahead > 0 || !status.upstream) await push(feature.worktreePath)
    const url = await createPullRequest(feature.worktreePath, status.branch, draft)
    this.patch(featureId, { prUrl: url })
    return url
  }

  async pullRequestStatus(featureId: string): Promise<PullRequestStatus | null> {
    const feature = this.mustGet(featureId)
    const { branch } = await gitStatus(feature.worktreePath)
    if (!branch) return null
    const pr = await pullRequestStatus(feature.worktreePath, branch)
    // Opened by the agent itself or on the web. One from the base branch is a release, not this agent's work.
    if (pr?.state === 'open' && pr.url !== this.store.getFeature(featureId)?.prUrl && branch !== (await baseBranch(feature.worktreePath)) && branch !== this.pullBranchOf(featureId)) {
      this.patch(featureId, { prUrl: pr.url })
    }
    this.trackPullRequest(featureId, pr)
    return pr
  }

  /** Remembers how an agent's pull request stands, and tells when that changed. */
  private trackPullRequest(featureId: string, pr: PullRequestStatus | null): void {
    const before = this.pullRequests.get(featureId)?.status
    const feature = this.store.getFeature(featureId)
    // No answer is no news: the host may just be out of reach.
    const status = pr && pr.url === feature?.prUrl ? pr : before
    this.pullRequests.set(featureId, { status, at: Date.now() })
    if (!feature || !status || JSON.stringify(status) === JSON.stringify(before)) return
    this.sink.feature(this.view(feature))
    const event = pullRequestEvent(before, status)
    if (event) this.sink.pullRequest(feature, event)
  }

  /** Looks at the open pull requests, those with checks running every time and the others now and then. */
  async refreshPullRequests(): Promise<void> {
    if (this.refreshingPullRequests) return
    this.refreshingPullRequests = true
    try {
      for (const { id, prUrl, archived } of this.store.listFeatures()) {
        const known = this.pullRequests.get(id)
        if (!prUrl || archived || (known?.status && known.status.state !== 'open')) continue
        if (known && !known.status?.checks.pending && Date.now() - known.at < PR_QUIET_MS) continue
        await this.pullRequestStatus(id).catch(() => this.pullRequests.set(id, { ...known, at: Date.now() }))
      }
    } finally {
      this.refreshingPullRequests = false
    }
  }

  /** Has the agent fix the failing checks of its pull request, their logs in hand. */
  async fixChecks(featureId: string): Promise<void> {
    const { worktreePath } = this.mustGet(featureId)
    const { branch } = await gitStatus(worktreePath)
    if (!branch) throw new Error(this.t().errors.detachedHead)
    const failed = await failedChecks(worktreePath, branch)
    if (!failed.length) throw new Error(this.t().errors.noFailedCheck)
    // As a document: the agent reads what it needs of it, and the conversation stays readable.
    const dir = await mkdtemp(join(tmpdir(), 'guru-ci-'))
    try {
      const file = join(dir, 'ci.log')
      await writeFile(file, failed.map((c) => `===== ${c.name} =====\n${c.url}\n\n${c.log || '(no log available)'}\n`).join('\n'))
      this.send(featureId, this.t().pr.fixPrompt(failed.map((c) => c.name).join(', ')), { files: [file] })
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }

  /** Looks for a pull request the app did not open; asks the host only about a branch that was pushed. */
  private async detectPullRequest(featureId: string): Promise<void> {
    try {
      const root = this.featureRoot(featureId)
      const { branch } = await gitStatus(root)
      if (branch && (await isPushed(root, branch))) await this.pullRequestStatus(featureId)
    } catch {
      // No repository any more, or the feature is gone.
    }
  }

  async mergePullRequest(featureId: string, method: MergeMethod): Promise<void> {
    const feature = this.mustGet(featureId)
    const { branch } = await gitStatus(feature.worktreePath)
    if (!branch) throw new Error(this.t().errors.detachedHead)
    await mergePullRequest(feature.worktreePath, branch, method)
    void this.pullRequestStatus(featureId).catch(() => {})
  }

  /** Looks up what has been merged on the remotes since the last time. */
  async refreshRemotes(): Promise<void> {
    await Promise.all(this.store.listProjects().map((p) => fetchRemotes(p.path)))
  }

  /**
   * Whether a feature is over: its branch has landed, its worktree holds nothing
   * uncommitted, and nobody has worked in it for a while.
   */
  async isMerged(featureId: string): Promise<boolean> {
    const feature = this.store.getFeature(featureId)
    if (!feature || feature.status === 'working' || feature.status === 'waiting') return false
    // The project folder stays, merged or not.
    const project = this.store.getProject(feature.projectId)
    if (!project || worksInPlace(feature, project)) return false
    if (Date.now() - feature.updatedAt < MERGED_GRACE_MS) return false
    // A worktree that is gone or unreadable is not one to decide about.
    return hasLanded(feature.worktreePath).catch(() => false)
  }

  /**
   * Removes the worktrees agents added on their own under the app's folder, which
   * outlive the feature that made them. Only those with a branch, nothing
   * uncommitted and no recent activity go: the branch keeps every commit.
   */
  async removeStrayWorktrees(): Promise<string[]> {
    const known = new Set(this.store.listFeatures().map((f) => f.worktreePath))
    const removed: string[] = []
    for (const project of this.store.listProjects()) {
      const strays = await strayWorktrees(project.path, this.worktreesRoot, known).catch(() => [])
      for (const { path, branch } of strays) {
        if (!branch || Date.now() - lastGitActivity(path) < MERGED_GRACE_MS) continue
        try {
          if ((await gitStatus(path)).changes.length) continue
          await removeWorktree(project.path, path)
          removed.push(branch)
        } catch {
          // Unreadable, or removed meanwhile: not one to decide about.
        }
      }
    }
    return removed
  }

  shutdown(): void {
    for (const { timer } of this.limits.values()) clearTimeout(timer)
    for (const session of this.sessions.values()) session.close()
    this.sessions.clear()
  }

  private openPermissionRequests(featureId: string): string[] {
    const open = new Set<string>()
    for (const { event } of this.store.listEvents(featureId)) {
      if (event.kind === 'permission_request') open.add(event.requestId)
      else if (event.kind === 'permission_resolved') open.delete(event.requestId)
    }
    return [...open]
  }

  private mustGet(featureId: string): Feature {
    const feature = this.store.getFeature(featureId)
    if (!feature) throw new Error(this.t().errors.unknownFeature)
    return feature
  }

  private sessionFor(feature: Feature): AgentSession {
    let session = this.sessions.get(feature.id)
    if (!session) {
      session = new AgentSession({
        cwd: feature.worktreePath,
        attachmentsDir: this.attachmentsDir(feature.id),
        permissionMode: feature.permissionMode,
        model: feature.agentModel,
        effort: feature.agentEffort,
        sessionId: feature.sessionId,
        account: feature.accountId,
        connectors: this.store.getProject(feature.projectId)?.connectors ?? true,
        ...(this.canSplit(feature) ? { createAgents: (tasks, signal) => this.createAgentsFrom(feature.id, tasks, signal) } : {}),
        emit: (out) => !this.retired.has(session!) && this.onAgentOutput(feature.id, out)
      })
      this.sessions.set(feature.id, session)
    }
    return session
  }

  /** Lets go of a process refused by an expired login: the next message starts one that reads the login afresh. */
  private dropSession(featureId: string): void {
    const session = this.sessions.get(featureId)
    if (!session) return
    this.retired.add(session)
    this.sessions.delete(featureId)
    session.close()
    this.sink.backgroundTasks(featureId, [])
    this.sink.stream(featureId, '')
  }

  private onAgentOutput(featureId: string, out: AgentOutput): void {
    // Output can still arrive while a removed feature's process shuts down.
    const feature = this.store.getFeature(featureId)
    if (!feature) return

    switch (out.type) {
      case 'event':
        this.record(featureId, out.event)
        return
      case 'session':
        this.patch(featureId, { sessionId: out.sessionId, model: out.model })
        return
      case 'stream':
        this.sink.stream(featureId, out.text)
        return
      case 'background':
        this.sink.backgroundTasks(featureId, out.tasks)
        return
      case 'context':
        this.patch(featureId, { contextTokens: out.tokens })
        return
      case 'compacted': {
        if (out.ok) {
          this.record(featureId, {
            kind: 'notice',
            notice: { code: 'context_compacted', preTokens: out.preTokens ?? 0, postTokens: out.postTokens }
          })
        }
        if (out.costUsd > 0) this.store.addCompactionCost(feature, out.costUsd)
        const now = this.store.getFeature(featureId)!
        this.patch(featureId, {
          costUsd: now.costUsd + out.costUsd,
          ...(out.postTokens ? { contextTokens: out.postTokens } : {})
        })
        return
      }
      case 'closed':
        // A process that dies mid-turn leaves no result event behind.
        this.inflight.delete(featureId)
        if (feature.status === 'working' || feature.status === 'waiting') this.patch(featureId, { status: 'idle' })
        return
    }
  }

  /** Appends to the journal, then projects the event onto the feature row. */
  private record(featureId: string, event: UiEvent): void {
    const feature = this.store.getFeature(featureId)
    if (!feature) return
    // Claude reports the usage at every request: only what stops or warns the user is worth keeping.
    if (event.kind !== 'rate_limit' || event.status !== 'allowed') this.sink.event(this.store.appendEvent(featureId, event))

    const patch: Partial<Feature> = { status: nextStatus(feature.status, event) }
    // Tool calls can run in parallel: answering one request does not unblock the others.
    if (event.kind === 'permission_resolved' && this.sessions.get(featureId)?.hasPendingRequests) {
      patch.status = 'waiting'
    }
    if (event.kind === 'result') {
      patch.costUsd = feature.costUsd + event.turnCostUsd
      this.inflight.delete(featureId)
      this.sink.usageSpent()
      // Kept at every turn's end, while the process is sure to be up, for when it no longer is.
      void this.contextUsage(featureId).catch(() => {})
      void this.detectPullRequest(featureId)
      if (event.isError && isLoginError(event.text)) this.dropSession(featureId)
    }
    const account = feature.accountId ?? DEFAULT_ACCOUNT
    let failoverTo: string | undefined
    if (event.kind === 'rate_limit' && event.status === 'rejected') {
      // Without a reset time, retry later rather than stay refused for good.
      this.limitAccount(account, event.resetsAt ? event.resetsAt * 1000 : Date.now() + UNKNOWN_RESET_MS, event.limitType)
      failoverTo = this.pickAccount(feature)
      if (failoverTo) {
        // Another account takes the turn over: the agent is not stopped.
        patch.status = 'working'
      } else {
        patch.limitResetsAt = event.resetsAt ?? null
        this.inflight.delete(featureId)
      }
    }
    // Only the preferred account's usage is shown.
    if (event.kind === 'rate_limit' && account === getActiveKey()) this.trackWindow(event)
    if (event.kind === 'rate_limit' && event.status === 'allowed_warning') this.warnUsage(event)
    if (event.kind === 'user') patch.limitResetsAt = null
    this.patch(featureId, patch)
    if (failoverTo) this.failover(featureId, failoverTo)
    // Claude says the window we were refused on takes requests again, whatever the clock said.
    const limit = this.limits.get(account)
    if (event.kind === 'rate_limit' && event.status === 'allowed' && limit && Date.now() < limit.until) {
      if (!limit.type || !event.limitType || limit.type === event.limitType) this.liftLimit(account)
    }
  }

  private isAccountLimited(account: string): boolean {
    const limit = this.limits.get(account)
    return Boolean(limit && Date.now() < limit.until)
  }

  /** Accounts the project's agents may run under, the preferred one first. */
  private accountsFor(projectId: string): string[] {
    return projectAccountKeys(this.store.getProject(projectId)?.accountIds ?? [], accountKeys())
  }

  /** The account an agent should run under: its own while it is free, else the first free one of its project. */
  private pickAccount(feature: Feature): string | undefined {
    const allowed = this.accountsFor(feature.projectId)
    if (feature.accountId && allowed.includes(feature.accountId) && !this.isAccountLimited(feature.accountId)) return feature.accountId
    return allowed.find((a) => !this.isAccountLimited(a))
  }

  /** Every account the agent may use is out of usage. */
  private isLimited(feature: Feature): boolean {
    return this.pickAccount(feature) === undefined
  }

  /** The account is refused until `at`: its agents move elsewhere or wait it out. */
  private limitAccount(account: string, at: number, type?: string): void {
    const current = this.limits.get(account)
    if (current && at <= current.until) {
      if (type) current.type = type
      return
    }
    if (current) clearTimeout(current.timer)
    this.limits.set(account, { until: at, type, timer: this.limitTimer(account, at + 5000) })
  }

  /** Lifts the account's limit once the clock passes `at`. */
  private limitTimer(account: string, at: number): ReturnType<typeof setTimeout> {
    return setTimeout(() => {
      const limit = this.limits.get(account)
      if (Date.now() >= at) this.liftLimit(account)
      else if (limit) limit.timer = this.limitTimer(account, at)
    }, Math.min(Math.max(0, at - Date.now()), LIMIT_CHECK_MS))
  }

  /** Puts an agent on another account: its conversation is copied over so the new login can resume it. */
  private moveToAccount(feature: Feature, to: string): { feature: Feature; resumed: boolean } {
    const old = this.sessions.get(feature.id)
    if (old) {
      this.retired.add(old)
      old.close()
      this.sessions.delete(feature.id)
    }
    let sessionId = feature.sessionId
    if (sessionId && !copySession(sessionId, feature.worktreePath, configDirOf(feature.accountId), configDirOf(to))) sessionId = null
    const resumed = sessionId === feature.sessionId
    if (feature.accountId) {
      const name = (key: string) => accountName(key) ?? this.t().accounts.unnamedDefault
      this.record(feature.id, { kind: 'notice', notice: { code: 'account_switched', from: name(feature.accountId), to: name(to), resumed } })
    }
    this.patch(feature.id, { accountId: to, sessionId })
    return { feature: this.store.getFeature(feature.id)!, resumed }
  }

  /** A session that could not be copied starts blank: the conversation goes along as text instead. */
  private withContext(feature: Feature, messages: PendingMessage[]): PendingMessage[] {
    const history = conversationText(this.store.listEvents(feature.id))
    const [first, ...rest] = messages
    return [{ ...first, text: `${this.t().handoff.prompt(feature.title, history)}\n\n${first.text}` }, ...rest]
  }

  /** The agent's account ran out mid-turn: the same turn goes again under the next one. */
  private failover(featureId: string, to: string): void {
    const feature = this.store.getFeature(featureId)
    const messages = this.inflight.get(featureId)
    this.inflight.delete(featureId)
    if (!feature || !messages?.length) return
    const { feature: moved, resumed } = this.moveToAccount(feature, to)
    this.dispatch(moved, resumed ? messages : this.withContext(moved, messages), resumed && configDirOf(feature.accountId) !== configDirOf(to))
  }

  /** The account's limit is over: agents it stopped may run again. */
  private liftLimit(account: string): void {
    const limit = this.limits.get(account)
    if (limit) clearTimeout(limit.timer)
    this.limits.delete(account)
    const stopped: Feature[] = []
    for (const f of this.store.listFeatures()) {
      if (f.status !== 'limited' || this.isLimited(f)) continue
      stopped.push(f)
      this.patch(f.id, { status: 'idle', limitResetsAt: null })
    }
    if (account === getActiveKey()) {
      this.warnedWindows.clear()
      this.windows.clear()
      this.sink.usageWindows([])
      this.sink.usageWarning(null)
    }
    this.startQueued()
    if (stopped.length) this.sink.limitLifted(stopped)
  }

  private trackWindow(event: Extract<UiEvent, { kind: 'rate_limit' }>): void {
    const utilization = event.status === 'rejected' ? 1 : event.utilization
    if (utilization === undefined) return
    this.windows.set(event.limitType ?? '', { limitType: event.limitType, utilization, resetsAt: event.resetsAt })
    this.sink.usageWindows([...this.windows.values()])
  }

  private warnUsage(event: Extract<UiEvent, { kind: 'rate_limit' }>): void {
    const window = `${event.limitType}:${event.resetsAt}`
    if (this.warnedWindows.has(window)) return
    this.warnedWindows.add(window)
    this.sink.usageWarning({ limitType: event.limitType, resetsAt: event.resetsAt, utilization: event.utilization })
  }

  private patch(featureId: string, patch: Partial<Feature>): void {
    const before = this.store.getFeature(featureId)
    if (!before) return
    const after: Feature = { ...before, ...patch, updatedAt: Date.now() }
    this.store.updateFeature(after)
    this.sink.feature(this.view(after))
    if (after.status !== before.status && needsAttention(after.status)) this.sink.attention(after)
    // Deferred: the turn that just ended may still be recording its own events.
    if (isActive(before) && !isActive(after) && this.queue.size) queueMicrotask(() => this.startQueued())
  }
}
