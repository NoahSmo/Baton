import { useCallback, useEffect, useRef, useState } from 'react'
import { DICTS, langFromLocale, type Lang } from '../../shared/i18n'
import { arrangeFeatures, neighbour, nextWaiting, SIDEBAR_SORTS, type SidebarSort } from '../../shared/features'
import { linksFromLabels } from '../../shared/linear'
import { resolveShortcut, shortcutLabel } from '../../shared/shortcuts'
import type { BackgroundTask, Feature, FeatureStatus, LinearIssue, LinearStatus, Project, PromptTemplate, QaRun, SentryStatus, StoredEvent, UpdateInfo } from '../../shared/types'
import { BoardView, ISSUE_SOURCES, type IssueSource } from './BoardView'
import { ContinueDialog } from './ContinueDialog'
import { CommandPalette, type PaletteEntry } from './CommandPalette'
import { ConfirmHost } from './ConfirmHost'
import { DialogFocus } from './DialogFocus'
import { ContextMenuHost } from './ContextMenuHost'
import { EditorPane, type EditorPanel } from './EditorPane'
import { FeatureView, type MessageJump } from './FeatureView'
import { MessageSearchDialog } from './MessageSearchDialog'
import type { FileTarget } from '../../shared/filePaths'
import { canShip } from './GitActions'
import { LaunchDialog } from './LaunchDialog'
import { QaDialog } from './QaDialog'
import { LangContext } from './i18n'
import { LinearDialog } from './LinearDialog'
import { SentryDialog } from './SentryDialog'
import type { BoardKind } from '../../shared/kanban'
import { NewFeatureDialog } from './NewFeatureDialog'
import { IS_MAC } from './platform'
import { ProjectDialog } from './ProjectDialog'
import { ProjectRail } from './ProjectRail'
import { useRailLayout } from './useRailLayout'
import { Sidebar } from './Sidebar'
import { StatusBar } from './StatusBar'
import { TemplatesDialog } from './TemplatesDialog'
import { TerminalPanel } from './TerminalPanel'
import { TopBar } from './TopBar'
import { SettingsDialog, type SettingsSection } from './SettingsDialog'
import { pendingRequest } from './transcript'
import { UpdateDialog } from './UpdateDialog'
import { UsageDialog } from './UsageDialog'
import { usePersisted } from './usePersisted'
import { useGitStatus } from './useGitStatus'
import { useMediaQuery } from './useMediaQuery'
import { useResize } from './useResize'

/** Stable empty list, so features without background work do not re-render on every update. */
const NO_TASKS: BackgroundTask[] = []
const SIDEBAR_WIDTH = 64 + 300
/** Room the conversation keeps when the editor is dragged wide. */
const MIN_CHAT_WIDTH = 340
/** Room the conversation keeps when the editor, stacked below it, is dragged tall. */
const MIN_CHAT_HEIGHT = 240
/** Top bar and status bar. */
const CHROME_HEIGHT = 48 + 28
/** How long the pointer rests on the left edge before the drawer opens, and away from it before it closes. */
const NAV_EDGE_OPEN_MS = 150
const NAV_EDGE_CLOSE_MS = 300

/** Where the conversation column starts: the sidebar narrows on small windows. */
function sidebarRight(): number {
  if (document.querySelector('.app.compact')) return 0
  const edge = document.querySelector('.app.sidebar-hidden .rail') ?? document.querySelector('.app .sidebar')
  return edge ? edge.getBoundingClientRect().right : SIDEBAR_WIDTH
}

type Dialog =
  | { kind: 'feature'; project?: Project; issue?: LinearIssue; repositories?: Project[] }
  | { kind: 'update' }
  /** `back` is the dialog that opened the settings, shown again when they close. */
  | { kind: 'settings'; section?: SettingsSection; back?: Dialog }
  | { kind: 'launch'; project: Project }
  | { kind: 'qa'; project: Project }
  | { kind: 'templates'; project: Project }
  | { kind: 'usage' }
  | { kind: 'palette' }
  | { kind: 'messages'; query: string }
  | { kind: 'continue'; feature: Feature }
  | { kind: 'project'; project?: Project } | { kind: 'linear' } | { kind: 'sentry' } | null

