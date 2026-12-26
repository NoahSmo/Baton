import { app, BrowserWindow, dialog, ipcMain, nativeTheme, Notification, shell } from 'electron'
import { execFileSync } from 'node:child_process'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { randomUUID } from 'node:crypto'
import { basename, dirname, join } from 'node:path'
import { accountKeys, accountName, configDirOf, setAccounts } from './claudeAccount'
import { findOnPath, setTokenSaver, usageAdvice } from './tokenSaver'
import { setLinuxDesktopIcon } from './linuxIcon'
import { accountStatus, loginAccount } from './claudeLogin'
import { fetchClaudeUsage } from './claudeUsage'
import { normalizeAccounts } from '../shared/accounts'
import { DICTS, LANGS, langFromLocale, type Lang } from '../shared/i18n'
import { normalizePrefs, shouldNotify } from '../shared/notifications'
import type { PullRequestEvent } from '../shared/pullRequest'
import { sanitizeTemplates } from '../shared/templates'
import { formatReset } from '../shared/time'
import { DEFAULT_THEME, sanitizeThemes, themeById, type Theme } from '../shared/themes'
import { normalizeTokenSaver, type TokenSaver } from '../shared/tokenSaver'
import {
  AGENT_EFFORTS,
  AGENT_MODELS,
  APP_ICONS,
  APP_NAME,
  APP_SLUG,
  LEGACY_SLUG,
  LEGACY_USER_DATA_NAME,
  DEFAULT_MAX_RUNNING,
  USER_DATA_NAME,
  type AgentEffort,
  type AgentModel,
  type AppIcon,
  type ContextMenuSpec,
  type CreateFeatureInput,
  type CreateLinearIssueInput,
  type Feature,
  type FeatureStatus,
  type HandoffDraft,
  type LaunchCommand,
  type QaConfig,
  type LinearIssue,
  type LinearStatus,
  type SentryConnectInput,
  type SentryStatus,
  type CrashReportingSettings,
  type ConfirmRequest,
  type MenuAction,
  type MenuModel,
  type MessageAttachments,
  type CommitAction,
  type NotificationPrefs,
  PERMISSION_MODES,
  type PermissionDecision,
  type PermissionMode,
  type ProjectInput,
  type ProjectPatch,
  worksInPlace,
  type PromptTemplate,
  type ConflictEdit,
  type MergeMethod,
  type PullRequestDraft,
  type TerminalTarget,
  type UpdateInfo,
  type UpdateProgress,
  type ClaudeAccounts,
  type UsageWarning,
  type UsageWindow
} from '../shared/types'
import { readImageUrl, storedFilePath } from './attachments'
import { shrinkAttachments } from './imageShrink'
import { createEntry, fileMtime, FileWatchers, listDir, readTextFile, renameEntry, resolveInside, writeTextFile } from './files'
import { commitFiles, gitDirOf, gitLog, headContent, mergePreview, remoteBranches, worktreeFiles } from './git'
import { draftHandoff } from './handoff'
import { baseBranch, draftPullRequest, pullRequestSupport } from './pullRequest'
import { LinearClient } from './linear'
import { parseSentryTarget } from '../shared/sentry'
import { isCurrent, mergeWindows, throttled } from '../shared/usageWindows'
import { SentryClient, type SentryAccess } from './sentry'
import { initCrashReporting, normalizeCrashReporting } from './crashReporting'
import { Manager } from './manager'
import { draftCommitMessage } from './commitMessage'
import { QaMonitor } from './qaMonitor'
import { suggestCommands } from './suggest'
import { contextMenuTemplate, defaultMenuTemplate, type MenuEntry } from './menus'
import { SecretFile } from './secrets'
import {
  checkForUpdate,
  currentEnv,
  detectInstallMode,
  downloadAsset,
  fetchWithBrew,
  findOwningBrew,
  installScript,
  macAppPath,
  macSwapScript,
  manualUpdateCommand,
  pickAsset,
  prepareMacUpdate,
  runDetached,
  updateDir,
  upgradeWithBrew
} from './updater'
import { namedFolder } from './legacyPaths'
import { Store } from './store'
import { Terminals } from './terminals'

/**
 * An app opened from Finder gets a bare PATH, without Homebrew, node or the
 * user's own tools. Agents run commands, so they need the PATH of a real shell.
 */
function adoptShellPath(): void {
  if (process.platform === 'win32') return
  try {
    const out = execFileSync(process.env.SHELL || '/bin/zsh', ['-ilc', 'printf "__PATH__%s__PATH__" "$PATH"'], {
      encoding: 'utf8',
      timeout: 5000,
      stdio: ['ignore', 'pipe', 'ignore']
    })
    const path = out.match(/__PATH__(.*)__PATH__/s)?.[1]
    if (path) process.env.PATH = path
  } catch {
    // Keep the PATH we were given.
  }
}

if (app.isPackaged) adoptShellPath()

const dataDir = process.env.GURU_DATA_DIR ?? process.env.BATON_DATA_DIR ?? namedFolder(homedir(), `.${APP_SLUG}`, `.${LEGACY_SLUG}`)

const linearKey = new SecretFile(join(dataDir, 'linear.key'))
const sentryKey = new SecretFile(join(dataDir, 'sentry.key'))
const settingsFile = join(dataDir, 'settings.json')

let lang: Lang = 'en'
const t = () => DICTS[lang]
let maxRunning = DEFAULT_MAX_RUNNING
let autoContinue = false
let removeWorktreeOnArchive = false
let tokenSaver: TokenSaver = normalizeTokenSaver(undefined)
/** Off by default: a merged branch may well be worked on further. */
let autoRemoveMerged = false
let theme: Theme = DEFAULT_THEME
let customThemes: Theme[] = []
let appIcon: AppIcon = APP_ICONS[0]
let claudeAccounts: ClaudeAccounts = { accounts: [], activeId: null }
let notificationPrefs: NotificationPrefs = normalizePrefs(undefined)
/** Agent on screen, as the renderer last said. */
let shownFeatureId: string | null = null

function readSettings(): Record<string, unknown> {
  try {
    return JSON.parse(readFileSync(settingsFile, 'utf8'))
  } catch {
    // No settings yet.
    return {}
  }
}

/** Keeps the settings it is not given. */
function writeSettings(patch: Record<string, unknown>): void {
  writeFileSync(settingsFile, JSON.stringify({ ...readSettings(), ...patch }, null, 2))
}

initCrashReporting(normalizeCrashReporting(readSettings().crashReporting), app.getVersion())

/** The Sentry organisation to talk to: its token is in the keychain, the rest in the settings. */
function sentryAccess(): SentryAccess | null {
  const token = sentryKey.get()
  const stored = readSettings().sentry as { org?: string; host?: string } | undefined
  return token && stored?.org ? { token, org: stored.org, host: stored.host } : null
}

