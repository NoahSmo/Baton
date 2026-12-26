import type { Snippet } from './messageSearch'
import type { Lang } from './i18n'
import type { ContextSnapshot } from './context'
import type { SlashCommandInfo } from './slashCommands'
import type { Theme } from './themes'
import type { TokenSaver, UsageAdvice } from './tokenSaver'

// Single place to rename the app.

export const APP_NAME = 'Guru'
/** Names the data folder (~/.guru) and the Linux install paths. */
export const APP_SLUG = 'guru'
/** The app's former name: installs from then keep their data folder and profile. */
export const LEGACY_SLUG = 'baton'
/** Folder of the browser storage (rail layout, drafts, presets), named before the rename so it carries over. */
export const USER_DATA_NAME = 'Guru'
export const LEGACY_USER_DATA_NAME = 'Baton'
/** Where releases are published and how Homebrew knows the app; both still carry the former name. */
export const GITHUB_REPO = 'NoahSmo/Guru'
export const BREW_CASK = 'noahsmo/tap/guru'
/** Installs or upgrades the app on Linux. */
export const LINUX_INSTALL_COMMAND = `curl -fsSL https://raw.githubusercontent.com/${GITHUB_REPO}/main/install.sh | sh`

/** The app's icon: the hooded guru in 32-, 16- or 8-bit, or the pixel-art stick from the Baton days. The first is the default. */
export const APP_ICONS = ['guru-32', 'guru-16', 'guru-8', 'classic'] as const
export type AppIcon = (typeof APP_ICONS)[number]

export type UpdateInstallMode = 'brew' | 'mac-zip' | 'linux-user' | 'linux-pkg' | 'manual'

export interface UpdateAsset {
  name: string
  url: string
  sha256?: string
}

export interface UpdateProgress {
  /** `preparing` unpacks the download; `ready` waits for the user to restart (macOS). */
  phase: 'downloading' | 'preparing' | 'ready' | 'installing' | 'error'
  received?: number
  total?: number
  message?: string
}

export interface UpdateInfo {
  version: string
  /** Release page. */
  url: string
  notes: string
  /** The app can replace itself: through Homebrew, or from the release's own package. */
  canAutoInstall: boolean
  /** How the update gets installed. */
  installMode: UpdateInstallMode
  /** Release package for this platform; absent for Homebrew and manual installs. */
  asset?: UpdateAsset
  /** The user already declined this version: no popup, the status bar button stays. */
  dismissed: boolean
  /** What the user runs to update by hand otherwise. */
  command: string
  /** Where the download or install stands; null before anything started. */
  progress: UpdateProgress | null
}

/** What the app itself costs the machine. */
export interface AppStats {
  /** Resident memory, in megabytes. */
  memoryMb: number
  /** Share of one core, in percent. */
  cpuPercent: number
}

export type FeatureStatus =
  | 'idle' // no turn running, nothing to report
  | 'working' // agent is running a turn
  | 'waiting' // agent needs an answer (permission or question)
  | 'done' // last turn finished successfully
  | 'error' // last turn failed
  | 'limited' // usage limit reached
  | 'queued' // message waiting for a free agent slot

/** A sub-agent, shell command or monitor still running after the turn that started it moved on. */
export interface BackgroundTask {
  id: string
  /** Sub-agent type for agents ("Explore"), the task kind otherwise ("local_bash"). */
  kind: string
  description: string
  /** When the task began, in ms since the epoch; the renderer derives a live elapsed time from it. */
  startedAt: number
  /** Latest sign of life: the task's own status line, else the last tool it ran. */
  detail?: string
  toolUses?: number
}

export type PermissionMode = 'default' | 'acceptEdits' | 'plan' | 'bypassPermissions'

export const PERMISSION_MODES: PermissionMode[] = ['default', 'acceptEdits', 'plan', 'bypassPermissions']

/**
 * Model an agent runs on: a Claude Code alias, which follows the latest version
 * of its family, or a pinned version. "[1m]" asks for the 1M-token context window.
 */
export type AgentModel =
  | 'haiku'
  | 'sonnet'
  | 'opus'
  | 'opusplan'
  | 'sonnet[1m]'
  | 'opus[1m]'
  | 'claude-fable-5-2'
  | 'claude-fable-5-1'
  | 'claude-opus-5-6'
  | 'claude-sonnet-5-6'
  | 'claude-opus-5-5'
  | 'claude-sonnet-5-5'
  | 'claude-haiku-5-5'

export const AGENT_MODELS: AgentModel[] = [
  'haiku',
  'sonnet',
  'opus',
  'opusplan',
  'sonnet[1m]',
  'opus[1m]',
  'claude-fable-5-2',
  'claude-fable-5-1',
  'claude-opus-5-6',
  'claude-sonnet-5-6',
  'claude-opus-5-5',
  'claude-sonnet-5-5',
  'claude-haiku-5-5'
]

/** Models listed first in the picker; the others sit under "More models". */
export const FEATURED_AGENT_MODELS: AgentModel[] = ['claude-fable-5-2', 'opus', 'sonnet', 'haiku']

/** How hard the model thinks before answering; null leaves it to the model's own default. */
export type AgentEffort = 'low' | 'medium' | 'high' | 'xhigh' | 'max'

export const AGENT_EFFORTS: AgentEffort[] = ['low', 'medium', 'high', 'xhigh', 'max']

/** Opus spends the usage limit several times faster: it is picked per agent, never by default. */
export const DEFAULT_AGENT_MODEL: AgentModel = 'sonnet'

/** Without one, the account's own setting applies, often "high": thinking is billed like any other output. */
export const DEFAULT_AGENT_EFFORT: AgentEffort = 'medium'

