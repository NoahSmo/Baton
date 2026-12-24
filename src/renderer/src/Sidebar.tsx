import { useEffect, useRef, useState } from 'react'
import { projectNames } from '../../shared/linear'
import { shortcutLabel } from '../../shared/shortcuts'
import { arrangeFeatures, SIDEBAR_SORTS, STALE_DAYS, STALE_MS, staleFeatures, type SidebarSort } from '../../shared/features'
import { checksState, isMergeable } from '../../shared/pullRequest'
import type { Feature, FeatureStatus, Project, PullRequestStatus, QaRun, TerminalTarget } from '../../shared/types'
import { openContextMenu } from './contextMenu'
import { formatUsd } from '../../shared/format'
import { formatReset } from '../../shared/time'
import { useLang, useT } from './i18n'
import { cleanError } from './NewFeatureDialog'
import { closeTerminal, inTarget, openTerminal, showTerminal, useTerminals } from './terminalStore'
import { IS_MAC } from './platform'
import type { BoardKind } from '../../shared/kanban'
import { Icon } from './ui/Icon'

/** The status as a row or header says it: a place in line, or when a usage limit lets the agent go on. */
export function statusText(f: Feature, t: ReturnType<typeof useT>, lang: string): string {
  if (f.status === 'queued' && f.queuePosition) return t.sidebar.queueRank(f.queuePosition)
  const reset = f.status === 'limited' ? formatReset(f.limitResetsAt ?? undefined, lang) : undefined
  return reset ? t.sidebar.limitUntil(reset) : t.status[f.status]
}

/** Order of the filter chips: what needs the user first. */
const STATUS_ORDER: FeatureStatus[] = ['waiting', 'working', 'queued', 'done', 'error', 'limited', 'idle']

/** "claude-opus-5-5" reads better as "opus-5-5" in a narrow column. */
function shortModel(model: string): string {
  return model.replace(/^claude-/, '').replace(/-\d{8}$/, '')
}

/** 72 000 → "72k", 1 200 000 → "1.2M". */
function compact(tokens: number): string {
  if (tokens >= 1_000_000) return `${(tokens / 1_000_000).toFixed(1)}M`
  if (tokens >= 1000) return `${Math.round(tokens / 1000)}k`
  return String(tokens)
}

interface Props {
  project: Project
  features: Feature[]
  selectedId: string | null
  /** The Kanban board or the Linear issues are showing instead of a conversation. */
  board: BoardKind | null
  onBoard(board: BoardKind | null): void
  /** Where the board puts its own list (Linear projects) while it replaces the agents. */
  onBoardSlot(el: HTMLDivElement | null): void
  onSelect(feature: Feature): void
  onNew(): void
  /** Opens the dialog linking an agent to an issue. */
  onLink(feature: Feature): void
  onEditProject(): void
  onEditCommands(): void
  /** Opens the tests' settings and reports. */
  onOpenQa(): void
  qaRuns: QaRun[]
  onEditTemplates(): void
  /** Opens the dialog starting a new agent from this one's work. */
  onContinue(feature: Feature): void
  query: string
  onQuery(query: string): void
  statuses: FeatureStatus[]
  onStatuses(statuses: FeatureStatus[]): void
  sort: SidebarSort
  onSort(sort: SidebarSort): void
  /** Brings the terminal panel up. */
  onShowTerminal(): void
  linearConnected: boolean
}

/** Number of an agent's open pull request, coloured after its checks. */
function PullRequestBadge({ pr }: { pr: PullRequestStatus }) {
  const t = useT()
  const checks = checksState(pr)
  const label = [`#${pr.number}`, checks && t.pr.badge[checks], isMergeable(pr) && t.pr.ready].filter(Boolean).join(' · ')
  return (
    <span className={`feature-row-pr ${checks ?? ''}`} title={label} aria-label={label}>
      #{pr.number}
      {checks && <span aria-hidden="true">{{ failed: '✕', pending: '•', passed: '✓' }[checks]}</span>}
    </span>
  )
}