function applyClaudeAccounts(next: ClaudeAccounts): ClaudeAccounts {
  claudeAccounts = next
  setAccounts(next.accounts, next.activeId)
  writeSettings({ claudeAccounts: next.accounts, activeClaudeAccount: next.activeId })
  // The usage shown is the active account's.
  polledWindows = []
  reportedWindows = []
  setUsageWindows([])
  void pollUsage()
  return next
}

/** Stored choice if there is one, system language otherwise. */
function loadLanguage(): Lang {
  const stored = readSettings().language as Lang
  return LANGS.includes(stored) ? stored : langFromLocale(app.getLocale())
}

/** Icon files, under build/ in development and app-icons/ of the resources once packaged. */
function iconFile(icon: AppIcon): string {
  const root = app.isPackaged ? join(process.resourcesPath, 'app-icons') : join(app.getAppPath(), 'build')
  // The default icon is the bundle's own; the others each have a folder.
  if (icon === APP_ICONS[0]) return join(root, process.platform === 'darwin' ? 'icon.png' : 'icons/512x512.png')
  return join(root, icon, process.platform === 'darwin' ? 'icon.png' : '512x512.png')
}

/**
 * The Dock shows the bundle's icon unless told otherwise, and in development
 * the bundle is Electron's. Linux has no bundle: the window carries the icon.
 */
function applyAppIcon(next: AppIcon, initial = false): void {
  appIcon = next
  if (process.platform === 'darwin') {
    // A packaged app starting with its own icon leaves the Dock to the bundle.
    if (!(initial && app.isPackaged && next === APP_ICONS[0])) app.dock?.setIcon(iconFile(next))
  } else if (process.platform === 'linux') {
    // X11 window lists use the window's icon; docks and menus the desktop entry's.
    win?.setIcon(iconFile(next))
    // Starting with the default icon leaves the installed entry alone.
    if (app.isPackaged && !(initial && next === APP_ICONS[0])) {
      try {
        setLinuxDesktopIcon(iconFile(next), next, { home: homedir(), slug: APP_SLUG, legacySlug: LEGACY_SLUG, store: join(dataDir, 'app-icons') })
      } catch (err) {
        console.error('app icon: could not update the desktop entry', err)
      }
    }
  }
}

/** Native parts of the window (title bar, scrollbars, pickers) go light or dark with the theme. */
function applyTheme(next: Theme): void {
  theme = next
  nativeTheme.themeSource = next.dark ? 'dark' : 'light'
  win?.setBackgroundColor(next.colors.bg)
}

function loadMaxRunning(): number {
  const stored = readSettings().maxRunningAgents
  return typeof stored === 'number' && Number.isInteger(stored) && stored >= 0 ? stored : DEFAULT_MAX_RUNNING
}

/** Agents the usage limit stopped each get a thread that sums up their work and carries on. */
async function continueLimited(stopped: Feature[]): Promise<void> {
  if (!autoContinue) return
  for (const f of stopped) {
    // Nothing was said to the agent yet: there is nothing to sum up.
    if (!f.sessionId) continue
    try {
      const draft = await draftHandoff(f.worktreePath, t().handoff.title(f.title), manager.getEvents(f.id), new AbortController())
      if (draft.summary) await manager.continueFeature(f.id, draft)
    } catch (err) {
      console.error(`auto-continue of ${f.title} failed`, err)
    }
  }
}

let usageWarning: UsageWarning | null = null

/** What the account reports itself, and what agents reported. */
let polledWindows: UsageWindow[] = []
let reportedWindows: UsageWindow[] = []

function setUsageWindows(windows: UsageWindow[]): void {
  reportedWindows = windows
  send('usage:windows', mergeWindows(polledWindows, reportedWindows))
}

const USAGE_POLL_MS = 2 * 60_000
/** Several agents can finish together: the account is not asked for each. */
const USAGE_REFRESH_MS = 15_000

async function pollUsage(): Promise<void> {
  const fresh = await fetchClaudeUsage()
  if (!fresh) return
  polledWindows = fresh
  setUsageWindows(reportedWindows)
}

const refreshUsage = throttled(() => void pollUsage(), USAGE_REFRESH_MS)

/** Shown even with the window in front: the next agents started could hit the limit. */
function warnUsage(warning: UsageWarning | null): void {
  usageWarning = warning
  send('usage:warning', warning)
  // null: the limit lifted, the warning is gone.
  if (!warning) return
  new Notification({ title: APP_NAME, body: t().notice.limitNear(formatReset(warning.resetsAt, lang), warning.limitType) }).show()
}

const linear = new LinearClient(() => linearKey.get(), t)
const sentry = new SentryClient(sentryAccess, t)

let win: BrowserWindow | null = null
let manager: Manager
let store: Store
let qaMonitor: QaMonitor
const attention = new Set<string>()

function send(channel: string, ...args: unknown[]): void {
  if (win && !win.isDestroyed()) win.webContents.send(channel, ...args)
}

const terminals = new Terminals({
  data: (id, data) => send('terminal:data', id, data),
  exit: (id) => send('terminal:exit', id)
})
const watchers = new FileWatchers((featureId, paths) => send('files:changed', featureId, paths))
// A worktree's git status moves with its files and with git's own state: commits, checkouts, staging.
const gitTreeWatchers = new FileWatchers((featureId) => send('git:changed', featureId))
const gitDirWatchers = new FileWatchers((featureId) => send('git:changed', featureId))

/** A reloaded or closed window has lost its terminals and editors: nothing is left to show them. */
function releaseWindowResources(): void {
  terminals.closeAll()
  watchers.closeAll()
  gitTreeWatchers.closeAll()
  gitDirWatchers.closeAll()
}

function refreshBadge(): void {
  app.dock?.setBadge(attention.size ? String(attention.size) : '')
}

function notify(feature: Feature, event: FeatureStatus | PullRequestEvent = feature.status): void {
  const focused = Boolean(win?.isFocused())
  if (!shouldNotify(notificationPrefs, event, { windowFocused: focused, shownFeatureId, featureId: feature.id })) return
  // The badge counts what the user has not seen: with the window in front, they are looking at it.
  if (!focused) {
    attention.add(feature.id)
    refreshBadge()
  }
  const n = new Notification({
    title: feature.title,
    body: t().attention[event] ?? t().status[feature.status],
    silent: !notificationPrefs.sound
  })
  n.on('click', () => {
    win?.show()
    win?.focus()
    send('feature:focus', feature.id)
  })
  n.show()
}