/** How many agents may run a turn at once by default; the others wait their turn. */
export const DEFAULT_MAX_RUNNING = 2

/** A usage window close to its limit, as last reported by an agent. */
export interface UsageWarning {
  limitType?: string
  /** Epoch seconds. */
  resetsAt?: number
  /** Share of the window used, from 0 to 1, when reported. */
  utilization?: number
}

/** How much of a usage window is spent, as last reported by an agent. */
/** A Claude login kept in its own config folder (CLAUDE_CONFIG_DIR). */
export interface ClaudeAccount {
  id: string
  name: string
  configDir: string
}

/** Whether an account's login works, and for whom. */
export interface ClaudeAccountStatus {
  loggedIn: boolean
  email?: string
}

export interface ClaudeAccounts {
  accounts: ClaudeAccount[]
  /** Account agents run under; null is the default login of Claude Code. */
  activeId: string | null
}

export interface UsageWindow {
  limitType?: string
  /** Share of the window used, from 0 to 1. */
  utilization: number
  /** Epoch seconds. */
  resetsAt?: number
}

export const PROJECT_COLORS = [
  '#e08e62',
  '#b392e6',
  '#12b8bf',
  '#6cbb7a',
  '#62a5ec',
  '#e07fa2',
  '#e6807a',
  '#d2964a',
  '#a9ab4c',
  '#3bbba0',
  '#38b0dc',
  '#929df0',
  '#cf8bcf',
  '#c9bcae'
] as const

/** A Linear project label. Repositories used to be linked through one; see `Project.linearLabels`. */
export interface LinearLabel {
  id: string
  name: string
}

export interface LinearTeam {
  id: string
  name: string
}

/** Where a project stands in Linear: `type` is its category (backlog, planned, started, paused, completed, canceled). */
export interface LinearProjectStatus {
  name: string
  type: string
}

/** A Linear project a repository serves. */
export interface LinearProjectLink {
  id: string
  name: string
  /** The repository agents start in for this Linear project when it spans several. At most one repository has it. */
  primary?: boolean
}

export interface LinearProject {
  id: string
  name: string
  status: LinearProjectStatus | null
  labels: LinearLabel[]
  teams: LinearTeam[]
}

export interface CreateLinearIssueInput {
  title: string
  description: string
  teamId: string
  /** Linear project the issue goes in; none leaves it outside any project. */
  projectId?: string
}

/** A shell command of a project the user starts with one click, e.g. its dev server. */
export interface LaunchCommand {
  id: string
  /** What the button reads; the command itself when left empty. */
  name: string
  command: string
}

/** A launch command Claude proposes after reading the project; the user decides whether it is kept. */
export type LaunchSuggestion = Omit<LaunchCommand, 'id'>

/** A prompt of a project the user inserts with one click, e.g. "Add tests". */
export interface PromptTemplate {
  id: string
  name: string
  text: string
}

/** Tests run by themselves on a project's features once their agent is done. */
export interface QaConfig {
  enabled: boolean
  /** Shell command run in the feature's worktree; a non-zero exit means the tests failed. */
  command: string
}

export const DEFAULT_QA: QaConfig = { enabled: false, command: '' }

export type QaStatus = 'running' | 'passed' | 'failed' | 'error'

/** One automatic test run of a feature, with the recap Claude wrote of it. */
export interface QaRun {
  id: string
  featureId: string
  projectId: string
  /** Kept so the run stays readable after its feature is removed. */
  featureTitle: string
  command: string
  status: QaStatus
  exitCode: number | null
  /** End of the output, cut to what is worth reading. */
  output: string
  /** What Claude makes of the output; empty until written, or when it could not. */
  recap: string
  /** Epoch milliseconds. */
  startedAt: number
  endedAt: number | null
}

export interface Project {
  id: string
  name: string
  path: string
  color: string
  /** Square data URL (PNG) shown in place of the initials; null for none. */
  image: string | null
  /** The Linear projects whose issues belong to the repo; a Linear project can span several repos. */
  linearProjects: LinearProjectLink[]
  /** Labels the repo was linked through before it was linked to projects directly: moved into `linearProjects` once Linear is reachable, then emptied. */
  linearLabels: LinearLabel[]
  commands: LaunchCommand[]
  templates: PromptTemplate[]
  /** Each agent works in a worktree of its own. Off, they all work in the project folder itself. */
  worktrees: boolean
  /** Branch updated from its remote, and branched from, whenever an agent starts; null for whichever branch the folder is on. */
  pullBranch: string | null
  /** Accounts its agents may run under (DEFAULT_ACCOUNT for the default login); empty for any. */
  accountIds: string[]
  /** Agents get the connectors of the claude.ai account (Figma, Drive…); their tools are listed in every request. */
  connectors: boolean
  qa: QaConfig
}

/** An agent working in the project folder itself rather than in a worktree: nothing of it is ever removed. */
export const worksInPlace = (feature: Pick<Feature, 'worktreePath'>, project: Pick<Project, 'path'>): boolean =>
  feature.worktreePath === project.path

/** What the folder picker found, shown before a project is created. */
export interface RepoInfo {
  path: string
  name: string
  isGit: boolean
  branch: string | null
  changedFiles: number
  /** Id of the project already using this folder, if any. */
  existingProjectId: string | null
}

export interface ProjectInput {
  path: string
  name: string
  color: string
  image: string | null
  linearProjects: LinearProjectLink[]
  /** Ignored for a folder that is not a git repository: agents can only work in place there. */
  worktrees: boolean
  pullBranch: string | null
  accountIds: string[]
  /** Omitted keeps them on. */
  connectors?: boolean
}