export function Sidebar({
  project,
  features,
  selectedId,
  board,
  onBoard,
  onBoardSlot,
  onSelect,
  onNew,
  onLink,
  onEditProject,
  onEditCommands,
  onOpenQa,
  qaRuns,
  onEditTemplates,
  onContinue,
  query,
  onQuery,
  statuses,
  onStatuses,
  sort,
  onSort,
  onShowTerminal,
  linearConnected
}: Props) {
  const t = useT()
  const lang = useLang()
  // Terminals belong to the feature on screen, as in the panel; without one they are the project's.
  const target: TerminalTarget = selectedId ? { featureId: selectedId } : { projectId: project.id }
  const terminals = useTerminals().filter((tab) => inTarget(tab.info, target))
  const [terminalError, setTerminalError] = useState<string | null>(null)

  /** The terminal a launch command was started in, while it stays open. */
  const running = (commandId: string) => terminals.find((tab) => tab.info.commandId === commandId)
  // Runs come newest first: the first of a feature is the one that counts.
  const latestQa = qaRuns.filter((r, i) => qaRuns.findIndex((x) => x.featureId === r.featureId) === i)
  const idle = project.commands.filter((c) => !running(c.id))

  /** Opens a shell, or one terminal per launch command given. */
  async function startTerminal(...commandIds: string[]) {
    setTerminalError(null)
    try {
      // Opened before the panel shows: an empty panel starts a shell of its own.
      if (!commandIds.length) await openTerminal(target)
      for (const id of commandIds) await openTerminal(target, id)
      onShowTerminal()
    } catch (err) {
      setTerminalError(t.terminal.failed(cleanError(err)))
    }
  }
  const search = useRef<HTMLInputElement>(null)
  const [renamingId, setRenamingId] = useState<string | null>(null)
  // Bulk selection: ⌘/Ctrl-click toggles an agent, Shift-click adds a range; the Select button makes plain clicks toggle.
  const [selecting, setSelecting] = useState(false)
  const [picked, setPicked] = useState<string[]>([])
  const anchor = useRef<string | null>(null)

  async function openMenu(e: React.MouseEvent, feature: Feature) {
    const action = await openContextMenu(e, { kind: 'feature', featureId: feature.id })
    if (action === 'rename-feature') setRenamingId(feature.id)
    if (action === 'link-feature') onLink(feature)
    if (action === 'continue-feature') onContinue(feature)
    if (action === 'resume-terminal') {
      setTerminalError(null)
      try {
        // The conversation view turns into the CLI by itself.
        await openTerminal({ featureId: feature.id }, undefined, true)
      } catch (err) {
        setTerminalError(t.terminal.failed(cleanError(err)))
      }
    }
  }

  // The search shortcut lives in the app; the field is here.
  useEffect(() => {
    const focus = () => {
      search.current?.focus()
      search.current?.select()
    }
    window.addEventListener('baton:search-sidebar', focus)
    return () => window.removeEventListener('baton:search-sidebar', focus)
  }, [])

  // So does renaming from the palette.
  useEffect(() => {
    const rename = (e: Event) => setRenamingId((e as CustomEvent<string>).detail)
    window.addEventListener('baton:rename', rename)
    return () => window.removeEventListener('baton:rename', rename)
  }, [])

  function commitRename(feature: Feature, title: string) {
    setRenamingId(null)
    if (title.trim() && title.trim() !== feature.title) void window.api.renameFeature(feature.id, title)
  }

  const counts = new Map<FeatureStatus, number>()
  for (const f of features) counts.set(f.status, (counts.get(f.status) ?? 0) + 1)
  const present = STATUS_ORDER.filter((s) => counts.has(s))
  // A filtered status can empty out (features change state, tabs change): ignore it rather than show nothing.
  const active = statuses.filter((s) => counts.has(s))
  const { shown, archived } = arrangeFeatures(features, { query, statuses, sort })
  // Deleted agents drop out of the selection by themselves.
  const checked = picked.filter((id) => features.some((f) => f.id === id))
  const picking = selecting || checked.length > 0

  function endSelection() {
    setSelecting(false)
    setPicked([])
    anchor.current = null
  }

  function pick(f: Feature, range: boolean) {
    const from = anchor.current ?? selectedId
    const listed = [...shown, ...archived].map((x) => x.id)
    const [a, b] = [listed.indexOf(from ?? ''), listed.indexOf(f.id)]
    if (range && a !== -1 && b !== -1) {
      const span = listed.slice(Math.min(a, b), Math.max(a, b) + 1)
      setPicked([...new Set([...checked, ...span])])
    } else {
      setPicked(checked.includes(f.id) ? checked.filter((id) => id !== f.id) : [...checked, f.id])
      anchor.current = f.id
    }
  }

  function clickRow(e: React.MouseEvent, f: Feature) {
    const modifier = IS_MAC ? e.metaKey : e.ctrlKey
    if (e.shiftKey || modifier || picking) pick(f, e.shiftKey)
    else onSelect(f)
  }

  async function removePicked() {
    if (checked.length && (await window.api.removeFeatures(checked))) endSelection()
  }

  // Turned down, the suggestion to archive finished agents stays away for as long as it takes one to go stale.
  const snoozeKey = `archive-snooze:${project.id}`
  const [, refreshSnooze] = useState(0)
  const [tidying, setTidying] = useState(false)
  const snoozed = Date.now() - Number(localStorage.getItem(snoozeKey) ?? 0) < STALE_MS
  const stale = snoozed || picking ? [] : staleFeatures(features, Date.now())

  function snoozeArchiving() {
    localStorage.setItem(snoozeKey, String(Date.now()))
    refreshSnooze((n) => n + 1)
  }

  async function archiveStale() {
    setTidying(true)
    // One at a time: each may have a worktree to set aside, in the same repository.
    for (const f of stale) await window.api.setFeatureArchived(f.id, true).catch(() => {})
    setTidying(false)
  }

  const toggle = (status: FeatureStatus) =>
    onStatuses(active.includes(status) ? active.filter((s) => s !== status) : [...active, status])

  function row(f: Feature) {
    const on = checked.includes(f.id)
    return (
      <div
        key={f.id}
        role="button"
        tabIndex={0}
        aria-pressed={picking ? on : undefined}
        className={`feature-row${f.id === selectedId && !board ? ' selected' : ''}${f.archived ? ' archived' : ''}${on ? ' picked' : ''}`}
        onClick={(e) => clickRow(e, f)}
        onKeyDown={(e) => {
          if (e.target !== e.currentTarget) return
          if (e.key === 'Enter' && !picking) onSelect(f)
          else if ((e.key === 'Enter' || e.key === ' ') && picking) {
            e.preventDefault()
            pick(f, e.shiftKey)
          }
        }}
        onDoubleClick={() => !picking && setRenamingId(f.id)}
        onContextMenu={(e) => void openMenu(e, f)}
      >
        <span className="feature-row-top">
          {picking ? (
            <span className={`feature-row-check${on ? ' on' : ''}`} aria-hidden="true">
              {on && <Icon name="check" size={10} />}
            </span>
          ) : (
            <span className={`dot ${f.status}`} title={t.status[f.status]} />
          )}
          {renamingId === f.id ? (
            <input
              className="feature-row-rename"
              autoFocus
              defaultValue={f.title}
              onFocus={(e) => e.target.select()}
              onClick={(e) => e.stopPropagation()}
              onDoubleClick={(e) => e.stopPropagation()}
              onBlur={(e) => commitRename(f, e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter') commitRename(f, e.currentTarget.value)
                if (e.key === 'Escape') setRenamingId(null)
              }}
            />
          ) : (
            <span className="feature-row-title">{f.title}</span>
          )}
          {f.pinned && (
            <span className="feature-row-pin" title={t.menu.unpin} aria-label={t.menu.unpin}>
              ★
            </span>
          )}
          <span className={`feature-row-status ${f.status}`}>
            {statusText(f, t, lang)}
          </span>
        </span>
        <span className="feature-row-sub">
          {f.model && <span>{shortModel(f.model)}</span>}
          {f.linear && <span className="feature-row-issue">{f.linear.identifier}</span>}
          {f.pr?.state === 'open' && <PullRequestBadge pr={f.pr} />}
        </span>
        <span className="feature-row-sub num">
          {f.contextTokens > 0 && <span>{compact(f.contextTokens)}</span>}
          <span>{formatUsd(f.costUsd)}</span>
        </span>
      </div>
    )
  }

  return (
    <aside className="sidebar">
      <div className="sidebar-tabs" role="tablist">
        <button role="tab" aria-selected={!board} className={`sidebar-tab${board ? '' : ' selected'}`} onClick={() => onBoard(null)}>
          <Icon name="chat" size={13} /> {t.sidebar.features} <span className="num">{features.length}</span>
        </button>
        <button role="tab" aria-selected={board === 'kanban'} className={`sidebar-tab${board === 'kanban' ? ' selected' : ''}`} onClick={() => onBoard('kanban')}>
          <Icon name="kanban" size={13} /> {t.sidebar.kanban}
        </button>
        <button role="tab" aria-selected={board === 'linear'} className={`sidebar-tab${board === 'linear' ? ' selected' : ''}`} onClick={() => onBoard('linear')}>
          <Icon name="issues" size={13} /> {t.sidebar.issues}
        </button>
      </div>
      {board ? (
        <div className="sidebar-board" ref={onBoardSlot} />
      ) : (
        <>
      <button className="sidebar-new" onClick={onNew}>
        <Icon name="plus" size={14} /> {t.sidebar.newFeature}
        <kbd>{shortcutLabel('newFeature', IS_MAC)}</kbd>
      </button>

      {features.length > 1 && (
        <div className="sidebar-search">
          <input
            ref={search}
            type="search"
            value={query}
            placeholder={t.sidebar.search}
            aria-label={t.sidebar.searchLabel}
            onChange={(e) => onQuery(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Escape') {
                onQuery('')
                e.currentTarget.blur()
              }
            }}
          />
          <select value={sort} aria-label={t.sidebar.sortBy} title={t.sidebar.sortBy} onChange={(e) => onSort(e.target.value as SidebarSort)}>
            {SIDEBAR_SORTS.map((s) => (
              <option key={s} value={s}>
                {t.sidebar.sort[s]}
              </option>
            ))}
          </select>
          <button
            className={`icon sidebar-select${picking ? ' toggled' : ''}`}
            aria-pressed={picking}
            title={picking ? t.sidebar.endSelection : t.sidebar.select}
            aria-label={picking ? t.sidebar.endSelection : t.sidebar.select}
            onClick={() => (picking ? endSelection() : setSelecting(true))}
          >
            <Icon name="check" size={13} />
          </button>
        </div>
      )}

      {present.length > 1 && (
        <div className="filters" role="group" aria-label={t.sidebar.filterByStatus}>
          <button className={`filter${active.length ? '' : ' selected'}`} onClick={() => onStatuses([])}>
            {t.sidebar.all}
          </button>
          {present.map((status) => (
            <button
              key={status}
              className={`filter${active.includes(status) ? ' selected' : ''}`}
              aria-pressed={active.includes(status)}
              title={t.status[status]}
              onClick={() => toggle(status)}
            >
              <span className={`dot ${status} still`} />
              <span className="num">{counts.get(status)}</span>
            </button>
          ))}
        </div>
      )}

      <div
        className="sidebar-list"
        onKeyDown={(e) => {
          if (!picking || e.target instanceof HTMLInputElement) return
          if (e.key === 'Escape') endSelection()
          if ((e.key === 'Delete' || e.key === 'Backspace') && checked.length) {
            e.preventDefault()
            void removePicked()
          }
        }}
      >
        {shown.map(row)}
        {!features.length && <p className="sidebar-empty">{t.sidebar.none}</p>}
        {features.length > 0 && !shown.length && !archived.length && <p className="sidebar-empty">{t.sidebar.noMatch}</p>}
        {stale.length > 0 && (
          <div className="sidebar-tidy">
            <span>{t.sidebar.stale(stale.length, STALE_DAYS)}</span>
            <button className="link" disabled={tidying} title={stale.map((f) => f.title).join('\n')} onClick={() => void archiveStale()}>
              {t.sidebar.archiveStale}
            </button>
            <button className="link" disabled={tidying} onClick={snoozeArchiving}>
              {t.sidebar.staleLater}
            </button>
          </div>
        )}
        {archived.length > 0 && (
          <details className="archive">
            <summary>{t.sidebar.archived(archived.length)}</summary>
            {archived.map(row)}
          </details>
        )}
      </div>

      {picking && (
        <div className="sidebar-bulk" role="toolbar" aria-label={t.sidebar.select}>
          <span className="sidebar-bulk-count" aria-live="polite">
            {checked.length ? <span className="num">{t.sidebar.selected(checked.length)}</span> : t.sidebar.selectionHint}
          </span>
          <button className="icon" onClick={endSelection} title={t.sidebar.endSelection} aria-label={t.sidebar.endSelection}>
            <Icon name="close" size={12} />
          </button>
          <button className="link" disabled={shown.every((f) => checked.includes(f.id))} onClick={() => setPicked([...new Set([...checked, ...shown.map((f) => f.id)])])}>
            {t.sidebar.selectAll}
          </button>
          <button className="danger-fill" disabled={!checked.length} onClick={() => void removePicked()}>
            <Icon name="trash" size={13} /> {t.common.delete}
          </button>
        </div>
      )}

      <div className="sidebar-section">
        <div className="sidebar-section-head">
          <span className="sidebar-title">
            {t.sidebar.launch}
            {project.commands.length > 0 && (
              <span className="num">
                {project.commands.length - idle.length}/{project.commands.length}
              </span>
            )}
          </span>
          <div className="sidebar-section-actions">
            {project.commands.length > 0 && (
              <button disabled={!idle.length} onClick={() => void startTerminal(...idle.map((c) => c.id))}>
                {t.sidebar.launchAll}
              </button>
            )}
            <button className="icon" onClick={onEditCommands} title={t.sidebar.launchSettings} aria-label={t.sidebar.launchSettings}>
              <Icon name="settings" size={14} />
            </button>
          </div>
        </div>
        {project.commands.length ? (
          <div className="launch-list">
            {project.commands.map((c) => {
              const tab = running(c.id)
              const name = c.name || c.command
              // A command at rest starts; one that runs brings its terminal up.
              const open = () => {
                if (!tab) return void startTerminal(c.id)
                showTerminal(tab)
                onShowTerminal()
              }
              return (
                <div
                  key={c.id}
                  role="button"
                  tabIndex={0}
                  className="launch-item"
                  title={tab ? t.sidebar.showCommand(name) : t.sidebar.runCommand(c.command)}
                  onClick={open}
                  onKeyDown={(e) => e.key === 'Enter' && e.target === e.currentTarget && open()}
                >
                  <span className={`dot${tab ? ' done' : ''}`} />
                  <span className="launch-name">{name}</span>
                  <span className="launch-state">{tab ? t.sidebar.launchRunning : t.sidebar.launchReady}</span>
                  {tab ? (
                    <button
                      className="launch-toggle stop"
                      title={t.sidebar.stopCommand(name)}
                      aria-label={t.sidebar.stopCommand(name)}
                      onClick={(e) => {
                        e.stopPropagation()
                        closeTerminal(tab.info.id)
                      }}
                    >
                      ■
                    </button>
                  ) : (
                    <span className="launch-toggle" aria-hidden>
                      ▶
                    </span>
                  )}
                </div>
              )
            })}
          </div>
        ) : (
          <p className="sidebar-note">
            {t.sidebar.noCommand}{' '}
            <button className="link" onClick={onEditCommands}>
              {t.sidebar.configure}
            </button>
          </p>
        )}
        {terminalError && <p className="sidebar-note error">{terminalError}</p>}
      </div>

      <div className="sidebar-section">
        <div className="sidebar-section-head">
          <span className="sidebar-title">{t.sidebar.qa}</span>
          <div className="sidebar-section-actions">
            <button className="icon" onClick={onOpenQa} title={t.sidebar.qaOpen} aria-label={t.sidebar.qaOpen}>
              <Icon name="settings" size={14} />
            </button>
          </div>
        </div>
        <p className="sidebar-note">
          {project.qa.enabled ? t.sidebar.qaCounts(latestQa.filter((r) => r.status === 'passed').length, latestQa.filter((r) => r.status === 'failed' || r.status === 'error').length, latestQa.filter((r) => r.status === 'running').length) : t.sidebar.qaOff}{' '}
          <button className="link" onClick={onOpenQa}>
            {t.sidebar.qaOpen}
          </button>
        </p>
      </div>

      <div className="sidebar-project">
        <div className="sidebar-project-head">
          <span className="sidebar-title">{t.sidebar.project}</span>
          <span className="sidebar-section-actions">
            <button className="icon" onClick={onEditTemplates} title={t.sidebar.promptsSettings} aria-label={t.sidebar.promptsSettings}>
              <Icon name="pencil" size={14} />
            </button>
            <button className="icon" onClick={onEditProject} title={t.sidebar.projectSettings} aria-label={t.sidebar.projectSettings}>
              <Icon name="settings" size={14} />
            </button>
          </span>
        </div>
        <p className="sidebar-path" title={project.path}>
          {project.path.replace(/^\/Users\/[^/]+/, '~')}
        </p>
        {project.linearProjects.length ? (
          <p className="sidebar-linear">
            <span className="dot done" /> Linear · {projectNames(project.linearProjects)}
          </p>
        ) : (
          linearConnected && (
            <p className="sidebar-linear">
              <button className="link" onClick={onEditProject}>
                {t.sidebar.linkLinear}
              </button>
            </p>
          )
        )}
      </div>
        </>
      )}
    </aside>
  )
}