function createWindow(): void {
  win = new BrowserWindow({
    width: 1280,
    height: 820,
    minWidth: 560,
    minHeight: 560,
    title: APP_NAME,
    // Elsewhere the system draws its own title bar.
    ...(process.platform === 'darwin' ? { titleBarStyle: 'hiddenInset' as const, trafficLightPosition: { x: 14, y: 16 } } : {}),
    // Linux has no bundle to take the window icon from.
    ...(process.platform === 'linux' ? { icon: iconFile(appIcon) } : {}),
    backgroundColor: theme.colors.bg,
    webPreferences: {
      preload: join(import.meta.dirname, '../preload/index.cjs'),
      contextIsolation: true,
      sandbox: true
    }
  })
  win.on('focus', () => {
    attention.clear()
    refreshBadge()
  })
  // Links in agent output open in the browser, never inside the app window.
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/.test(url)) void shell.openExternal(url)
    return { action: 'deny' }
  })
  win.webContents.on('will-navigate', (e) => e.preventDefault())
  win.webContents.on('did-start-loading', releaseWindowResources)
  win.on('closed', releaseWindowResources)
  // Right-clicks the renderer does not handle itself: text fields, selections, links.
  win.webContents.on('context-menu', (_e, params) => {
    const entries = defaultMenuTemplate(params, t(), win!.webContents)
    if (entries.length) send('menu:show', publishMenu(entries), { x: params.x, y: params.y })
  })

  if (process.env.ELECTRON_RENDERER_URL) void win.loadURL(process.env.ELECTRON_RENDERER_URL)
  else void win.loadFile(join(import.meta.dirname, '../renderer/index.html'))
}

/** The menu currently drawn by the renderer; its actions run here when an item is picked. */
let openMenu: { id: number; entries: MenuEntry[]; chosen: MenuAction | null } | null = null
let lastMenuId = 0

function publishMenu(entries: MenuEntry[]): MenuModel {
  openMenu = { id: ++lastMenuId, entries, chosen: null }
  return {
    menuId: openMenu.id,
    items: entries.map((entry, id) =>
      entry.type === 'separator'
        ? { separator: true }
        : { id, label: entry.label ?? '', enabled: entry.enabled !== false, danger: Boolean(entry.danger) }
    )
  }
}

const pendingConfirms = new Map<number, (confirmed: boolean) => void>()
let lastConfirmId = 0

/** Asks through the app's own dialog rather than a system message box. */
function askConfirm(request: Omit<ConfirmRequest, 'id' | 'cancelLabel'>): Promise<boolean> {
  const id = ++lastConfirmId
  return new Promise((resolve) => {
    pendingConfirms.set(id, resolve)
    send('confirm:show', { id, cancelLabel: t().common.cancel, ...request } satisfies ConfirmRequest)
  })
}

/** Tells the user something went wrong, through the same dialog with nothing to decline. */
function showWarning(message: string, detail: string): void {
  send('confirm:show', { id: ++lastConfirmId, message, detail, confirmLabel: t().common.ok, cancelLabel: '', danger: false } satisfies ConfirmRequest)
}

function unwatchGit(featureId: string): void {
  gitTreeWatchers.unwatch(featureId)
  gitDirWatchers.unwatch(featureId)
}

/** Agents whose deletion is under way: asking again for them must not start a second one. */
const removing = new Set<string>()

async function confirmRemoveFeatures(ids: string[]): Promise<boolean> {
  const { features, projects } = manager.getState()
  const doomed = features.filter((f) => ids.includes(f.id) && !removing.has(f.id))
  if (!doomed.length) return false
  const inPlace = (feature: Feature) => {
    const project = projects.find((p) => p.id === feature.projectId)
    return Boolean(project && worksInPlace(feature, project))
  }
  const [only] = doomed
  const confirmed = await askConfirm({
    message: doomed.length === 1 ? t().native.deleteQuestion(only.title) : t().native.deleteManyQuestion(doomed.length),
    detail:
      doomed.length === 1
        ? inPlace(only) ? t().native.deleteInPlaceDetail : t().native.deleteDetail(only.branch)
        : doomed.every(inPlace) ? t().native.deleteManyInPlaceDetail : t().native.deleteManyDetail,
    confirmLabel: t().common.delete,
    danger: true
  })
  if (!confirmed) return false
  // Gone from the view at once: removing a worktree takes a while, and nothing should invite a second click meanwhile.
  for (const feature of doomed) {
    removing.add(feature.id)
    send('feature:removed', feature.id)
  }
  void (async () => {
    for (const feature of doomed) {
      try {
        await removeFeature(feature.id)
      } catch (err) {
        // Still known: it is shown again, as it was before the attempt.
        const kept = manager.getState().features.find((f) => f.id === feature.id)
        if (kept) send('feature', kept)
        showWarning(t().native.deleteFailed(feature.title), err instanceof Error ? err.message : String(err))
      } finally {
        removing.delete(feature.id)
      }
    }
  })()
  return true
}

async function removeFeature(id: string): Promise<void> {
  // Its worktree is about to go: nothing may keep running or watching in it.
  terminals.closeWhere((info) => info.featureId === id)
  watchers.unwatch(id)
  unwatchGit(id)
  await manager.removeFeature(id)
  await removeStrayWorktrees()
}

/** An agent may have added worktrees of its own: with their feature gone, nobody else would clear them. */
async function removeStrayWorktrees(): Promise<void> {
  for (const branch of await manager.removeStrayWorktrees()) {
    new Notification({ title: app.getName(), body: t().native.strayRemoved(branch) }).show()
  }
}

/** Projects Claude is reading to propose launch commands, each with the means to stop it. */
const suggesting = new Map<string, AbortController>()
const drafting = new Map<string, AbortController>()
const draftingPrs = new Map<string, AbortController>()
const draftingHandoffs = new Map<string, AbortController>()
const resolving = new Map<string, AbortController>()

/** Runs a drafting job that a newer request for the same agent, or the user, can cancel. */
async function cancellable<T>(jobs: Map<string, AbortController>, id: string, run: (abort: AbortController) => Promise<T>): Promise<T> {
  jobs.get(id)?.abort()
  const abort = new AbortController()
  jobs.set(id, abort)
  try {
    return await run(abort)
  } finally {
    if (jobs.get(id) === abort) jobs.delete(id)
  }
}

const MERGED_SWEEP_INTERVAL_MS = 15 * 60 * 1000

const PR_POLL_MS = 60 * 1000
let sweeping = false