export type ProjectPatch = Omit<ProjectInput, 'path'>

/** Which attention events raise a notification, and how. */
export interface NotificationPrefs {
  waiting: boolean
  done: boolean
  error: boolean
  limited: boolean
  ciFailed: boolean
  prReady: boolean
  sound: boolean
  /** Also notify with the window in front, unless the agent concerned is the one on screen. */
  whenFocused: boolean
}

export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  waiting: true,
  done: true,
  error: true,
  limited: true,
  ciFailed: true,
  prReady: true,
  sound: true,
  whenFocused: false
}

/** Cost of one finished turn, for the usage overview. */
export interface TurnCost {
  featureId: string
  /** Epoch milliseconds. */
  at: number
  costUsd: number
  /** Recorded by versions that count them. */
  requests?: number
  tokens?: number
  subagentTokens?: number
  /** Start of the message that began the turn. */
  prompt?: string
  /** The agent was deleted since: what is left to name the cost by. */
  deleted?: { title: string; projectId: string }
  /** Spent summarising the conversation rather than on a turn. */
  compaction?: boolean
}

/** A feature removed with changes nobody committed, kept for a while. */
export interface TrashEntry {
  id: string
  title: string
  branch: string
  projectId: string
  projectName: string
  /** Epoch milliseconds. */
  deletedAt: number
  /** Files that were modified or untracked. */
  files: number
}

/** A pull request drafted by Claude, for the user to edit before it is opened. */
export interface PullRequestDraft {
  title: string
  body: string
  /** Branch the pull request targets. */
  base: string
}

/** Summary of an agent's work, to start another from. */
export interface HandoffDraft {
  title: string
  summary: string
}

/** Whether the tools pull requests need are there. */
export type Cli = 'gh' | 'glab'

export interface PullRequestSupport {
  ok: boolean
  /** The CLI the remote needs: `gh` for GitHub, `glab` for GitLab. */
  cli: Cli
  /** Why not: 'missing' (CLI not installed) or 'signed-out'. */
  reason?: 'missing' | 'signed-out'
}

export type MergeMethod = 'squash' | 'merge' | 'rebase'

/** Where a feature's pull request (or merge request) stands. */
export interface PullRequestStatus {
  number: number
  url: string
  state: 'open' | 'merged' | 'closed'
  draft: boolean
  /** False when the branch conflicts with its base. */
  mergeable: boolean | null
  review: 'approved' | 'changes' | 'required' | null
  checks: { passed: number; failed: number; pending: number }
}

/** Link from a feature to the Linear issue it was created from. */
export interface LinearLink {
  issueId: string
  identifier: string
  url: string
}

export interface LinearIssue {
  id: string
  identifier: string
  title: string
  description: string | null
  url: string
  /** Branch name Linear suggests; using it lets Linear attach the pull request to the issue. */
  branchName: string
  stateName: string
  /** Linear's workflow category: triage, backlog, unstarted, started… */
  stateType: string
  stateId: string
  teamId: string
  linearProjectId: string | null
  assigneeName: string | null
  /** Linear's priority: 0 none, 1 urgent, 2 high, 3 medium, 4 low. */
  priority: number
}

/** What the detail view of an issue shows beyond the fields of the list. */
export interface LinearIssueDetails {
  description: string | null
  createdAt: string
  creatorName: string | null
  labels: { name: string; color: string }[]
  /** Oldest first, as they read in Linear. */
  comments: LinearComment[]
}

export interface LinearComment {
  id: string
  body: string
  userName: string | null
  createdAt: string
}

export interface LinearState {
  id: string
  name: string
  type: string
  position: number
}

export interface LinearStatus {
  connected: boolean
  userName?: string
}

/** What the user gives to reach a Sentry organisation. */
export interface SentryConnectInput {
  /** Organisation slug, as in `sentry.io/organizations/<slug>`. */
  org: string
  /** Auth token with the `event:read` and `project:read` scopes. */
  token: string
  /** Base URL of a self-hosted Sentry; sentry.io when empty. */
  host?: string
}

export interface SentryStatus {
  connected: boolean
  org?: string
  /** Display name of the organisation, once Sentry answered. */
  orgName?: string
}

export interface SentryProject {
  id: string
  slug: string
  name: string
}

export interface SentryIssue {
  id: string
  /** Short id such as `WEB-4F2`. */
  shortId: string
  title: string
  /** Where it happens: a function or a route. */
  culprit: string
  level: string
  /** Events received, as Sentry counts them. */
  count: number
  userCount: number
  firstSeen: string
  lastSeen: string
  permalink: string
  projectId: string
  projectSlug: string
  projectName: string
  /** Events per hour over the last 24 hours, oldest first; empty when Sentry sent none. */
  trend: number[]
}

/** One frame of a stack trace, innermost last. */
export interface SentryFrame {
  filename: string
  function: string | null
  lineNo: number | null
  inApp: boolean
}

export interface SentryEventDetails {
  /** Exception type and message, when the event carries one. */
  exception: { type: string; value: string } | null
  frames: SentryFrame[]
}

/** Crash reports Guru sends about itself; off until the user turns it on. */
export interface CrashReportingSettings {
  enabled: boolean
  dsn: string
}