export function App() {
  const [projects, setProjects] = useState<Project[]>([])
  const rail = useRailLayout(projects)
  /** Projects as the rail lists them: what the number shortcuts and the palette follow. */
  const railProjects = rail.order.flatMap((id) => projects.find((p) => p.id === id) ?? [])
  const [features, setFeatures] = useState<Feature[]>([])
  const [qaRuns, setQaRuns] = useState<QaRun[]>([])
  const [activeProjectId, setActiveProjectId] = useState<string | null>(null)
  /** Each project tab remembers the feature it was showing. */
  const [selected, setSelected] = useState<Record<string, string>>({})
  const [events, setEvents] = useState<Record<string, StoredEvent[]>>({})
  const [background, setBackground] = useState<Record<string, BackgroundTask[]>>({})
  const [streams, setStreams] = useState<Record<string, string>>({})
  const [linear, setLinear] = useState<LinearStatus>({ connected: false })
  const [sentry, setSentry] = useState<SentryStatus>({ connected: false })
  const [issueSource, setIssueSource] = usePersisted<IssueSource>('issue-source', 'linear', ISSUE_SOURCES)
  const [dialog, setDialog] = useState<Dialog>(null)
  // The project dialog stays open under the settings it sent to the accounts, so its edits survive the trip.
  const projectDialog = dialog?.kind === 'project' ? dialog : dialog?.kind === 'settings' && dialog.back?.kind === 'project' ? dialog.back : null
  /** The Kanban or Linear tab is showing instead of the conversation. */
  const [board, setBoard] = useState<BoardKind | null>(null)
  /** The sidebar's room for the board's Linear projects. */
  const [boardSlot, setBoardSlot] = useState<HTMLElement | null>(null)
  /** Features that got an editor; each stays mounted once shown, which keeps its open files. */
  const [editors, setEditors] = useState<Record<string, boolean>>({})
  /** The right panel is docked beside the conversation unless the user folds it. */
  const [panelOpen, setPanelOpen] = useState(() => localStorage.getItem('panel-open') !== 'false')
  const [editorPanel, setEditorPanel] = useState<EditorPanel>('changes')
  /** Last file opened from a conversation. */
  const [fileRequest, setFileRequest] = useState<(FileTarget & { featureId: string; id: number }) | null>(null)
  /** Message to show, picked from a search across conversations. */
  const [jump, setJump] = useState<MessageJump | null>(null)
  const [sharedTemplates, setSharedTemplates] = useState<PromptTemplate[]>([])
  /** Whether each agent's terminal panel is up, keyed by feature, or by project when it has none. */
  const [terminalPanels, setTerminalPanels] = useState<Record<string, boolean>>({})
  /** Agent being linked to an issue. */
  const [linkingId, setLinkingId] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState<FeatureStatus[]>([])
  const [sort, setSort] = usePersisted<SidebarSort>('sidebar-sort', 'status', SIDEBAR_SORTS)
  const [editorWidth, startEditorResize] = useResize({
    key: 'editor-width',
    initial: 520,
    min: 360,
    max: () => window.innerWidth - sidebarRight() - MIN_CHAT_WIDTH,
    edge: 'left'
  })
  /** A small window keeps the conversation full width: projects and agents slide in from a drawer. */
  const compact = useMediaQuery('(max-width: 1099px)')
  const [navOpen, setNavOpen] = useState(false)
  const drawer = compact && navOpen
  /** Opened by bringing the pointer to the left edge: it closes again once the pointer moves away. */
  const navByHover = useRef(false)
  const hoverTimer = useRef<number | undefined>(undefined)
  const clearHoverTimer = () => window.clearTimeout(hoverTimer.current)
  const closeNav = () => {
    clearHoverTimer()
    navByHover.current = false
    setNavOpen(false)
  }
  /** A short pause, so the pointer passing by the edge on its way elsewhere opens nothing. */
  const hoverNav = (open: boolean) => {
    clearHoverTimer()
    hoverTimer.current = window.setTimeout(() => {
      navByHover.current = open
      setNavOpen(open)
    }, open ? NAV_EDGE_OPEN_MS : NAV_EDGE_CLOSE_MS)
  }
  useEffect(() => clearHoverTimer, [])
  /** A large window shows the agents beside the conversation unless the user hides them. */
  const [sidebarShown, setSidebarShown] = useState(() => localStorage.getItem('sidebar-shown') !== 'false')
  const toggleNav = () => {
    if (compact) {
      clearHoverTimer()
      navByHover.current = false
      setNavOpen((open) => !open)
      return
    }
    setSidebarShown((shown) => {
      localStorage.setItem('sidebar-shown', String(!shown))
      return !shown
    })
  }
  useEffect(() => {
    if (!drawer) return
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || dialog) return
      e.stopPropagation()
      setNavOpen(false)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [drawer, dialog])
  /** A portrait window has no width to spare: the editor goes under the conversation instead of beside it. */
  const stacked = useMediaQuery('(orientation: portrait)')
  const [editorHeight, startEditorHeightResize] = useResize({
    key: 'editor-height',
    initial: 420,
    min: 200,
    max: () => window.innerHeight - CHROME_HEIGHT - MIN_CHAT_HEIGHT,
    edge: 'top'
  })
  const [terminalHeight, startTerminalResize] = useResize({
    key: 'terminal-height',
    initial: 260,
    min: 120,
    max: () => window.innerHeight - 260,
    edge: 'top'
  })

  function goToProject(id: string) {
    setBoard(null)
    setActiveProjectId(id)
  }
  // System language until the stored choice arrives from the main process.
  const [lang, setLang] = useState<Lang>(() => langFromLocale(navigator.language))
  const t = DICTS[lang]

  const [version, setVersion] = useState('')
  const [update, setUpdate] = useState<UpdateInfo | null>(null)

  useEffect(() => {
    void window.api.getLanguage().then(setLang)
    void window.api.getVersion().then(setVersion)
    void window.api.getUpdate().then(setUpdate)
    const offUpdate = window.api.onUpdate((next) => {
      setUpdate(next)
      // Ask on our own, unless the user declined this version or is in the middle of something else.
      // On macOS it downloads quietly first: the question is whether to restart, once it is ready.
      const quiet = next.installMode === 'mac-zip' && next.progress?.phase !== 'ready'
      if (!next.dismissed && !quiet) setDialog((open) => open ?? { kind: 'update' })
    })
    const offProgress = window.api.onUpdateProgress((progress) => {
      setUpdate((current) => current && { ...current, progress })
      if (progress.phase === 'ready') setDialog((open) => open ?? { kind: 'update' })
    })
    return () => {
      offUpdate()
      offProgress()
    }
  }, [])

  useEffect(() => {
    document.documentElement.lang = lang
  }, [lang])

  // Repositories linked through Linear labels move to the Linear projects carrying them, once Linear answers.
  const migratingLabels = useRef(false)
  useEffect(() => {
    const legacy = projects.filter((p) => p.linearLabels.length)
    if (!linear.connected || !legacy.length || migratingLabels.current) return
    migratingLabels.current = true
    void window.api
      .linearProjects()
      .then(async (all) => {
        for (const p of legacy) {
          const known = new Set(p.linearProjects.map((l) => l.id))
          const links = [...p.linearProjects, ...linksFromLabels(p.linearLabels, all).filter((l) => !known.has(l.id))]
          upsertProject(await window.api.updateProject(p.id, { name: p.name, color: p.color, image: p.image, linearProjects: links, worktrees: p.worktrees, pullBranch: p.pullBranch, accountIds: p.accountIds }))
        }
      })
      .catch(() => {})
      .finally(() => {
        migratingLabels.current = false
      })
  }, [linear.connected, projects])

  function changeLanguage(next: Lang) {
    setLang(next)
    void window.api.setLanguage(next)
  }

  useEffect(() => {
    void window.api.linearStatus().then(setLinear)
    void window.api.sentryStatus().then(setSentry)
    void window.api.getState().then((s) => {
      setProjects(s.projects)
      setFeatures(s.features)
      setActiveProjectId((cur) => cur ?? s.projects[0]?.id ?? null)
    })
    void window.api.listQaRuns().then(setQaRuns)
    void window.api.getSharedTemplates().then(setSharedTemplates)
    const offs = [
      window.api.onQaRun((run) =>
        setQaRuns((list) => (list.some((x) => x.id === run.id) ? list.map((x) => (x.id === run.id ? run : x)) : [run, ...list]))
      ),
      window.api.onFeature((f) =>
        setFeatures((list) => (list.some((x) => x.id === f.id) ? list.map((x) => (x.id === f.id ? f : x)) : [f, ...list]))
      ),
      window.api.onFeatureRemoved((id) => setFeatures((list) => list.filter((f) => f.id !== id))),
      window.api.onProjectRemoved((id) => {
        setProjects((list) => {
          const rest = list.filter((p) => p.id !== id)
          setActiveProjectId((cur) => (cur === id ? (rest[0]?.id ?? null) : cur))
          return rest
        })
      }),
      window.api.onEvent((ev) =>
        setEvents((all) => {
          const list = all[ev.featureId]
          // Not loaded yet: the full journal is fetched when the feature is opened.
          if (!list || list.some((e) => e.seq === ev.seq)) return all
          return { ...all, [ev.featureId]: [...list, ev] }
        })
      ),
      window.api.onStream((id, text) => setStreams((s) => ({ ...s, [id]: text }))),
      window.api.onBackgroundTasks((id, tasks) => setBackground((b) => ({ ...b, [id]: tasks })))
    ]
    return () => offs.forEach((off) => off())
  }, [])

  function showFeature(feature: Feature) {
    goToProject(feature.projectId)
    setSelected((all) => ({ ...all, [feature.projectId]: feature.id }))
  }

  // Clicking a notification brings its feature up, whichever tab it lives in.
  useEffect(
    () =>
      window.api.onFocusFeature((id) => {
        const feature = features.find((f) => f.id === id)
        if (feature) showFeature(feature)
      }),
    [features]
  )

  const project = projects.find((p) => p.id === activeProjectId) ?? null
  const projectFeatures = features.filter((f) => f.projectId === activeProjectId)
  const feature = projectFeatures.find((f) => f.id === selected[activeProjectId ?? '']) ?? projectFeatures[0] ?? null

  useEffect(() => {
    if (!feature || events[feature.id]) return
    const id = feature.id
    void window.api.getEvents(id).then((list) => setEvents((all) => ({ ...all, [id]: list })))
  }, [feature, events])

  const terminalKey = feature?.id ?? project?.id ?? ''
  const terminalOpen = Boolean(terminalPanels[terminalKey])
  const setTerminalOpen = (open: boolean | ((open: boolean) => boolean)) =>
    setTerminalPanels((all) => ({ ...all, [terminalKey]: typeof open === 'function' ? open(Boolean(all[terminalKey])) : open }))

  const git = useGitStatus(feature?.id ?? null)

  const boardKind = project ? board : null
  const boardShown = boardKind !== null

  // Every agent shown gets its editor, mounted for good so open files survive a switch.
  useEffect(() => {
    if (feature && !(feature.id in editors)) setEditors((all) => ({ ...all, [feature.id]: true }))
  }, [feature, editors])

  const toggleEditor = (_id?: string) =>
    setPanelOpen((open) => {
      localStorage.setItem('panel-open', String(!open))
      return !open
    })

  const shownFeatureId = feature?.id
  const openFile = useCallback(
    (target: FileTarget) => {
      if (!shownFeatureId) return
      setPanelOpen(true)
      setEditorPanel('files')
      setFileRequest((last) => ({ ...target, featureId: shownFeatureId, id: (last?.id ?? 0) + 1 }))
    },
    [shownFeatureId]
  )

  /** Lets the sidebar rename an agent, once its row can be seen. */
  function renameInSidebar(target: Feature) {
    setQuery('')
    setStatusFilter([])
    if (compact ? !navOpen : !sidebarShown) toggleNav()
    setTimeout(() => window.dispatchEvent(new CustomEvent('baton:rename', { detail: target.id })), 50)
  }

  // The main process decides whether a notification is worth it, and needs to know what is on screen.
  const shownId = boardShown ? null : (feature?.id ?? null)
  useEffect(() => window.api.reportShownFeature(shownId), [shownId])

  /** The agents in the order the sidebar lists them, which is the order ⌘[ and ⌘] walk through. */
  const listed = arrangeFeatures(projectFeatures, { query, statuses: statusFilter, sort }).shown

  function goToNextWaiting() {
    const next = nextWaiting(features, shownId)
    if (next) showFeature(next)
  }

  // Keyboard shortcuts read the latest state through a ref: the listener is attached once.
  const shortcutContext = useRef({ dialog: null as Dialog, dialogOpen: false, boardShown: false, project, feature, listed, projects: railProjects, events })
  shortcutContext.current = { dialog, dialogOpen: dialog !== null, boardShown, project, feature, listed, projects: railProjects, events }
  const actions = useRef({ showFeature, goToProject, goToNextWaiting, toggleEditor, toggleNav, openNewFeature: () => setDialog({ kind: 'feature' }) })
  actions.current = { showFeature, goToProject, goToNextWaiting, toggleEditor, toggleNav, openNewFeature: () => setDialog({ kind: 'feature' }) }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const action = resolveShortcut(e, IS_MAC)
      if (!action) return
      const ctx = shortcutContext.current
      const target = e.target instanceof Element ? e.target : null
      // Ctrl combos belong to the shell of a focused terminal, outside macOS; the editor keeps its own bracket and find keys.
      if (!IS_MAC && target?.closest('.xterm')) return
      if (target?.closest('.cm-editor') && ['prevFeature', 'nextFeature', 'searchConversation', 'approve'].includes(action)) return
      // The palette's own key closes it; every other dialog keeps the shortcuts to itself.
      if (ctx.dialogOpen && !(action === 'palette' && ctx.dialog?.kind === 'palette')) return
      const run = (fn: () => void) => {
        e.preventDefault()
        e.stopPropagation()
        fn()
      }
      if (action.startsWith('project:')) {
        const target = ctx.projects[Number(action.slice(8)) - 1]
        if (target) run(() => actions.current.goToProject(target.id))
        return
      }
      switch (action) {
        case 'palette':
          return run(() => setDialog((open) => (open?.kind === 'palette' ? null : { kind: 'palette' })))
        case 'searchMessages':
          return run(() => setDialog({ kind: 'messages', query: '' }))
        case 'newFeature':
          if (ctx.project && !ctx.boardShown) run(actions.current.openNewFeature)
          return
        case 'nextWaiting':
          return run(actions.current.goToNextWaiting)
        case 'prevFeature':
        case 'nextFeature': {
          const to = neighbour(ctx.listed, ctx.feature?.id ?? null, action === 'nextFeature' ? 1 : -1)
          if (to && !ctx.boardShown) run(() => actions.current.showFeature(to))
          return
        }
        case 'toggleEditor':
          if (ctx.feature && !ctx.boardShown) run(() => actions.current.toggleEditor(ctx.feature!.id))
          return
        case 'toggleSidebar':
          return run(actions.current.toggleNav)
        case 'approve': {
          // Without a request to settle, the key keeps sending the message as before.
          const pending = ctx.feature && !ctx.boardShown ? pendingRequest(ctx.events[ctx.feature.id] ?? []) : null
          if (pending && ctx.feature) run(() => void window.api.respondPermission(ctx.feature!.id, pending.requestId, { behavior: 'allow' }))
          return
        }
        case 'ship':
          if (ctx.feature && !ctx.boardShown) run(() => window.dispatchEvent(new Event('baton:ship')))
          return
        case 'searchSidebar':
          if (ctx.project && !ctx.boardShown) run(() => window.dispatchEvent(new Event('baton:search-sidebar')))
          return
        case 'searchConversation':
          if (ctx.feature && !ctx.boardShown) run(() => window.dispatchEvent(new Event('baton:find')))
          return
      }
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [])

  // Ctrl+` as in most editors. Captured, or a focused terminal would take the key.
  useEffect(() => {
    if (!project || boardShown) return
    const onKey = (e: KeyboardEvent) => {
      if (!e.ctrlKey || e.metaKey || e.altKey || e.code !== 'Backquote') return
      e.preventDefault()
      e.stopPropagation()
      setTerminalOpen((open) => !open)
    }
    window.addEventListener('keydown', onKey, true)
    return () => window.removeEventListener('keydown', onKey, true)
  }, [terminalKey, boardShown])

  /** Everything the palette offers: agents of every project, other projects, and the app's commands. */
  function paletteEntries(): PaletteEntry[] {
    const name = (id: string) => projects.find((p) => p.id === id)?.name ?? ''
    const agents = [...features].sort((a, b) => Number(a.archived ?? false) - Number(b.archived ?? false))
    const commands: PaletteEntry[] = []
    const command = (id: string, label: string, shortcut: string | null, run: () => void) =>
      commands.push({ id: `cmd:${id}`, group: 'commands', label, hint: shortcut ?? undefined, run })
    if (project && !boardShown) command('new', t.sidebar.newFeature, shortcutLabel('newFeature', IS_MAC), () => setDialog({ kind: 'feature' }))
    if (features.some((f) => f.status === 'waiting')) command('waiting', t.palette.waiting, shortcutLabel('nextWaiting', IS_MAC), goToNextWaiting)
    if (feature && !boardShown) command('editor', t.palette.editor, shortcutLabel('toggleEditor', IS_MAC), () => toggleEditor(feature.id))
    if (project && !boardShown) command('terminal', t.palette.terminal, '⌃`', () => setTerminalOpen((open) => !open))
    if (feature && !boardShown && canShip(feature, git)) command('ship', t.palette.ship, shortcutLabel('ship', IS_MAC), () => window.dispatchEvent(new Event('baton:ship')))
    if (feature?.prUrl && !boardShown) command('merge', t.palette.merge, null, () => window.dispatchEvent(new Event('baton:merge')))
    command('messages', t.palette.messages, shortcutLabel('searchMessages', IS_MAC), () => setDialog({ kind: 'messages', query: '' }))
    if (feature && !boardShown) {
      const { id, title, archived, status } = feature
      if (['working', 'waiting', 'queued'].includes(status)) command('stop', t.palette.stop(title), null, () => void window.api.interrupt(id))
      // The rows of the archive are folded away.
      if (!archived) command('rename', t.palette.rename(title), null, () => renameInSidebar(feature))
      command('archive', archived ? t.palette.unarchive(title) : t.palette.archive(title), null, () => void window.api.setFeatureArchived(id, !archived))
    }
    if (project) command('kanban', t.palette.kanban, null, () => setBoard('kanban'))
    if (project) command('linear', t.palette.linear, null, () => {
      setIssueSource('linear')
      setBoard('linear')
    })
    command('sentry', t.palette.sentry, null, () => {
      if (!project || !sentry.connected) return setDialog({ kind: 'sentry' })
      setIssueSource('sentry')
      setBoard('linear')
    })
    command('usage', t.palette.usage, null, () => setDialog({ kind: 'usage' }))
    command('settings', t.palette.settings, null, () => setDialog({ kind: 'settings' }))
    return [
      ...agents.map((f): PaletteEntry => ({
        id: `feature:${f.id}`,
        group: 'agents',
        label: f.title,
        keywords: `${f.branch} ${f.linear?.identifier ?? ''} ${name(f.projectId)}`,
        hint: projects.length > 1 ? name(f.projectId) : undefined,
        status: f.status,
        run: () => showFeature(f)
      })),
      ...railProjects
        .filter((p) => p.id !== activeProjectId || boardShown)
        .map((p): PaletteEntry => ({ id: `project:${p.id}`, group: 'projects', label: p.name, run: () => goToProject(p.id) })),
      ...commands
    ]
  }

  function upsertProject(saved: Project) {
    setProjects((list) => (list.some((p) => p.id === saved.id) ? list.map((p) => (p.id === saved.id ? saved : p)) : [...list, saved]))
  }

  /** A repository has one main repository per Linear project: saving one can unflag another, so reload them all. */
  function refreshProjects() {
    void window.api.getState().then((s) => setProjects(s.projects))
  }

  function onProjectSaved(saved: Project) {
    upsertProject(saved)
    refreshProjects()
    goToProject(saved.id)
    setDialog(null)
  }

  return (
    <LangContext.Provider value={lang}>
    <div className={`app${compact ? ' compact' : ''}${drawer ? ' nav-open' : ''}${!compact && !sidebarShown ? ' sidebar-hidden' : ''}`}>
      <TopBar
        project={project}
        onSearch={() => setDialog({ kind: 'palette' })}
        searchShortcut={shortcutLabel('palette', IS_MAC)}
        editor={feature && !boardShown ? { open: panelOpen, toggle: toggleEditor } : undefined}
        nav={{
          open: compact ? navOpen : sidebarShown,
          toggle: toggleNav,
          shortcut: shortcutLabel('toggleSidebar', IS_MAC),
          waiting: features.filter((f) => f.status === 'waiting').length
        }}
      />
      {compact && !navOpen && !dialog && <div className="nav-edge" aria-hidden="true" onMouseEnter={() => hoverNav(true)} onMouseLeave={clearHoverTimer} />}
      {drawer && (
        <div
          className="nav-scrim"
          onClick={closeNav}
          onMouseEnter={() => navByHover.current && hoverNav(false)}
          onMouseLeave={() => navByHover.current && clearHoverTimer()}
        />
      )}
      <ProjectRail
        projects={projects}
        rail={rail}
        features={features}
        activeId={activeProjectId}
        onSelect={goToProject}
        onNew={() => setDialog({ kind: 'project' })}
        onOpenUsage={() => setDialog({ kind: 'usage' })}
        onOpenSettings={() => setDialog({ kind: 'settings' })}
        onMenuAction={(target, action) => {
          goToProject(target.id)
          if (action === 'new-feature') setDialog({ kind: 'feature' })
          if (action === 'project-settings') setDialog({ kind: 'project', project: target })
        }}
      />

      {project ? (
        <div className="project-view">
          <Sidebar
            project={project}
            features={projectFeatures}
            selectedId={feature?.id ?? null}
            board={boardKind}
            onBoard={(kind) => {
              setBoard(kind)
              closeNav()
            }}
            onBoardSlot={setBoardSlot}
            onSelect={(f) => {
              setBoard(null)
              showFeature(f)
              closeNav()
            }}
            onNew={() => {
              closeNav()
              setDialog({ kind: 'feature' })
            }}
            onLink={(f) => {
              showFeature(f)
              setLinkingId(f.id)
            }}
            onEditProject={() => setDialog({ kind: 'project', project })}
            onEditCommands={() => setDialog({ kind: 'launch', project })}
            onOpenQa={() => setDialog({ kind: 'qa', project })}
            qaRuns={qaRuns.filter((r) => r.projectId === project.id)}
            onEditTemplates={() => setDialog({ kind: 'templates', project })}
            onContinue={(f) => setDialog({ kind: 'continue', feature: f })}
            query={query}
            onQuery={setQuery}
            statuses={statusFilter}
            onStatuses={setStatusFilter}
            sort={sort}
            onSort={setSort}
            onShowTerminal={() => setTerminalOpen(true)}
            linearConnected={linear.connected}
          />
          <main className="main">
            {boardKind && (
              <BoardView
                mode={boardKind}
                slot={boardSlot}
                linear={linear}
                projects={projects}
                features={features}
                defaultProjectId={activeProjectId}
                onConnect={() => setDialog({ kind: 'linear' })}
                source={issueSource}
                onSource={setIssueSource}
                sentry={sentry}
                onConnectSentry={() => setDialog({ kind: 'sentry' })}
                onLaunched={(f) => {
                  setBoard(null)
                  showFeature(f)
                }}
                onStart={(issue, repos) => {
                  // The board puts the repository to start in first.
                  const repositories = repos.length ? repos : projects
                  const target = repos.length ? repos[0] : (projects.find((p) => p.id === activeProjectId) ?? projects[0])
                  setDialog({ kind: 'feature', project: target, issue, repositories })
                }}
                onOpenFeature={(f) => {
                  setBoard(null)
                  showFeature(f)
                }}
                onStarted={(started) => {
                  setBoard(null)
                  showFeature(started[0])
                }}
              />
            )}
            {/* Kept mounted behind the board: editors hold unsaved changes. */}
            <div className={`workspace${stacked ? ' stacked' : ''}`} hidden={boardShown}>
              {feature ? (
                <FeatureView
                  key={feature.id}
                  feature={feature}
                  project={project}
                  events={events[feature.id] ?? []}
                  stream={streams[feature.id] ?? ''}
                  background={background[feature.id] ?? NO_TASKS}
                  git={git}
                  onShowChanges={() => {
                    setPanelOpen(true)
                    setEditorPanel('changes')
                  }}
                  onOpenFile={openFile}
                  sharedTemplates={sharedTemplates}
                  jump={jump?.featureId === feature.id ? jump : null}
                  onJumped={() => setJump(null)}
                  linearConnected={linear.connected}
                  linking={linkingId === feature.id}
                  onLinking={(open) => setLinkingId(open ? feature.id : null)}
                  onContinue={() => setDialog({ kind: 'continue', feature })}
                />
              ) : (
                <div className="empty">
                  <h1>{t.empty.noFeatureTitle}</h1>
                  <p>{t.empty.noFeatureBody(project.name)}</p>
                  <button className="primary" onClick={() => setDialog({ kind: 'feature' })}>
                    {t.sidebar.newFeature}
                  </button>
                </div>
              )}
              {feature && panelOpen && (
                <div
                  className={`resizer ${stacked ? 'horizontal' : 'vertical'}`}
                  onPointerDown={stacked ? startEditorHeightResize : startEditorResize}
                />
              )}
              {features
                .filter((f) => f.id in editors)
                .map((f) => (
                  <EditorPane
                    key={f.id}
                    feature={f}
                    visible={f.id === feature?.id && panelOpen && !boardShown}
                    size={stacked ? { height: editorHeight } : { width: editorWidth }}
                    git={f.id === feature?.id ? git : null}
                    panel={editorPanel}
                    onPanel={setEditorPanel}
                    request={fileRequest?.featureId === f.id ? fileRequest : undefined}
                  />
                ))}
            </div>
            {terminalOpen && (
              <>
                <div className="resizer horizontal" onPointerDown={startTerminalResize} />
                <TerminalPanel
                  key={feature?.id ?? project.id}
                  project={project}
                  feature={feature}
                  height={terminalHeight}
                  onHide={() => setTerminalOpen(false)}
                />
              </>
            )}
          </main>
        </div>
      ) : (
        <main className="main wide">
          <div className="empty">
            <h1>{t.empty.firstProjectTitle}</h1>
            <p>{t.empty.firstProjectBody}</p>
            <button className="primary" onClick={() => setDialog({ kind: 'project' })}>
              {t.topbar.newProject}
            </button>
          </div>
        </main>
      )}

      <StatusBar
        features={features}
        current={feature && !boardShown ? { feature, git } : undefined}
        linear={linear}
        onOpenLinear={() => setDialog({ kind: 'linear' })}
        sentry={sentry}
        onOpenSentry={() => setDialog({ kind: 'sentry' })}
        version={version}
        update={update}
        onOpenUpdate={() => setDialog({ kind: 'update' })}
        onNextWaiting={goToNextWaiting}
        nextWaitingShortcut={shortcutLabel('nextWaiting', IS_MAC)}
        onOpenUsage={() => setDialog({ kind: 'usage' })}
        terminal={
          project && !boardShown ? { open: terminalOpen, toggle: () => setTerminalOpen((open) => !open) } : undefined
        }
      />

      {dialog?.kind === 'feature' && (dialog.project ?? project) && (
        <NewFeatureDialog
          project={(dialog.project ?? project)!}
          repositories={dialog.repositories}
          linearConnected={linear.connected}
          initialIssue={dialog.issue}
          sharedTemplates={sharedTemplates}
          onClose={() => setDialog(null)}
          onCreated={(f) => {
            setDialog(null)
            showFeature(f)
          }}
        />
      )}
      {projectDialog && (
        <ProjectDialog
          project={projectDialog.project}
          covered={dialog?.kind !== 'project'}
          linear={linear}
          onClose={() => setDialog(null)}
          onSaved={onProjectSaved}
          onManageAccounts={() => setDialog({ kind: 'settings', section: 'accounts', back: projectDialog })}
          onExisting={(id) => {
            goToProject(id)
            setDialog(null)
          }}
        />
      )}
      {dialog?.kind === 'launch' && (
        <LaunchDialog
          project={dialog.project}
          onClose={() => setDialog(null)}
          onSaved={(saved) => {
            upsertProject(saved)
            setDialog(null)
          }}
        />
      )}
      {dialog?.kind === 'qa' && (
        <QaDialog
          project={dialog.project}
          features={features}
          runs={qaRuns.filter((r) => r.projectId === dialog.project.id)}
          onClose={() => setDialog(null)}
          onSaved={upsertProject}
        />
      )}
      {dialog?.kind === 'templates' && (
        <TemplatesDialog
          project={dialog.project}
          shared={sharedTemplates}
          onClose={() => setDialog(null)}
          onSaved={(saved, shared) => {
            upsertProject(saved)
            setSharedTemplates(shared)
            setDialog(null)
          }}
        />
      )}
      {dialog?.kind === 'usage' && <UsageDialog projects={projects} features={features} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'continue' && (
        <ContinueDialog
          feature={dialog.feature}
          onClose={() => setDialog(null)}
          onCreated={(created) => {
            setDialog(null)
            showFeature(created)
          }}
        />
      )}
      {dialog?.kind === 'linear' && <LinearDialog status={linear} onChange={setLinear} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'sentry' && (
        <SentryDialog
          status={sentry}
          linear={linear}
          projects={projects}
          current={project ?? undefined}
          onChange={setSentry}
          onLaunched={(f) => {
            setDialog(null)
            showFeature(f)
          }}
          onClose={() => setDialog(null)}
        />
      )}
      {dialog?.kind === 'settings' && (
        <SettingsDialog
          version={version}
          section={dialog.section}
          onLanguage={changeLanguage}
          onUpdateFound={() => setDialog({ kind: 'update' })}
          onRestored={(restored) => {
            setDialog(null)
            showFeature(restored)
          }}
          onClose={() => setDialog(dialog.back ?? null)}
        />
      )}
      {dialog?.kind === 'update' && update && (
        <UpdateDialog update={update} currentVersion={version} onClose={() => setDialog(null)} />
      )}
      {dialog?.kind === 'palette' && <CommandPalette entries={paletteEntries()} onSearchMessages={(query) => setDialog({ kind: 'messages', query })} onClose={() => setDialog(null)} />}
      {dialog?.kind === 'messages' && (
        <MessageSearchDialog
          features={features}
          projects={projects}
          initialQuery={dialog.query}
          onOpen={(f, hit) => {
            showFeature(f)
            setJump({ featureId: f.id, seq: hit.seq, query: hit.match })
          }}
          onClose={() => setDialog(null)}
        />
      )}
      <ContextMenuHost />
      <ConfirmHost />
      <DialogFocus />
    </div>
    </LangContext.Provider>
  )
}