/** With the setting on, a merged feature's worktree goes without asking: nothing in it is unsaved. */
async function removeMergedFeatures(): Promise<void> {
  if (sweeping) return
  sweeping = true
  try {
    if (autoRemoveMerged) {
      await manager.refreshRemotes()
      for (const feature of manager.getState().features) {
        if (!(await manager.isMerged(feature.id))) continue
        await removeFeature(feature.id)
        new Notification({ title: feature.title, body: t().native.mergedRemoved(feature.branch) }).show()
      }
    }
    await removeStrayWorktrees()
  } finally {
    sweeping = false
  }
}

async function confirmRemoveProject(id: string): Promise<void> {
  const project = manager.getState().projects.find((p) => p.id === id)
  if (!project) return
  const confirmed = await askConfirm({
    message: t().native.removeProjectQuestion(project.name),
    detail: t().native.removeProjectDetail,
    confirmLabel: t().native.remove,
    danger: false
  })
  if (!confirmed) return
  manager.removeProject(id)
  terminals.closeWhere((info) => info.projectId === id)
}

const UPDATE_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000
let update: UpdateInfo | null = null

/** Looks for a newer release; `manual` checks also re-offer a version the user declined. */
async function refreshUpdate(manual = false): Promise<UpdateInfo | null> {
  const found = await checkForUpdate(app.getVersion())
  if (!found) return null
  if (found.version === update?.version) {
    if (manual && update.dismissed) {
      update = { ...update, dismissed: false }
      send('update:available', update)
    }
    downloadInBackground()
    return update
  }
  const env = currentEnv()
  const { mode, packager } = app.isPackaged ? detectInstallMode(env) : { mode: 'manual' as const, packager: 'deb' as const }
  const asset = pickAsset(found.assets, found.version, mode, process.arch, packager) ?? undefined
  // Without a package to download there is nothing to install by itself, except through Homebrew.
  const installMode = mode === 'brew' || asset ? mode : 'manual'
  const { assets: _assets, ...release } = found
  update = {
    ...release,
    installMode,
    asset,
    canAutoInstall: installMode !== 'manual',
    dismissed: !manual && readSettings().skippedUpdate === found.version,
    command: manualUpdateCommand(),
    progress: null
  }
  send('update:available', update)
  downloadInBackground()
  return update
}

/** Records and broadcasts where the update stands; a late event from an older version is dropped. */
function setProgress(progress: UpdateProgress, version = update?.version): void {
  if (!update || update.version !== version) return
  update = { ...update, progress }
  send('update:progress', progress)
}

/** Forwards a download's progress once per percent: the renderer re-renders on each event. */
function oncePerPercent(version: string): (p: UpdateProgress) => void {
  let last = -1
  return (p) => {
    const percent = p.total ? Math.floor(((p.received ?? 0) / p.total) * 100) : -1
    if (percent === last) return
    last = percent
    setProgress(p, version)
  }
}

let downloading = false

/**
 * macOS: fetches and unpacks the new version while the app keeps running, so
 * restarting later only has to swap the bundle. Starts on its own for a version
 * the user did not decline, and again after a failure at the next check.
 */
function downloadInBackground(): void {
  const target = update
  if (downloading || !target?.asset || target.installMode !== 'mac-zip') return
  if (target.dismissed && !target.progress) return
  if (target.progress && target.progress.phase !== 'error') return
  downloading = true
  void (async () => {
    try {
      const file = await downloadAsset(target.asset!, updateDir(target.version), oncePerPercent(target.version))
      setProgress({ phase: 'preparing' }, target.version)
      await prepareMacUpdate(file, process.execPath)
      rmSync(dirname(file), { recursive: true, force: true })
      setProgress({ phase: 'ready' }, target.version)
    } catch (err) {
      setProgress({ phase: 'error', message: err instanceof Error ? err.message : String(err) }, target.version)
    } finally {
      downloading = false
      // A newer release was found while this one downloaded.
      if (update && update.version !== target.version) downloadInBackground()
    }
  })()
}

/** Quits, and forces the exit if shutdown hangs: the installer is waiting on us. */
function quitForUpdate(): void {
  app.quit()
  setTimeout(() => app.exit(0), 5000).unref()
}

async function installUpdate(): Promise<void> {
  if (!update || update.installMode === 'manual') return
  const log = join(dataDir, 'update.log')
  try {
    if (update.installMode === 'mac-zip') {
      if (update.progress?.phase !== 'ready') {
        downloadInBackground()
        return
      }
      setProgress({ phase: 'installing' })
      runDetached(macSwapScript(process.pid, process.execPath), log)
      quitForUpdate()
      return
    }
    if (update.installMode === 'brew') {
      const brew = findOwningBrew()
      if (!brew) throw new Error('Homebrew not found')
      setProgress({ phase: 'downloading' })
      await fetchWithBrew(brew)
      setProgress({ phase: 'installing' })
      upgradeWithBrew(brew, log, process.pid, macAppPath(process.execPath))
      quitForUpdate()
      return
    }
    if (!update.asset) throw new Error('no package for this platform')
    const file = await downloadAsset(update.asset, updateDir(update.version), oncePerPercent(update.version))
    setProgress({ phase: 'installing' })
    const env = currentEnv()
    runDetached(installScript(update.installMode, file, env, detectInstallMode(env).packager), log)
    quitForUpdate()
  } catch (err) {
    setProgress({ phase: 'error', message: err instanceof Error ? err.message : String(err) })
  }
}