export interface Feature {
  id: string
  projectId: string
  title: string
  linear: LinearLink | null
  branch: string
  worktreePath: string
  status: FeatureStatus
  permissionMode: PermissionMode
  agentModel: AgentModel
  agentEffort: AgentEffort | null
  /** Account the agent runs under (DEFAULT_ACCOUNT for the default login); null until its first turn. */
  accountId: string | null
  sessionId: string | null
  /** Model the session actually reported, e.g. "claude-sonnet-5". */
  model: string | null
  costUsd: number
  /** Size of the conversation at the last request, in tokens; every request sends all of it again. */
  contextTokens: number
  /** Epoch seconds at which the usage limit resets, when status is 'limited'. */
  limitResetsAt: number | null
  /** Kept at the top of the list. */
  pinned: boolean
  /** Hidden from the list until the user looks at the archive; its worktree is kept. */
  archived: boolean
  /** Place in the queue (1 is next) while status is 'queued'. */
  queuePosition: number | null
  /** Pull request opened from the app for this branch. */
  prUrl: string | null
  /** Where that pull request stood when last looked at; not stored. */
  pr?: PullRequestStatus
  /** Tree of the worktree when the last turn began, to show what that turn changed. */
  turnBase: string | null
  /** Agent that created this one to split its work; null when the user did. */
  parentId: string | null
  createdAt: number
  updatedAt: number
}

export interface QuestionOption {
  label: string
  description?: string
}

export interface Question {
  question: string
  header?: string
  options: QuestionOption[]
  multiSelect?: boolean
}

/** Image formats the model reads. */
export const IMAGE_MEDIA_TYPES = ['image/png', 'image/jpeg', 'image/gif', 'image/webp'] as const
export type ImageMediaType = (typeof IMAGE_MEDIA_TYPES)[number]

/** An image on its way to the agent, base64-encoded. */
export interface ImageInput {
  mediaType: ImageMediaType
  data: string
}

/** An image of the journal, named after its file among the feature's attachments. */
export interface ImageRef {
  name: string
  mediaType: ImageMediaType
}

/** Heaviest document copied next to a feature. */
export const MAX_ATTACHED_FILE_BYTES = 100 * 1024 * 1024

/** A document of the journal: the agent is given its path and reads it with its own tools. */
export interface FileRef {
  /** File among the feature's attachments. */
  name: string
  /** Name the user knows it by. */
  label: string
  size: number
}

/** What goes with a message besides its text. */
export interface MessageAttachments {
  images?: ImageInput[]
  /** Paths of documents to hand over to the agent. */
  files?: string[]
}

/** Persisted, ordered transcript entries for a feature. */
export type UiEvent =
  | { kind: 'user'; text: string; images?: ImageRef[]; files?: FileRef[] }
  | { kind: 'assistant_text'; text: string }
  | { kind: 'tool_use'; toolUseId: string; name: string; input: Record<string, unknown> }
  | { kind: 'tool_result'; toolUseId: string; content: string; isError: boolean }
  | {
      kind: 'permission_request'
      requestId: string
      toolName: string
      input: Record<string, unknown>
      canAlwaysAllow: boolean
      reason?: string
    }
  | { kind: 'permission_resolved'; requestId: string; behavior: 'allow' | 'deny' }
  | { kind: 'result'; isError: boolean; interrupted: boolean; text: string; turnCostUsd: number; stats?: TurnStats }
  | {
      kind: 'rate_limit'
      status: 'allowed' | 'allowed_warning' | 'rejected'
      resetsAt?: number
      limitType?: string
      utilization?: number
    }
  | { kind: 'error'; message: string }
  | { kind: 'notice'; notice?: Notice; /** Sentence stored by versions predating translations. */ text?: string }

/** App-authored transcript lines, stored as data so they render in the current language. */
export type Notice =
  | { code: 'app_closed' }
  | { code: 'linear_moved'; identifier: string; state: string }
  | { code: 'linear_failed'; identifier: string; reason: string }
  | { code: 'context_compacted'; preTokens: number; postTokens?: number }
  | { code: 'queued'; maxRunning: number }
  | { code: 'account_switched'; from: string; to: string; resumed: boolean }
  /** The turn went past the token budget of a turn and was stopped, to be carried on by the user. */
  | { code: 'turn_paused'; tokens: number; requests: number }
  /** The agent handed part of its work to new agents. */
  | { code: 'agents_created'; titles: string[] }

/** What a turn cost in requests: each one sends the whole conversation again. */
export interface TurnStats {
  /** API requests of the turn, sub-agents' included. */
  requests: number
  /** Tokens those requests sent, read from the cache or not. */
  tokens: number
  /** Part of them sent by sub-agents. */
  subagentTokens: number
  /** Size of the conversation at the turn's first and last request. */
  contextFrom: number
  contextTo: number
  /** Share of the usage window the turn took, from 0 to 1, when Claude reported it at both ends. */
  usage?: number
  /** Stopped by the token budget of a turn. */
  paused?: boolean
}

export interface StoredEvent {
  seq: number
  featureId: string
  at: number
  event: UiEvent
}

export type PermissionDecision =
  | { behavior: 'allow'; always?: boolean; answers?: Record<string, string> }
  | { behavior: 'deny'; message?: string }

export interface CreateFeatureInput {
  projectId: string
  title: string
  prompt: string
  /** Images and documents sent along with the prompt. */
  attachments?: MessageAttachments
  permissionMode: PermissionMode
  agentModel: AgentModel
  agentEffort?: AgentEffort | null
  linearIssue?: LinearIssue
  /** Keeps an agent on an issue already linked, as when a thread carries on another's work. */
  linear?: LinearLink
}

export type ContextMenuSpec =
  | { kind: 'feature'; featureId: string }
  | { kind: 'project'; projectId: string; /** Sits in a rail group. */ grouped?: boolean }
  | { kind: 'entry'; path: string; isDirectory: boolean }
  | { kind: 'group'; groupId: string; /** Folded away. */ collapsed?: boolean }
  | { kind: 'commit'; hash: string; subject: string }
  | { kind: 'issue'; identifier: string; url: string; branchName: string }
  | { kind: 'text'; entries: { label: 'message' | 'input' | 'output'; text: string }[] }

/** A context menu as the renderer draws it; the actions themselves stay in the main process. */
export interface MenuModel {
  menuId: number
  items: ({ separator: true } | { separator?: false; id: number; label: string; enabled: boolean; danger: boolean })[]
}

/** A yes/no question the main process needs answered before a destructive action. */
export interface ConfirmRequest {
  id: number
  message: string
  detail: string
  confirmLabel: string
  cancelLabel: string
  danger: boolean
}

/** Menu choices handed back to the renderer because they need its UI. */
export type MenuAction =
  | 'rename-feature'
  | 'link-feature'
  | 'new-feature'
  | 'project-settings'
  | 'group-project'
  | 'ungroup-project'
  | 'rename-group'
  | 'delete-group'
  | 'toggle-group'
  | 'new-file'
  | 'new-folder'
  | 'rename-entry'
  | 'delete-entry'
  | 'move-up'
  | 'move-down'
  | 'continue-feature'
  | 'resume-terminal'
  | 'compare-commit'
  | 'cherry-pick-commit'
  | 'revert-commit'
  | 'branch-commit'

/** A message of any conversation holding the text searched for. */
export interface MessageHit extends Snippet {
  featureId: string
  seq: number
  at: number
  from: 'user' | 'assistant'
}

export interface AppState {
  projects: Project[]
  features: Feature[]
}

/** An entry of a feature's worktree. Paths are relative to the worktree, with forward slashes. */
export interface FileEntry {
  name: string
  path: string
  isDirectory: boolean
}

export type FileContent =
  | { kind: 'text'; content: string; mtimeMs: number }
  | { kind: 'binary' }
  | { kind: 'too_large'; size: number }

/** A merge that a push needs and that would end in conflicts: what it merges, and the files in conflict. */
export interface ConflictCheck {
  target: string
  files: string[]
}

/** A conflicted file after Claude's pass: what it now holds, and why. */
export interface ResolvedFile {
  path: string
  content: string
  summary: string
  /** False when conflict markers remain, or nothing was written: the user has to finish it. */
  resolved: boolean
}

export interface ConflictResolution {
  target: string
  files: ResolvedFile[]
}

/** The user's own version of a resolved file. */
export interface ConflictEdit {
  path: string
  content: string
}

export type GitChangeKind = 'modified' | 'added' | 'deleted' | 'renamed' | 'untracked' | 'conflicted'

/** A file of a worktree that differs from its last commit. */
export interface GitChange {
  /** Relative to the worktree, with forward slashes. */
  path: string
  kind: GitChangeKind
  /** Where a renamed file came from. */
  from?: string
}

export interface GitStatus {
  /** Null on a detached HEAD. */
  branch: string | null
  /** Short id of the commit checked out. */
  head: string
  upstream: string | null
  /** Commits not pushed to the upstream, and commits of the upstream not pulled. */
  ahead: number
  behind: number
  changes: GitChange[]
}

/** A commit of the history, as `git log` reports it. */
export interface GitCommit {
  hash: string
  /** Full ids of the parents, the first being the line the commit continues. */
  parents: string[]
  subject: string
  author: string
  /** Unix seconds. */
  time: number
  /** Branches and tags pointing at it, `origin/main`, `v1.4.0`… */
  refs: string[]
  /** True for the commit checked out. */
  head: boolean
  /** On this branch only: no trunk of a remote holds it yet. */
  mine: boolean
  /** Not on the upstream yet. */
  unpushed: boolean
  /** On the upstream, not pulled yet. */
  incoming: boolean
}

export interface GitLog {
  commits: GitCommit[]
  /** Older commits exist beyond the ones returned. */
  more: boolean
}

/** What merging the branch into a remote trunk would do. */
export interface MergePreview {
  /** The trunk compared with, `origin/main`. */
  base: string
  /** Files that would conflict; empty when the merge is clean. */
  conflicts: string[]
}

/** A turn of the agent, from the message sent to the result; times in epoch milliseconds. */
export interface AgentTurn {
  start: number
  end: number
  costUsd: number
}

export type CommitAction = 'cherry-pick' | 'revert' | 'branch'

export interface GitBranch {
  name: string
  current: boolean
  /** Exists on a remote only; switching to it creates the local branch. */
  remote: boolean
  /** Who has the branch checked out already: git allows a branch in one worktree at a time. */
  heldBy: string | null
}

/** Where a terminal starts: the project's folder, or the worktree of one of its features. */
export type TerminalTarget = { projectId: string } | { featureId: string }

export interface TerminalInfo {
  id: string
  projectId: string
  /** Set when the terminal was opened in a feature's worktree. */
  featureId: string | null
  cwd: string
  /** Name of the shell, e.g. "zsh". */
  shell: string
  /** Name of the launch command the terminal was started for, if any. */
  command: string | null
  /** Id of that launch command, which tells the sidebar what is running. */
  commandId: string | null
}