function registerIpc(): void {
  ipcMain.handle('app:version', () => app.getVersion())
  ipcMain.handle('app:stats', () => {
    const metrics = app.getAppMetrics()
    return {
      // workingSetSize is in kilobytes.
      memoryMb: Math.round(metrics.reduce((sum, m) => sum + m.memory.workingSetSize, 0) / 1024),
      cpuPercent: Math.round(metrics.reduce((sum, m) => sum + m.cpu.percentCPUUsage, 0) * 10) / 10
    }
  })
  ipcMain.handle('update:get', () => update)
  ipcMain.handle('update:check', async () => ({ update: await refreshUpdate(true), version: app.getVersion() }))
  ipcMain.handle('update:install', () => installUpdate())
  ipcMain.handle('update:dismiss', (_e, version: string) => {
    writeSettings({ skippedUpdate: version })
    if (update?.version === version) update = { ...update, dismissed: true }
  })

  ipcMain.handle('state:get', () => manager.getState())

  ipcMain.handle('project:pickFolder', async () => {
    const res = await dialog.showOpenDialog(win!, {
      title: t().native.pickTitle,
      message: t().native.pickMessage,
      properties: ['openDirectory']
    })
    if (res.canceled || !res.filePaths[0]) return null
    return manager.inspectFolder(res.filePaths[0])
  })
  ipcMain.handle('project:branches', (_e, path: string) => manager.projectBranches(path))
  ipcMain.handle('project:create', (_e, input: ProjectInput) => manager.createProject(input))
  ipcMain.handle('project:update', (_e, id: string, patch: ProjectPatch) => manager.updateProject(id, patch))
  ipcMain.handle('project:setCommands', (_e, id: string, commands: LaunchCommand[]) =>
    manager.setProjectCommands(id, commands)
  )
  ipcMain.handle('project:suggestCommands', async (_e, id: string) => {
    const project = manager.getState().projects.find((p) => p.id === id)
    if (!project) throw new Error(t().errors.unknownProject)
    suggesting.get(id)?.abort()
    const abort = new AbortController()
    suggesting.set(id, abort)
    try {
      return await suggestCommands(project.path, lang, abort)
    } finally {
      if (suggesting.get(id) === abort) suggesting.delete(id)
    }
  })
  ipcMain.on('project:cancelSuggestCommands', (_e, id: string) => suggesting.get(id)?.abort())

  ipcMain.handle('project:setQa', (_e, id: string, qa: QaConfig) => manager.setProjectQa(id, qa))
  ipcMain.handle('qa:list', () => store.listQaRuns())
  ipcMain.handle('qa:run', (_e, featureId: string) => qaMonitor.runNow(featureId))

  ipcMain.handle('project:setTemplates', (_e, id: string, templates: PromptTemplate[]) =>
    manager.setProjectTemplates(id, templates)
  )

  ipcMain.handle('templates:shared', () => sanitizeTemplates(readSettings().templates))
  ipcMain.handle('templates:setShared', (_e, given: unknown) => {
    const templates = sanitizeTemplates(given)
    writeSettings({ templates })
    return templates
  })
  ipcMain.handle('messages:search', (_e, query: string) => store.searchMessages(String(query)))

  ipcMain.handle('feature:create', (_e, input: CreateFeatureInput) =>
    manager.createFeature({ ...input, attachments: shrinkAttachments(input.attachments) })
  )
  ipcMain.handle('feature:events', (_e, id: string) => manager.getEvents(id))
  ipcMain.handle('feature:send', (_e, id: string, text: string, attachments?: MessageAttachments) =>
    manager.send(id, text, shrinkAttachments(attachments))
  )
  ipcMain.handle('feature:attachmentUrl', (_e, id: string, name: string) =>
    readImageUrl(manager.attachmentsDir(id), name)
  )
  ipcMain.handle('feature:openAttachment', (_e, id: string, name: string) => {
    const path = storedFilePath(manager.attachmentsDir(id), name)
    if (path) void shell.openPath(path)
  })
  ipcMain.handle('feature:respond', (_e, id: string, requestId: string, decision: PermissionDecision) =>
    manager.respondPermission(id, requestId, decision)
  )
  ipcMain.handle('feature:interrupt', (_e, id: string) => manager.interrupt(id))

  ipcMain.handle('feature:remove', (_e, ids: string[]) => confirmRemoveFeatures(ids))
  ipcMain.handle('feature:rename', (_e, id: string, title: string) => manager.renameFeature(id, title))
  ipcMain.handle('feature:linkIssue', (_e, id: string, issue: LinearIssue | null) => manager.linkIssue(id, issue))

  ipcMain.handle('menu:open', (_e, spec: ContextMenuSpec) =>
    publishMenu(
      contextMenuTemplate(spec, {
        t: t(),
        manager,
        linearConnected: Boolean(linearKey.get()),
        removeFeature: (id) => void confirmRemoveFeatures([id]),
        removeProject: (id) => void confirmRemoveProject(id),
        choose: (action) => openMenu && (openMenu.chosen = action)
      })
    )
  )
  ipcMain.handle('menu:run', (_e, menuId: number, itemId: number): MenuAction | null => {
    if (openMenu?.id !== menuId) return null
    const entry = openMenu.entries[itemId]
    if (entry?.enabled !== false) entry?.click?.()
    return openMenu.chosen
  })
  ipcMain.handle('confirm:answer', (_e, id: number, confirmed: boolean) => {
    pendingConfirms.get(id)?.(confirmed)
    pendingConfirms.delete(id)
  })

  ipcMain.handle('language:get', () => lang)
  ipcMain.handle('language:set', (_e, next: Lang) => {
    if (!LANGS.includes(next)) return
    lang = next
    writeSettings({ language: lang })
  })
  ipcMain.handle('theme:get', () => theme.id)
  ipcMain.handle('theme:set', (_e, id: string) => {
    const next = themeById(id, customThemes)
    if (next.id !== id) return
    applyTheme(next)
    writeSettings({ theme: id })
  })
  ipcMain.handle('theme:getCustom', () => customThemes)
  ipcMain.handle('theme:setCustom', (_e, list: unknown) => {
    customThemes = sanitizeThemes(list)
    writeSettings({ customThemes })
    // The chosen theme may be one of them, edited or deleted.
    applyTheme(themeById(theme.id, customThemes))
  })
  ipcMain.handle('appIcon:get', () => appIcon)
  ipcMain.handle('appIcon:set', (_e, icon: AppIcon) => {
    if (!APP_ICONS.includes(icon)) return
    applyAppIcon(icon)
    writeSettings({ appIcon: icon })
  })
  ipcMain.handle('accounts:get', () => claudeAccounts)
  ipcMain.handle('accounts:add', (_e, name: string) => {
    const id = randomUUID()
    const dir = join(dataDir, 'claude-accounts', id)
    mkdirSync(dir, { recursive: true })
    const added = { id, name: String(name).trim(), configDir: dir }
    const next = normalizeAccounts([...claudeAccounts.accounts, added], claudeAccounts.activeId)
    return applyClaudeAccounts(next)
  })
  ipcMain.handle('accounts:status', (_e, account: string) => accountStatus(String(account)))
  ipcMain.handle('accounts:login', (_e, account: string) => loginAccount(String(account)))
  ipcMain.handle('accounts:remove', (_e, id: string) =>
    applyClaudeAccounts(
      normalizeAccounts(
        claudeAccounts.accounts.filter((a) => a.id !== id),
        claudeAccounts.activeId
      )
    )
  )
  ipcMain.handle('accounts:setActive', (_e, id: string | null) =>
    applyClaudeAccounts(normalizeAccounts(claudeAccounts.accounts, id))
  )
  ipcMain.handle('settings:autoContinue', () => autoContinue)
  ipcMain.handle('settings:setAutoContinue', (_e, enabled: boolean) => {
    autoContinue = enabled === true
    writeSettings({ autoContinue })
  })
  ipcMain.handle('settings:autoRemoveMerged', () => autoRemoveMerged)
  ipcMain.handle('settings:setAutoRemoveMerged', (_e, enabled: boolean) => {
    autoRemoveMerged = enabled === true
    writeSettings({ autoRemoveMerged })
  })
  ipcMain.handle('settings:splitWork', () => manager.splitWork)
  ipcMain.handle('settings:setSplitWork', (_e, enabled: boolean) => {
    manager.splitWork = enabled === true
    writeSettings({ splitWork: manager.splitWork })
  })
  ipcMain.handle('settings:removeWorktreeOnArchive', () => removeWorktreeOnArchive)
  ipcMain.handle('settings:setRemoveWorktreeOnArchive', (_e, enabled: boolean) => {
    removeWorktreeOnArchive = enabled === true
    manager.removeWorktreeOnArchive = removeWorktreeOnArchive
    writeSettings({ removeWorktreeOnArchive })
  })
  ipcMain.handle('settings:tokenSaver', () => tokenSaver)
  ipcMain.handle('settings:setTokenSaver', (_e, next: TokenSaver) => {
    tokenSaver = normalizeTokenSaver(next)
    setTokenSaver(tokenSaver)
    writeSettings({ tokenSaver })
  })
  ipcMain.handle('settings:rtkInstalled', () => findOnPath('rtk') !== null)
  ipcMain.handle('usage:advice', () =>
    usageAdvice(
      accountKeys().map((key) => ({ name: accountName(key), configDir: configDirOf(key) })),
      maxRunning
    )
  )
  ipcMain.handle('settings:maxRunning', () => maxRunning)
  ipcMain.handle('settings:setMaxRunning', (_e, max: number) => {
    if (!Number.isInteger(max) || max < 0) return
    maxRunning = max
    writeSettings({ maxRunningAgents: max })
    manager.startQueued()
  })
  ipcMain.handle('settings:notifications', () => notificationPrefs)
  ipcMain.handle('settings:setNotifications', (_e, prefs: NotificationPrefs) => {
    notificationPrefs = normalizePrefs(prefs)
    writeSettings({ notifications: notificationPrefs })
  })
  ipcMain.on('ui:shownFeature', (_e, id: string | null) => {
    shownFeatureId = typeof id === 'string' ? id : null
  })
  ipcMain.handle('usage:turnCosts', () => manager.turnCosts())
  ipcMain.handle('trash:list', () => manager.trashList())
  ipcMain.handle('trash:restore', (_e, id: string) => manager.trashRestore(id))
  ipcMain.handle('trash:discard', (_e, id: string) => manager.trashDiscard(id))
  ipcMain.handle('feature:setPinned', (_e, id: string, pinned: boolean) => manager.setPinned(id, Boolean(pinned)))
  ipcMain.handle('feature:setArchived', (_e, id: string, archived: boolean) => manager.setArchived(id, Boolean(archived)))
  ipcMain.handle('feature:promote', (_e, id: string) => manager.promoteQueued(id))
  ipcMain.handle('usage:windows', () => mergeWindows(polledWindows, reportedWindows))
  ipcMain.handle('usage:warning', () => (usageWarning && isCurrent(usageWarning) ? usageWarning : null))

  ipcMain.handle('sentry:status', async (): Promise<SentryStatus> => {
    const access = sentryAccess()
    if (!access) return { connected: false }
    try {
      return { connected: true, org: access.org, orgName: await sentry.orgName() }
    } catch {
      // Offline or token revoked: the token stays, the issue list will report the actual error.
      return { connected: true, org: access.org }
    }
  })
  ipcMain.handle('sentry:connect', async (_e, input: SentryConnectInput): Promise<SentryStatus> => {
    const access: SentryAccess = { ...parseSentryTarget(input.org, input.host), token: input.token.trim() }
    const orgName = await sentry.orgName(access)
    sentryKey.set(access.token)
    writeSettings({ sentry: { org: access.org, host: access.host } })
    return { connected: true, org: access.org, orgName }
  })
  ipcMain.handle('sentry:disconnect', () => {
    sentryKey.clear()
    writeSettings({ sentry: null })
  })
  ipcMain.handle('sentry:projects', () => sentry.projects())
  ipcMain.handle('sentry:issues', (_e, projectId?: string) => sentry.issues(projectId))
  ipcMain.handle('sentry:eventDetails', (_e, issueId: string) => sentry.eventDetails(issueId))
  ipcMain.handle('crashReporting:get', () => normalizeCrashReporting(readSettings().crashReporting))
  ipcMain.handle('crashReporting:set', (_e, settings: CrashReportingSettings) =>
    writeSettings({ crashReporting: normalizeCrashReporting(settings) })
  )

  ipcMain.handle('linear:status', async (): Promise<LinearStatus> => {
    if (!linearKey.get()) return { connected: false }
    try {
      return { connected: true, userName: await linear.viewerName() }
    } catch {
      // Offline or key revoked: the key stays, the issue list will report the actual error.
      return { connected: true }
    }
  })
  ipcMain.handle('linear:connect', async (_e, apiKey: string): Promise<LinearStatus> => {
    const key = apiKey.trim()
    const userName = await linear.viewerName(key)
    linearKey.set(key)
    return { connected: true, userName }
  })
  ipcMain.handle('linear:disconnect', () => linearKey.clear())
  ipcMain.handle('linear:projects', () => linear.projects())
  ipcMain.handle('linear:issues', (_e, linearProjectId?: string) =>
    linearProjectId ? linear.projectIssues(linearProjectId) : linear.myIssues()
  )

  ipcMain.handle('linear:createIssue', (_e, input: CreateLinearIssueInput) => linear.createIssue(input))
  ipcMain.handle('linear:teamStates', (_e, teamId: string) => linear.teamStates(teamId))
  ipcMain.handle('linear:issueDetails', (_e, issueId: string) => linear.issueDetails(issueId))
  ipcMain.handle('linear:setIssueState', (_e, issueId: string, stateId: string) =>
    linear.setIssueState(issueId, stateId)
  )
  ipcMain.handle('linear:setIssuePriority', (_e, issueId: string, priority: number) =>
    linear.setIssuePriority(issueId, priority)
  )

  ipcMain.handle('feature:setPermissionMode', (_e, id: string, mode: PermissionMode) => {
    if (PERMISSION_MODES.includes(mode)) return manager.setPermissionMode(id, mode)
  })
  ipcMain.handle('feature:setAgentModel', (_e, id: string, model: AgentModel) => {
    if (AGENT_MODELS.includes(model)) return manager.setAgentModel(id, model)
  })

  ipcMain.handle('feature:contextUsage', (_e, id: string) => manager.contextUsage(id))
  ipcMain.handle('feature:slashCommands', (_e, id: string) => manager.slashCommands(id))

  ipcMain.handle('feature:setAgentEffort', (_e, id: string, effort: AgentEffort | null) => {
    if (effort === null || AGENT_EFFORTS.includes(effort)) return manager.setAgentEffort(id, effort)
  })

  ipcMain.handle('files:list', (_e, id: string, dir: string) => listDir(manager.featureRoot(id), dir))
  ipcMain.handle('files:all', (_e, id: string) => worktreeFiles(manager.featureRoot(id)))
  ipcMain.handle('files:read', (_e, id: string, path: string) => readTextFile(manager.featureRoot(id), path))
  ipcMain.handle('files:write', async (_e, id: string, path: string, content: string, mtimeMs: number) => {
    const root = manager.featureRoot(id)
    // The agent may have rewritten the file since the editor loaded it.
    const onDisk = await fileMtime(root, path)
    if (onDisk !== null && onDisk !== mtimeMs) {
      const overwrite = await askConfirm({
        message: t().native.overwriteQuestion(basename(path)),
        detail: t().native.overwriteDetail,
        confirmLabel: t().native.overwrite,
        danger: true
      })
      if (!overwrite) return null
    }
    return writeTextFile(root, path, content)
  })
  ipcMain.handle('files:create', (_e, id: string, dir: string, name: string, isDirectory: boolean) =>
    createEntry(manager.featureRoot(id), dir, name, isDirectory)
  )
  ipcMain.handle('files:rename', (_e, id: string, path: string, name: string) => renameEntry(manager.featureRoot(id), path, name))
  ipcMain.handle('files:delete', async (_e, id: string, path: string) => {
    const root = manager.featureRoot(id)
    const target = await resolveInside(root, path)
    if (target === (await resolveInside(root, ''))) throw new Error('The worktree itself cannot be deleted')
    const confirmed = await askConfirm({
      message: t().native.deleteEntryQuestion(basename(path)),
      detail: t().native.deleteEntryDetail,
      confirmLabel: t().common.delete,
      danger: true
    })
    if (confirmed) await shell.trashItem(target)
    return confirmed
  })
  ipcMain.handle('files:confirmDiscard', (_e, name: string) =>
    askConfirm({
      message: t().native.discardQuestion(name),
      detail: t().native.discardDetail,
      confirmLabel: t().native.discard,
      danger: true
    })
  )
  ipcMain.handle('files:watch', (_e, id: string) => watchers.watch(id, manager.featureRoot(id)))
  ipcMain.handle('files:unwatch', (_e, id: string) => watchers.unwatch(id))

  ipcMain.handle('git:status', (_e, id: string) => manager.gitStatus(id))
  ipcMain.handle('git:head', (_e, id: string, path: string, ref?: string) => headContent(manager.featureRoot(id), path, ref))
  ipcMain.handle('git:turnChanges', (_e, id: string) => manager.turnChanges(id))
  ipcMain.handle('git:log', (_e, id: string, limit: number) => gitLog(manager.featureRoot(id), limit))
  ipcMain.handle('git:commitFiles', (_e, id: string, hash: string, from?: string) => commitFiles(manager.featureRoot(id), hash, from))
  ipcMain.handle('git:mergePreview', (_e, id: string) => mergePreview(manager.featureRoot(id), manager.pullBranchOf(id)))
  ipcMain.handle('git:commitAction', async (_e, id: string, hash: string, action: CommitAction, name?: string) => {
    await manager.commitAction(id, hash, action, name)
    send('git:changed', id)
  })
  ipcMain.handle('git:turns', (_e, id: string) => manager.agentTurns(id))
  ipcMain.handle('git:branches', (_e, id: string) => manager.gitBranches(id))
  ipcMain.handle('git:switch', async (_e, id: string, branch: string) => {
    await manager.switchBranch(id, branch)
    send('git:changed', id)
  })
  ipcMain.handle('git:commit', async (_e, id: string, message: string, paths: string[]) => {
    await manager.commitChanges(id, message, paths)
    send('git:changed', id)
  })
  ipcMain.handle('git:draftCommit', async (_e, id: string, paths: string[]) => {
    const root = manager.featureRoot(id)
    drafting.get(id)?.abort()
    const abort = new AbortController()
    drafting.set(id, abort)
    try {
      return await draftCommitMessage(root, paths, abort)
    } finally {
      if (drafting.get(id) === abort) drafting.delete(id)
    }
  })
  ipcMain.on('git:cancelDraftCommit', (_e, id: string) => drafting.get(id)?.abort())
  ipcMain.handle('pr:status', (_e, id: string) => manager.pullRequestStatus(id))
  ipcMain.handle('pr:merge', async (_e, id: string, method: MergeMethod) => {
    if (!['squash', 'merge', 'rebase'].includes(method)) return false
    const feature = manager.getState().features.find((f) => f.id === id)
    const confirmed = await askConfirm({
      message: t().native.mergeQuestion(feature?.title ?? ''),
      detail: t().native.mergeDetail,
      confirmLabel: t().pr.merge,
      danger: false
    })
    if (!confirmed) return false
    await manager.mergePullRequest(id, method)
    send('git:changed', id)
    return true
  })
  ipcMain.handle('pr:fixChecks', (_e, id: string) => manager.fixChecks(id))
  ipcMain.handle('pr:support', (_e, id: string) => pullRequestSupport(manager.featureRoot(id)))
  ipcMain.handle('pr:bases', async (_e, id: string) => {
    const root = manager.featureRoot(id)
    const [branches, base] = await Promise.all([remoteBranches(root), baseBranch(root, manager.pullBranchOf(id))])
    return { branches, base }
  })
  ipcMain.handle('pr:draft', (_e, id: string, base?: string) =>
    cancellable(draftingPrs, id, (abort) => draftPullRequest(manager.featureRoot(id), abort, base ?? manager.pullBranchOf(id)))
  )
  ipcMain.on('pr:cancelDraft', (_e, id: string) => draftingPrs.get(id)?.abort())
  ipcMain.handle('pr:create', async (_e, id: string, draft: PullRequestDraft) => {
    const url = await manager.createPullRequest(id, draft)
    send('git:changed', id)
    return url
  })
  ipcMain.handle('handoff:draft', (_e, id: string) => {
    const feature = manager.getState().features.find((f) => f.id === id)
    if (!feature) throw new Error(t().errors.unknownFeature)
    return cancellable(draftingHandoffs, id, (abort) =>
      draftHandoff(feature.worktreePath, t().handoff.title(feature.title), manager.getEvents(id), abort)
    )
  })
  ipcMain.on('handoff:cancelDraft', (_e, id: string) => draftingHandoffs.get(id)?.abort())
  ipcMain.handle('handoff:continue', (_e, id: string, handoff: HandoffDraft) => manager.continueFeature(id, handoff))
  ipcMain.handle('git:pull', async (_e, id: string) => {
    await manager.pull(id)
    send('git:changed', id)
  })
  ipcMain.handle('git:push', async (_e, id: string) => {
    await manager.push(id)
    send('git:changed', id)
  })
  ipcMain.handle('git:checkConflicts', (_e, id: string) => manager.checkConflicts(id))
  ipcMain.handle('git:resolveConflicts', async (_e, id: string, target: string) => {
    try {
      return await cancellable(resolving, id, (abort) => manager.resolveConflicts(id, target, abort))
    } finally {
      send('git:changed', id)
    }
  })
  ipcMain.on('git:cancelResolveConflicts', (_e, id: string) => resolving.get(id)?.abort())
  ipcMain.handle('git:finishMerge', async (_e, id: string, edits: ConflictEdit[]) => {
    try {
      await manager.finishMerge(id, edits)
    } finally {
      send('git:changed', id)
    }
  })
  ipcMain.handle('git:abortMerge', async (_e, id: string) => {
    await manager.abortMerge(id)
    send('git:changed', id)
  })
  ipcMain.handle('git:watch', (_e, id: string) => {
    const root = manager.featureRoot(id)
    const gitDir = gitDirOf(root)
    gitTreeWatchers.watch(id, root)
    if (gitDir) gitDirWatchers.watch(id, gitDir)
  })
  ipcMain.handle('git:unwatch', (_e, id: string) => unwatchGit(id))

  ipcMain.handle('terminal:open', async (_e, target: TerminalTarget, commandId?: string, resume?: boolean) => {
    const { projects, features } = manager.getState()
    const feature = 'featureId' in target ? features.find((f) => f.id === target.featureId) : null
    if ('featureId' in target && !feature) throw new Error(t().errors.unknownFeature)
    const project = projects.find((p) => p.id === (feature ? feature.projectId : (target as { projectId: string }).projectId))
    if (!project) throw new Error(t().errors.unknownProject)
    // Looked up here: only a command the user configured is ever typed for them.
    const launch = commandId ? project.commands.find((c) => c.id === commandId) : undefined
    if (commandId && !launch) throw new Error(t().errors.unknownCommand)
    if (resume) {
      if (!feature?.sessionId) throw new Error(t().errors.noConversation)
      await manager.beginCli(feature.id)
      // The session id comes from the Claude SDK, never from the user: still quoted, as it lands in a shell.
      const dir = configDirOf(feature.accountId)
      const login = dir ? `CLAUDE_CONFIG_DIR='${dir.replace(/'/g, `'\\''`)}' ` : ''
      const command = `${login}claude --resume '${feature.sessionId}' --model ${feature.agentModel} --permission-mode ${feature.permissionMode}`
      return terminals.open({ projectId: project.id, featureId: feature.id, cwd: feature.worktreePath }, { id: 'resume', name: 'claude', command })
    }
    return terminals.open(
      { projectId: project.id, featureId: feature?.id ?? null, cwd: feature ? feature.worktreePath : project.path },
      launch
    )
  })
  ipcMain.handle('feature:cliEnd', (_e, id: string) => manager.endCli(id))
  ipcMain.on('terminal:write', (_e, id: string, data: string) => terminals.write(id, data))
  ipcMain.on('terminal:resize', (_e, id: string, cols: number, rows: number) => terminals.resize(id, cols, rows))
  ipcMain.handle('terminal:close', (_e, id: string) => terminals.close(id))

  ipcMain.handle('feature:reveal', (_e, id: string) => {
    const feature = manager.getState().features.find((f) => f.id === id)
    if (feature) void shell.openPath(feature.worktreePath)
  })
}

app.setName(APP_NAME)
// setName would move the browser storage to a new folder and leave the old one behind.
app.setPath('userData', namedFolder(app.getPath('appData'), USER_DATA_NAME, LEGACY_USER_DATA_NAME))

void app.whenReady().then(() => {
  mkdirSync(dataDir, { recursive: true })
  lang = loadLanguage()
  customThemes = sanitizeThemes(readSettings().customThemes)
  applyTheme(themeById(readSettings().theme, customThemes))
  maxRunning = loadMaxRunning()
  autoContinue = readSettings().autoContinue === true
  removeWorktreeOnArchive = readSettings().removeWorktreeOnArchive === true
  tokenSaver = normalizeTokenSaver(readSettings().tokenSaver)
  setTokenSaver(tokenSaver)
  autoRemoveMerged = readSettings().autoRemoveMerged === true
  notificationPrefs = normalizePrefs(readSettings().notifications)
  claudeAccounts = normalizeAccounts(readSettings().claudeAccounts, readSettings().activeClaudeAccount)
  setAccounts(claudeAccounts.accounts, claudeAccounts.activeId)
  store = new Store(join(dataDir, 'state.db'))
  qaMonitor = new QaMonitor(store, () => lang, (run) => send('qa:run', run))
  manager = new Manager(store, join(dataDir, 'worktrees'), join(dataDir, 'attachments'), join(dataDir, 'trash'), linear, t, () => maxRunning, {
    event: (ev) => send('event', ev),
    feature: (f) => send('feature', f),
    featureRemoved: (id) => send('feature:removed', id),
    projectRemoved: (id) => send('project:removed', id),
    stream: (id, text) => send('stream', id, text),
    backgroundTasks: (id, tasks) => send('background', id, tasks),
    attention: (f) => {
      notify(f)
      if (f.status === 'done') void qaMonitor.featureDone(f)
    },
    pullRequest: notify,
    usageWarning: warnUsage,
    usageWindows: setUsageWindows,
    usageSpent: refreshUsage,
    limitLifted: (stopped) => void continueLimited(stopped)
  })
  manager.splitWork = readSettings().splitWork !== false
  manager.removeWorktreeOnArchive = removeWorktreeOnArchive
  const storedIcon = readSettings().appIcon as AppIcon
  applyAppIcon(APP_ICONS.includes(storedIcon) ? storedIcon : APP_ICONS[0], true)
  registerIpc()
  createWindow()
  void pollUsage()
  setInterval(() => void pollUsage(), USAGE_POLL_MS)
  setTimeout(() => void refreshUpdate(), 5000)
  setInterval(() => void refreshUpdate(), UPDATE_CHECK_INTERVAL_MS)
  void manager.trashList()
  void removeMergedFeatures()
  setInterval(() => void removeMergedFeatures(), MERGED_SWEEP_INTERVAL_MS)
  void manager.refreshPullRequests()
  setInterval(() => void manager.refreshPullRequests(), PR_POLL_MS)
  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) createWindow()
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit()
})

app.on('before-quit', () => {
  manager?.shutdown()
  qaMonitor?.shutdown()
  releaseWindowResources()
})