/** Surface exposed to the renderer through the preload bridge. */
export interface Api {
  getState(): Promise<AppState>
  pickProjectFolder(): Promise<RepoInfo | null>
  /** Branches of a project's repository, for choosing the one new agents start from. */
  projectBranches(path: string): Promise<GitBranch[]>
  createProject(input: ProjectInput): Promise<Project>
  updateProject(projectId: string, patch: ProjectPatch): Promise<Project>
  /** Replaces the launch commands of a project; those without a command are dropped. */
  setProjectCommands(projectId: string, commands: LaunchCommand[]): Promise<Project>
  /** Sets the automatic tests of a project; no command turns them off. */
  setProjectQa(projectId: string, qa: QaConfig): Promise<Project>
  /** Every test run kept, newest first. */
  listQaRuns(): Promise<QaRun[]>
  /** Runs the project's tests on a feature now, whether or not they run by themselves. */
  runQa(featureId: string): Promise<void>
  /** A run started, ended or got its recap. */
  onQaRun(cb: (run: QaRun) => void): () => void
  /** Has Claude read the project, without changing it, and propose its launch commands. */
  suggestCommands(projectId: string): Promise<LaunchSuggestion[]>
  /** Stops the reading under way; its promise rejects. */
  cancelSuggestCommands(projectId: string): void
  createFeature(input: CreateFeatureInput): Promise<Feature>
  getEvents(featureId: string): Promise<StoredEvent[]>
  send(featureId: string, text: string, attachments?: MessageAttachments): Promise<void>
  /** Path on disk of a file picked, dropped or pasted; empty when there is none behind it. */
  pathForFile(file: File): string
  /** Data URL of an image sent earlier, null once its file is gone. */
  attachmentUrl(featureId: string, name: string): Promise<string | null>
  /** Opens a document sent earlier in the app the system uses for it. */
  openAttachment(featureId: string, name: string): Promise<void>
  respondPermission(featureId: string, requestId: string, decision: PermissionDecision): Promise<void>
  interrupt(featureId: string): Promise<void>
  /** Deletes agents after one confirmation; false when the user declined. */
  removeFeatures(featureIds: string[]): Promise<boolean>
  reveal(featureId: string): Promise<void>
  renameFeature(featureId: string, title: string): Promise<void>
  /** Ties an agent to a Linear issue once it exists; null unties it. */
  linkIssue(featureId: string, issue: LinearIssue | null): Promise<void>
  /** Changes how much the agent may do on its own, mid-turn included. */
  setPermissionMode(featureId: string, mode: PermissionMode): Promise<void>
  /** Imports into the transcript what the Claude Code CLI added to the conversation, once its terminal is over. */
  cliEnd(featureId: string): Promise<void>
  /** Applies from the agent's next request. */
  setAgentModel(featureId: string, model: AgentModel): Promise<void>
  setAgentEffort(featureId: string, effort: AgentEffort | null): Promise<void>
  /** Commands the agent's process offers after "/"; null while it is not running. */
  slashCommands(featureId: string): Promise<SlashCommandInfo[] | null>
  /** What fills the agent's context window, by category: live when its process runs, else as of its last turn; null when never measured. */
  contextUsage(featureId: string): Promise<ContextSnapshot | null>
  /** Whether agents stopped by the usage limit get a summarizing thread once it resets. */
  /** Whether agents whose branch has merged are deleted on their own after a while. */
  getAutoRemoveMerged(): Promise<boolean>
  setAutoRemoveMerged(enabled: boolean): Promise<void>
  /** What agents do to spend less of the usage limit; applies to agents started afterwards. */
  getTokenSaver(): Promise<TokenSaver>
  setTokenSaver(saver: TokenSaver): Promise<void>
  rtkInstalled(): Promise<boolean>
  /** What in the accounts' settings spends the limit faster. */
  usageAdvice(): Promise<UsageAdvice[]>
  /** Whether agents may create other agents to split their work. */
  getSplitWork(): Promise<boolean>
  setSplitWork(enabled: boolean): Promise<void>
  getRemoveWorktreeOnArchive(): Promise<boolean>
  setRemoveWorktreeOnArchive(enabled: boolean): Promise<void>
  getClaudeAccounts(): Promise<ClaudeAccounts>
  /** Adds an account with a config folder of its own, which the app creates. */
  addClaudeAccount(name: string): Promise<ClaudeAccounts>
  /** Who the account (a key: an account id, or the default login's) is logged in as. */
  claudeAccountStatus(account: string): Promise<ClaudeAccountStatus>
  /** Signs the account in through the browser; resolves once that is over. */
  loginClaudeAccount(account: string): Promise<ClaudeAccountStatus>
  removeClaudeAccount(id: string): Promise<ClaudeAccounts>
  /** Applies to agents started from now on; running ones keep their login. */
  setActiveClaudeAccount(id: string | null): Promise<ClaudeAccounts>
  getAutoContinue(): Promise<boolean>
  setAutoContinue(enabled: boolean): Promise<void>
  getMaxRunning(): Promise<number>
  /** 0 lifts the limit. */
  setMaxRunning(max: number): Promise<void>
  /** The last warning that a usage window is nearly used up, if any. */
  getUsageWarning(): Promise<UsageWarning | null>
  onUsageWarning(cb: (warning: UsageWarning | null) => void): () => void
  /** Every usage window an agent reported on, to show how much of each is left. */
  getUsageWindows(): Promise<UsageWindow[]>
  onUsageWindows(cb: (windows: UsageWindow[]) => void): () => void
  /** Builds the context menu for a target; the renderer draws it. */
  menuOpen(spec: ContextMenuSpec): Promise<MenuModel>
  /** Runs an item of the menu last opened. */
  menuRun(menuId: number, itemId: number): Promise<MenuAction | null>
  /** Menu for a plain right-click on a text field, a selection or a link. */
  onMenuShow(cb: (menu: MenuModel, point: { x: number; y: number }) => void): () => void
  onConfirm(cb: (request: ConfirmRequest) => void): () => void
  answerConfirm(id: number, confirmed: boolean): Promise<void>
  onProjectRemoved(cb: (projectId: string) => void): () => void
  getVersion(): Promise<string>
  /** Memory and processor load of the app, all its processes together. */
  getAppStats(): Promise<AppStats>
  /** The newer release found by the last check, if any. */
  getUpdate(): Promise<UpdateInfo | null>
  /** Looks for a release now; `update` is null when the app is up to date or GitHub is unreachable. */
  checkUpdate(): Promise<{ update: UpdateInfo | null; version: string }>
  /** Downloads and installs the update; the app quits, is replaced and reopens. */
  installUpdate(): Promise<void>
  /** Remembers that this version was declined, so it is not offered again on its own. */
  dismissUpdate(version: string): Promise<void>
  onUpdate(cb: (update: UpdateInfo) => void): () => void
  onUpdateProgress(cb: (progress: UpdateProgress) => void): () => void
  getLanguage(): Promise<Lang>
  setLanguage(lang: Lang): Promise<void>
  /** Id of the chosen theme, from shared/themes. */
  getTheme(): Promise<string>
  setTheme(id: string): Promise<void>
  /** Themes the user made, saved as a whole. */
  getCustomThemes(): Promise<Theme[]>
  setCustomThemes(themes: Theme[]): Promise<void>
  getAppIcon(): Promise<AppIcon>
  /** Swaps the Dock icon (macOS) or the window icon (Linux) at once. */
  setAppIcon(icon: AppIcon): Promise<void>
  sentryStatus(): Promise<SentryStatus>
  /** Validates the token and organisation against Sentry before storing them. */
  sentryConnect(input: SentryConnectInput): Promise<SentryStatus>
  sentryDisconnect(): Promise<void>
  sentryProjects(): Promise<SentryProject[]>
  /** Unresolved issues, of one Sentry project or of all the organisation's. */
  sentryIssues(projectId?: string): Promise<SentryIssue[]>
  sentryEventDetails(issueId: string): Promise<SentryEventDetails>
  /** Takes effect after a restart. */
  getCrashReporting(): Promise<CrashReportingSettings>
  setCrashReporting(settings: CrashReportingSettings): Promise<void>
  linearStatus(): Promise<LinearStatus>
  /** Validates the API key against Linear before storing it. */
  linearConnect(apiKey: string): Promise<LinearStatus>
  linearDisconnect(): Promise<void>
  linearProjects(): Promise<LinearProject[]>
  /** Open issues of a Linear project, or the user's assigned issues when none is given. */
  linearIssues(linearProjectId?: string): Promise<LinearIssue[]>
  /** Workflow states an issue of this team can be moved to, in workflow order. */
  linearTeamStates(teamId: string): Promise<LinearState[]>
  linearSetIssueState(issueId: string, stateId: string): Promise<void>
  linearSetIssuePriority(issueId: string, priority: number): Promise<void>
  linearIssueDetails(issueId: string): Promise<LinearIssueDetails>
  linearCreateIssue(input: CreateLinearIssueInput): Promise<LinearIssue>
  onEvent(cb: (ev: StoredEvent) => void): () => void
  onFeature(cb: (feature: Feature) => void): () => void
  onFeatureRemoved(cb: (featureId: string) => void): () => void
  /** Live text of the assistant message being streamed; empty string clears it. */
  onStream(cb: (featureId: string, text: string) => void): () => void
  /** Full set of background tasks the agent still has running; replaces the previous one. */
  onBackgroundTasks(cb: (featureId: string, tasks: BackgroundTask[]) => void): () => void
  /** Fired when the user clicks a notification for a feature. */
  onFocusFeature(cb: (featureId: string) => void): () => void
  /** Entries of a directory of the feature's worktree; '' is its root. */
  filesList(featureId: string, dir: string): Promise<FileEntry[]>
  fileRead(featureId: string, path: string): Promise<FileContent>
  /**
   * Saves a file. `mtimeMs` is the version the editor loaded: when the file changed
   * on disk since, the user is asked first. Resolves with the new mtime, or null when kept.
   */
  fileWrite(featureId: string, path: string, content: string, mtimeMs: number): Promise<number | null>
  /** Creates an empty file or folder in a directory of the worktree ('' for its root); resolves with its path. */
  fileCreate(featureId: string, dir: string, name: string, isDirectory: boolean): Promise<string>
  /** Renames a file or folder in place; resolves with its new path. */
  fileRename(featureId: string, path: string, name: string): Promise<string>
  /** Moves a file or folder to the system trash after asking; false when declined. */
  fileDelete(featureId: string, path: string): Promise<boolean>
  /** Asks before throwing away unsaved changes. */
  confirmDiscard(name: string): Promise<boolean>
  filesWatch(featureId: string): Promise<void>
  filesUnwatch(featureId: string): Promise<void>
  /** Paths that changed in a watched worktree; an empty list means too many to name. */
  onFilesChanged(cb: (featureId: string, paths: string[]) => void): () => void
  /** Branch and changed files of the feature's worktree. */
  gitStatus(featureId: string): Promise<GitStatus>
  /** A file as the last commit has it, or as `ref` (a tree id from `gitTurnChanges`) has it; null when absent there or not diffable. */
  gitHead(featureId: string, path: string, ref?: string): Promise<string | null>
  /** What the agent changed since its last turn began; null when no snapshot of that moment exists. */
  gitTurnChanges(featureId: string): Promise<{ base: string; changes: GitChange[] } | null>
  /** Latest commits of every branch, newest first, for drawing the graph. */
  gitLog(featureId: string, limit: number): Promise<GitLog>
  /** Files a commit changed; with `from`, those that differ between the two commits. */
  gitCommitFiles(featureId: string, hash: string, from?: string): Promise<GitChange[]>
  /** Whether the branch merges cleanly into the trunk of its remote; null when that cannot be told. */
  gitMergePreview(featureId: string): Promise<MergePreview | null>
  /** Cherry-picks or reverts a commit, or opens a branch (named by `name`) at it. Rejects with git's own explanation. */
  gitCommitAction(featureId: string, hash: string, action: CommitAction, name?: string): Promise<void>
  /** The agent's turns, to tell its commits from the user's. */
  gitTurns(featureId: string): Promise<AgentTurn[]>
  gitBranches(featureId: string): Promise<GitBranch[]>
  /** Checks another branch out in the feature's worktree. Rejects with git's own explanation. */
  gitSwitch(featureId: string, branch: string): Promise<void>
  /** Commits the given changes, and only those. Rejects with git's own explanation. */
  gitCommit(featureId: string, message: string, paths: string[]): Promise<void>
  /** Has Claude word the commit of the given changes. */
  gitDraftCommit(featureId: string, paths: string[]): Promise<string>
  cancelGitDraftCommit(featureId: string): void
  /** Whether the CLI of the feature's remote (`gh` or `glab`) is installed and signed in. */
  prSupport(featureId: string): Promise<PullRequestSupport>
  /** Branches of origin the pull request can target, and the one it does unless told otherwise. */
  pullRequestBases(featureId: string): Promise<{ branches: string[]; base: string }>
  /** Has Claude word the pull request of the branch, into `base` or the project's branch. */
  draftPullRequest(featureId: string, base?: string): Promise<PullRequestDraft>
  cancelDraftPullRequest(featureId: string): void
  /** Pushes the branch if needed and opens the pull request; resolves with its URL. */
  createPullRequest(featureId: string, draft: PullRequestDraft): Promise<string>
  /** The pull request of the feature's branch; null when there is none or GitHub cannot be reached. */
  pullRequestStatus(featureId: string): Promise<PullRequestStatus | null>
  /** Merges the pull request after asking; false when declined. */
  mergePullRequest(featureId: string, method: MergeMethod): Promise<boolean>
  /** Hands the logs of the failing checks to the agent, and asks it to fix them. */
  fixChecks(featureId: string): Promise<void>
  /** Has Claude sum up an agent's work so another can carry on. */
  draftHandoff(featureId: string): Promise<HandoffDraft>
  cancelDraftHandoff(featureId: string): void
  /** Starts a new agent on a branch cut from this one, with the summary as its first message. */
  continueFeature(featureId: string, handoff: HandoffDraft): Promise<Feature>
  setFeaturePinned(featureId: string, pinned: boolean): Promise<void>
  setFeatureArchived(featureId: string, archived: boolean): Promise<void>
  /** Moves a queued agent to the front of the queue. */
  promoteQueued(featureId: string): Promise<void>
  setProjectTemplates(projectId: string, templates: PromptTemplate[]): Promise<Project>
  /** Prompts offered in every project. */
  getSharedTemplates(): Promise<PromptTemplate[]>
  setSharedTemplates(templates: PromptTemplate[]): Promise<PromptTemplate[]>
  /** Messages of every conversation holding a text, newest first. */
  searchMessages(query: string): Promise<MessageHit[]>
  /** Every file of the worktree git does not ignore, relative to it. */
  worktreeFiles(featureId: string): Promise<string[]>
  getNotificationPrefs(): Promise<NotificationPrefs>
  setNotificationPrefs(prefs: NotificationPrefs): Promise<void>
  /** Tells the main process which agent is on screen, null for none. */
  reportShownFeature(featureId: string | null): void
  /** Cost of every finished turn, for the usage overview. */
  turnCosts(): Promise<TurnCost[]>
  trashList(): Promise<TrashEntry[]>
  /** Brings a removed feature back: a new worktree on its branch, with the changes it held. */
  trashRestore(id: string): Promise<Feature>
  trashDiscard(id: string): Promise<void>
  gitPull(featureId: string): Promise<void>
  /** Publishes the branch when it has no upstream yet. */
  gitPush(featureId: string): Promise<void>
  /** Fetches, then looks for conflicts a push would run into; null when there are none. */
  gitCheckConflicts(featureId: string): Promise<ConflictCheck | null>
  /** Merges `target` and has Claude resolve the conflicts. The merge stays open until finished or aborted. */
  gitResolveConflicts(featureId: string, target: string): Promise<ConflictResolution>
  cancelGitResolveConflicts(featureId: string): void
  /** Writes the user's edits, commits the open merge and pushes. */
  gitFinishMerge(featureId: string, edits: ConflictEdit[]): Promise<void>
  /** Drops the open merge: the branch is back where it was. */
  gitAbortMerge(featureId: string): Promise<void>
  gitWatch(featureId: string): Promise<void>
  gitUnwatch(featureId: string): Promise<void>
  /** The status of a watched worktree may have changed. */
  onGitChanged(cb: (featureId: string) => void): () => void
  /**
   * Starts a shell; with `commandId`, it runs that launch command of the project right away.
   * With `resume`, it carries on the conversation of the target's agent in Claude Code.
   */
  terminalOpen(target: TerminalTarget, commandId?: string, resume?: boolean): Promise<TerminalInfo>
  terminalWrite(id: string, data: string): void
  terminalResize(id: string, cols: number, rows: number): void
  terminalClose(id: string): Promise<void>
  onTerminalData(cb: (id: string, data: string) => void): () => void
  /** The shell ended, or its feature or project was removed. */
  onTerminalExit(cb: (id: string) => void): () => void
}
