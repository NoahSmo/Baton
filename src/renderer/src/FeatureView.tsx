import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type MouseEvent, type ReactNode } from 'react'
import Markdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import type { FileTarget } from '../../shared/filePaths'
import { atEdge, sentMessages, START, stepHistory, type HistoryCursor } from '../../shared/history'
import { issuePrompt } from '../../shared/linear'
import {
  PERMISSION_MODES,
  type BackgroundTask,
  type Feature,
  type GitStatus,
  type PermissionDecision,
  type Project,
  type PromptTemplate,
  type StoredEvent,
  type TurnStats
} from '../../shared/types'
import { kTokens } from '../../shared/i18n'
import { ArtifactCards, ArtifactsMenu } from './ArtifactsMenu'
import { collectArtifacts, toolArtifacts } from './artifacts'
import { AttachButton, DraftAttachments, SentAttachments } from './Attachments'
import { ContextMeter } from './ContextMeter'
import { ConversationSearch } from './ConversationSearch'
import { FileLinksProvider, FileText, MARKDOWN } from './FileLinks'
import { loadDraft, saveDraft } from './drafts'
import { GitActions } from './GitActions'
import { openContextMenu } from './contextMenu'
import { Icon } from './ui/Icon'
import { useLang, useT } from './i18n'
import { LinkIssueDialog } from './LinkIssueDialog'
import { ModelPicker } from './ModelPicker'
import { EffortPicker } from './EffortPicker'
import { CommandMenu } from './CommandMenu'
import { commandQuery, matchCommands, mergeCommands, modelFromArgument, parseSlashCommand, type SlashCommandInfo } from '../../shared/slashCommands'
import { cleanError } from './NewFeatureDialog'
import { statusText } from './Sidebar'
import { PermissionCard } from './PermissionCard'
import { attachTerminal, closeTerminal, fitTerminal, openTerminal, useCliTab, type TerminalTab } from './terminalStore'
import { DEFAULT_ACCOUNT } from '../../shared/accounts'
import { agentTasks } from '../../shared/splitWork'
import { TemplateChips } from './TemplatesDialog'
import { buildTranscript, followUp, groupTools, toolState, toolSummary, type Block, type Item, type ToolItem, type Todo } from './transcript'
import { toMessageAttachments, useAttachments } from './useAttachments'

/** Where a search across conversations leads: an entry of the transcript, and the text found in it. */
export interface MessageJump {
  featureId: string
  seq: number
  query: string
}

interface Props {
  feature: Feature
  project: Project | undefined
  events: StoredEvent[]
  stream: string
  /** Work still running in the background, which a finished turn does not mean is over. */
  background: BackgroundTask[]
  /** Null until the worktree's status has been read. */
  git: GitStatus | null
  /** Opens the editor on the list of changed files. */
  onShowChanges(): void
  onOpenFile(target: FileTarget): void
  /** Prompts offered in every project. */
  sharedTemplates: PromptTemplate[]
  /** A message to show, picked from a search across conversations. */
  jump: MessageJump | null
  /** The message is being shown: coming back to this agent must not show it again. */
  onJumped(): void
  linearConnected: boolean
  /** The dialog linking this agent to an issue is open. */
  linking: boolean
  onLinking(open: boolean): void
  /** Opens the dialog starting a new agent from this one's work. */
  onContinue(): void
}

/** "45s", "3m 05s", "1h 02m". */
function elapsed(ms: number): string {
  const s = Math.max(0, Math.floor(ms / 1000))
  if (s < 60) return `${s}s`
  const m = Math.floor(s / 60)
  if (m < 60) return `${m}m ${String(s % 60).padStart(2, '0')}s`
  return `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`
}

function BackgroundRow({ task }: { task: BackgroundTask }) {
  const [now, setNow] = useState(Date.now())
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 1000)
    return () => clearInterval(timer)
  }, [])
  const extra = [task.detail, task.toolUses ? `${task.toolUses} ↯` : null].filter(Boolean).join(' · ')
  return (
    <div className="background-task">
      <span className="background-dot" />
      <span className="background-kind">{task.kind}</span>
      <span className="background-desc">{task.description}</span>
      {extra && <span className="background-detail">{extra}</span>}
      <span className="background-time">{elapsed(now - task.startedAt)}</span>
    </div>
  )
}

export function FeatureView({
  feature,
  project,
  events,
  stream,
  background,
  git,
  onShowChanges,
  onOpenFile,
  sharedTemplates,
  jump,
  onJumped,
  linearConnected,
  linking,
  onLinking,
  onContinue
}: Props) {
  const t = useT()
  const lang = useLang()
  const { items, todos } = useMemo(() => buildTranscript(events, t, lang), [events, t, lang])
  const blocks: Block[] = useMemo(() => groupTools(items), [items])
  const artifacts = useMemo(() => collectArtifacts(items), [items])
  // What was typed here and not sent comes back when the agent does.
  const [draft, setDraft] = useState(() => loadDraft(feature.id))
  const attachments = useAttachments()
  const box = useRef<HTMLTextAreaElement>(null)
  const history = useMemo(() => sentMessages(events), [events])
  const cursor = useRef<HistoryCursor>(START)
  /** Caret position to restore once a message recalled from the history is on screen. */
  const caretAtEnd = useRef(false)
  const [finding, setFinding] = useState(false)
  const [landing, setLanding] = useState<MessageJump | null>(null)
  useEffect(() => {
    if (!jump) return
    setLanding(jump)
    setFinding(true)
    onJumped()
  }, [jump])
  const [commands, setCommands] = useState<SlashCommandInfo[] | null>(null)
  const [commandIndex, setCommandIndex] = useState(0)
  const query = commandQuery(draft)
  const suggestions = useMemo(() => (query === null ? [] : matchCommands(mergeCommands(commands), query)), [commands, query])
  // The session lists its own commands, skills included, once its process is up.
  useEffect(() => {
    if (query === null) return
    let stale = false
    window.api.slashCommands(feature.id).then((list) => !stale && list && setCommands(list), () => {})
    return () => {
      stale = true
    }
  }, [feature.id, query === null])
  useEffect(() => setCommandIndex(0), [query])
  /** Changes with the transcript, to find the matches again; the stream is not part of `items`. */
  const searchRevision = useMemo(() => ({}), [items, stream])
  useEffect(() => saveDraft(feature.id, draft), [feature.id, draft])
  useLayoutEffect(() => {
    if (!caretAtEnd.current || !box.current) return
    caretAtEnd.current = false
    box.current.setSelectionRange(draft.length, draft.length)
  }, [draft])
  useEffect(() => {
    const open = () => setFinding(true)
    window.addEventListener('guru:find', open)
    return () => window.removeEventListener('guru:find', open)
  }, [])
  const scroller = useRef<HTMLDivElement>(null)
  const pinned = useRef(true)
  /** Scrolled away from the newest output: offers a way back. */
  const [away, setAway] = useState(false)

  // Follow new output only while the user is already at the bottom.
  useEffect(() => {
    const el = scroller.current
    if (el && pinned.current) el.scrollTop = el.scrollHeight
  }, [items, stream])

  const busy = feature.status === 'working' || feature.status === 'waiting' || feature.status === 'queued'

  function submit() {
    const text = draft.trim()
    if (!text && !attachments.drafts.length) return
    // The model is this app's to switch: the agent's process would change it without the app knowing.
    const command = parseSlashCommand(text)
    if (command?.name === 'model' && !attachments.drafts.length) {
      const model = modelFromArgument(command.args)
      if (model) {
        setDraft('')
        void window.api.setAgentModel(feature.id, model)
        return
      }
    }
    setDraft('')
    cursor.current = START
    attachments.clear()
    pinned.current = true
    void window.api.send(feature.id, text, toMessageAttachments(attachments.drafts))
  }

  const next = useMemo(() => (busy || feature.status === 'limited' ? null : followUp(items)), [busy, feature.status, items])
  /** Signing in from here: the turn it answers for, so that a later failure offers it again. */
  const [login, setLogin] = useState<{ seq: number; state: 'waiting' | 'done' | 'failed' } | null>(null)
  const lastSeq = items.at(-1)?.seq ?? 0
  const loginState = login?.seq === lastSeq ? login.state : null
  async function signIn() {
    const seq = lastSeq
    setLogin({ seq, state: 'waiting' })
    const status = await window.api.loginClaudeAccount(feature.accountId ?? DEFAULT_ACCOUNT).catch(() => null)
    setLogin({ seq, state: status?.loggedIn ? 'done' : 'failed' })
  }
  function sendAgain(text: string) {
    pinned.current = true
    void window.api.send(feature.id, text)
  }

  const stop = () => void window.api.interrupt(feature.id)

  function pickCommand(command: SlashCommandInfo) {
    cursor.current = START
    caretAtEnd.current = true
    setDraft(`/${command.name} `)
    box.current?.focus()
  }

  function onKeyDown(e: KeyboardEvent<HTMLTextAreaElement>) {
    if (suggestions.length && !e.nativeEvent.isComposing) {
      const last = suggestions.length - 1
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault()
        setCommandIndex((i) => (e.key === 'ArrowDown' ? (i >= last ? 0 : i + 1) : i <= 0 ? last : i - 1))
        return
      }
      // Enter sends a command typed in full; it completes one that is only started.
      const typed = suggestions[commandIndex] ?? suggestions[0]
      if ((e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && query !== typed.name)) && !e.metaKey && !e.ctrlKey) {
        e.preventDefault()
        pickCommand(typed)
        return
      }
    }
    // Ctrl+C keeps copying when text is selected.
    const { selectionStart, selectionEnd } = e.currentTarget
    const ctrlC = e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'c' && selectionStart === selectionEnd
    if ((e.key === 'Escape' || ctrlC) && busy) {
      e.preventDefault()
      stop()
      return
    }
    if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
      e.preventDefault()
      submit()
      return
    }
    // ↑ and ↓ leaf through earlier messages, from an empty box or the start of the text.
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey && !e.nativeEvent.isComposing) {
      const direction = e.key === 'ArrowUp' ? 'up' : 'down'
      const browsing = cursor.current.index !== null
      const start = draft === '' || (selectionStart === 0 && selectionEnd === 0)
      if (!(browsing ? atEdge(draft, selectionStart, direction) : direction === 'up' && start)) return
      const step = stepHistory(cursor.current, history, draft, direction)
      if (!step) return
      e.preventDefault()
      cursor.current = step.cursor
      caretAtEnd.current = true
      setDraft(step.text)
    }
  }

  const cliTab = useCliTab(feature.id)
  const [cliError, setCliError] = useState<string | null>(null)
  const working = feature.status === 'working' || feature.status === 'waiting'

  function swapToCli() {
    setCliError(null)
    openTerminal({ featureId: feature.id }, undefined, true).catch((err) => setCliError(t.terminal.failed(cleanError(err))))
  }

  const respond = (requestId: string, decision: PermissionDecision) =>
    void window.api.respondPermission(feature.id, requestId, decision)

  return (
    <div className="feature">
      <header className="feature-head">
        <div className="feature-head-main">
          <div className="feature-title">
            <h1>{feature.title}</h1>
            <span className={`status-pill ${feature.status}`}>
              <span className={`dot ${feature.status}`} />
              {statusText(feature, t, lang)}
            </span>
          </div>
          <p className="feature-meta">
            <span className="feature-where">
              {project?.name}
              {/* Switched from the status bar; here it only says where the agent works. */}
              {(git?.branch || feature.branch) && (
                <>
                  <span className="sep">/</span>
                  <code className="feature-branch" title={git?.branch || feature.branch}>
                    {git?.branch || feature.branch}
                  </code>
                </>
              )}
              {git && git.ahead > 0 && (
                <span className="num" title={t.git.ahead(git.ahead, git.upstream ?? '')}>
                  ↑{git.ahead}
                </span>
              )}
              {git && git.behind > 0 && (
                <span className="num" title={t.git.behind(git.behind, git.upstream ?? '')}>
                  ↓{git.behind}
                </span>
              )}
            </span>
            {git && git.changes.length > 0 && (
              <>
                <button className="link" onClick={onShowChanges}>
                  {t.git.changed(git.changes.length)}
                </button>
              </>
            )}
            <GitActions feature={feature} git={git} />
            <ArtifactsMenu artifacts={artifacts} />
            {feature.linear ? (
              <>
                <a href={feature.linear.url} target="_blank" rel="noreferrer">
                  {feature.linear.identifier}
                </a>
              </>
            ) : (
              linearConnected && (
                <>
                    <button className="link" onClick={() => onLinking(true)}>
                    {t.feature.linkIssue}
                  </button>
                </>
              )
            )}
          </p>
        </div>
        <div className="view-switch" role="group" aria-label={t.feature.viewSwitch}>
          <button className={cliTab ? '' : 'selected'} aria-pressed={!cliTab} onClick={() => cliTab && closeTerminal(cliTab.info.id)}>
            {t.feature.viewApp}
          </button>
          <button
            className={cliTab ? 'selected' : ''}
            aria-pressed={Boolean(cliTab)}
            disabled={!cliTab && (!feature.sessionId || working)}
            title={!cliTab && (!feature.sessionId || working) ? t.feature.viewCliUnavailable : t.feature.viewCliHint}
            onClick={() => !cliTab && swapToCli()}
          >
            {t.feature.viewCli}
          </button>
        </div>
        <div className="feature-stats">
          <ContextMeter feature={feature} onContinue={onContinue} />
          <div className="stat">
            <span className="stat-label">{t.feature.cost}</span>
            <span className="stat-value num">≈ ${feature.costUsd.toFixed(2)}</span>
          </div>
        </div>
      </header>

      {cliError && <p className="terminal-error">{cliError}</p>}
      {cliTab ? (
        <CliView tab={cliTab} />
      ) : (
        <>
        {todos.length > 0 && <PlanBanner todos={todos} />}

        {finding && (
          <ConversationSearch
            key={landing ? `${landing.seq}:${landing.query}` : ''}
            scroller={scroller}
            revision={searchRevision}
            start={landing ?? undefined}
            onClose={() => {
              setFinding(false)
              setLanding(null)
            }}
          />
        )}

        <div
          className="transcript"
          ref={scroller}
          onScroll={(e) => {
            const el = e.currentTarget
            pinned.current = el.scrollHeight - el.scrollTop - el.clientHeight < 80
            setAway(!pinned.current)
          }}
          role="log"
          aria-label={t.feature.conversation}
        >
          <FileLinksProvider feature={feature} revision={busy} onOpen={onOpenFile}>
            <div className="transcript-inner">
              {items.length === 0 && !stream && <p className="transcript-empty">{t.feature.sendFirst}</p>}
              {blocks.map((block) =>
                block.type === 'tools' ? (
                  <ToolRun key={block.seq} tools={block.tools}>
                    <ToolCluster tools={block.tools} />
                  </ToolRun>
                ) : block.type === 'tool' ? (
                  <ToolRun key={block.seq} tools={[block]}>
                    <TranscriptItem item={block} featureId={feature.id} onRespond={respond} />
                  </ToolRun>
                ) : (
                  <TranscriptItem key={block.seq} item={block} featureId={feature.id} onRespond={respond} />
                )
              )}
              {stream && (
                <div className="msg assistant">
                  <Markdown remarkPlugins={[remarkGfm]} components={MARKDOWN}>{stream}</Markdown>
                </div>
              )}
              {feature.status === 'working' && !stream && <div className="thinking">{t.feature.working}</div>}
              {next && !stream && (
                <div className="follow-up">
                  {next.login && loginState !== 'done' && (
                    <button className="primary" disabled={loginState === 'waiting'} title={t.feature.reconnectHint} onClick={() => void signIn()}>
                      {loginState === 'waiting' ? t.accounts.loggingIn : t.feature.reconnect}
                    </button>
                  )}
                  <button onClick={() => sendAgain(t.notice.resume)}>{t.notice.resume}</button>
                  {next.retry !== null && (
                    <button title={t.feature.retryHint} onClick={() => sendAgain(next.retry!)}>
                      {t.feature.retryTurn}
                    </button>
                  )}
                  {(loginState === 'done' || loginState === 'failed') && (
                    <span className="hint" role="status">
                      {loginState === 'done' ? t.accounts.loggedIn : t.feature.reconnectFailed}
                    </span>
                  )}
                </div>
              )}
              {background.length > 0 && (
                <div className="background-tasks">
                  <div className="background-title">{t.feature.backgroundRunning(background.length)}</div>
                  {background.map((task) => (
                    <BackgroundRow key={task.id} task={task} />
                  ))}
                </div>
              )}
            </div>
          </FileLinksProvider>
          <div className="jump-anchor">
            {away && (
              <button
                className="jump-latest"
                onClick={() => {
                  const el = scroller.current
                  if (el) el.scrollTo({ top: el.scrollHeight, behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth' })
                }}
              >
                <Icon name="chevron-down" size={12} /> {t.feature.jumpToLatest}
              </button>
            )}
          </div>
        </div>

        <footer className="composer" onDragOver={attachments.onDragOver} onDrop={attachments.onDrop}>
          {suggestions.length > 0 && <CommandMenu commands={suggestions} selected={commandIndex} onPick={pickCommand} />}
          <DraftAttachments drafts={attachments.drafts} rejected={attachments.rejected} onRemove={attachments.remove} />
          {project && (
            <TemplateChips
              templates={[...project.templates, ...sharedTemplates]}
              onPick={(text) => {
                cursor.current = START
                caretAtEnd.current = true
                setDraft((current) => (current.trim() ? `${current.trimEnd()}\n${text}` : text))
                box.current?.focus()
              }}
            />
          )}
          <div className="composer-row">
            <AttachButton onPick={(files) => void attachments.add(files)} />
            <textarea
              ref={box}
              value={draft}
              onChange={(e) => {
                cursor.current = START
                setDraft(e.target.value)
              }}
              onKeyDown={onKeyDown}
              onPaste={attachments.onPaste}
              rows={Math.min(8, Math.max(1, draft.split('\n').length))}
              placeholder={busy ? t.feature.queuePlaceholder : t.feature.messagePlaceholder}
            />
            {busy && (
              <button className="danger" onClick={stop} title={t.feature.stopHint}>
                {t.feature.stop}
              </button>
            )}
            <button className="primary" onClick={submit} disabled={!draft.trim() && !attachments.drafts.length}>
              {t.feature.send}
            </button>
          </div>
          {/* Applies at once, to the turn in progress too. */}
          <div className="composer-modes">
            {/* Each label stays on the same line as what it names when the row wraps. */}
            <span className="composer-field" role="group" aria-label={t.newFeature.permissions}>
              <span className="composer-field-label">{t.newFeature.permissions}</span>
              {PERMISSION_MODES.map((mode) => (
                <button
                  key={mode}
                  className={`filter ${mode}${feature.permissionMode === mode ? ' selected' : ''}`}
                  aria-pressed={feature.permissionMode === mode}
                  title={t.modes[mode].hint}
                  onClick={() => void window.api.setPermissionMode(feature.id, mode)}
                >
                  {t.modes[mode].label}
                </button>
              ))}
            </span>
            <span className="composer-field">
              <span className="composer-field-label">{t.newFeature.model}</span>
              <ModelPicker value={feature.agentModel} above onChange={(model) => void window.api.setAgentModel(feature.id, model)} />
            </span>
            <span className="composer-field">
              <span className="composer-field-label">{t.newFeature.effort}</span>
              <EffortPicker value={feature.agentEffort} above onChange={(effort) => void window.api.setAgentEffort(feature.id, effort)} />
            </span>
          </div>
        </footer>
        </>
      )}

      {linking && project && (
        <LinkIssueDialog
          feature={feature}
          project={project}
          onClose={() => onLinking(false)}
          onLinked={(issue) => {
            onLinking(false)
            // The agent knows nothing of the issue yet: its text is ready to send, never sent for the user.
            setDraft((current) => current || issuePrompt(issue))
          }}
        />
      )}
    </div>
  )
}

/** The conversation in the Claude Code CLI, which takes the place of the transcript and the message box. */
function CliView({ tab }: { tab: TerminalTab }) {
  const host = useRef<HTMLDivElement>(null)

  useEffect(() => {
    const el = host.current
    if (!el) return
    attachTerminal(tab, el)
    const observer = new ResizeObserver(() => fitTerminal(tab))
    observer.observe(el)
    return () => {
      observer.disconnect()
      tab.el.remove()
    }
  }, [tab])

  return <div className="terminal-host cli-host" ref={host} />
}

/** Spinner, tick or cross: the state of a call without relying on color alone. */
function ToolGlyph({ tool }: { tool: ToolItem }) {
  const state = toolState(tool)
  return (
    <span className={`tool-glyph ${state}`} aria-hidden="true">
      {state === 'done' && <Icon name="check" size={11} />}
      {state === 'failed' && <Icon name="close" size={11} />}
    </span>
  )
}

/** Tool calls followed by the artifacts they published, which stay in sight when the calls are folded. */
function ToolRun({ tools, children }: { tools: ToolItem[]; children: ReactNode }) {
  const artifacts = useMemo(() => toolArtifacts(tools), [tools])
  return (
    <>
      {children}
      {artifacts.length > 0 && <ArtifactCards artifacts={artifacts} />}
    </>
  )
}

/** Two or more tool calls in a row, folded to one line: what ran, and whether anything is running or failed. */
function ToolCluster({ tools }: { tools: ToolItem[] }) {
  const t = useT()
  const states = tools.map(toolState)
  const running = states.filter((s) => s === 'running').length
  const failed = states.filter((s) => s === 'failed').length
  const names = [...new Set(tools.map((x) => x.name))]
  return (
    <details className={`tool-cluster${failed ? ' failed' : ''}`}>
      <summary>
        <span className={`tool-glyph ${running ? 'running' : failed ? 'failed' : 'done'}`} aria-hidden="true">
          {!running && (failed ? <Icon name="close" size={11} /> : <Icon name="check" size={11} />)}
        </span>
        <span className="tool-cluster-count">{t.feature.toolCalls(tools.length)}</span>
        <span className="tool-summary">{names.join(', ')}</span>
        {running > 0 && <span className="tool-state">{t.feature.toolsRunning(running)}</span>}
        {failed > 0 && <span className="tool-state failed">{t.feature.toolsFailed(failed)}</span>}
      </summary>
      <div className="tool-cluster-body">
        {tools.map((tool) => (
          <TranscriptItem key={tool.seq} item={tool} featureId="" onRespond={() => {}} />
        ))}
      </div>
    </details>
  )
}

function PlanBanner({ todos }: { todos: Todo[] }) {
  const t = useT()
  const done = todos.filter((t) => t.status === 'completed').length
  const current = todos.find((t) => t.status === 'in_progress')
  return (
    <details className="plan">
      <summary>
        <span className="plan-bar">
          <span style={{ width: `${(done / todos.length) * 100}%` }} />
        </span>
        <span className="num">
          {done}/{todos.length}
        </span>
        <span className="plan-current">{current ? (current.activeForm ?? current.content) : t.feature.plan}</span>
      </summary>
      <ul>
        {todos.map((t, i) => (
          <li key={i} className={t.status}>
            {t.content}
          </li>
        ))}
      </ul>
    </details>
  )
}

/** Opens a copy menu for a transcript block, unless the user is right-clicking their own selection. */
function copyMenu(e: MouseEvent, entries: { label: 'message' | 'input' | 'output'; text: string }[]) {
  if (window.getSelection()?.toString()) return
  void openContextMenu(e, { kind: 'text', entries })
}

/** What a turn sent: requests, tokens, context at both ends, and the share of the limit when known. */
function TurnFigures({ stats }: { stats: TurnStats }) {
  const t = useT()
  return (
    <span className="turn-figures num" title={t.feature.turnStatsHint(stats.subagentTokens)}>
      <span>{t.feature.turnRequests(stats.requests)}</span>
      <span>{t.feature.turnTokens(stats.tokens)}</span>
      {stats.contextTo > 0 && (
        <span>
          {kTokens(stats.contextFrom)} → {kTokens(stats.contextTo)}
        </span>
      )}
      {stats.usage !== undefined && <span>{t.feature.turnUsage(stats.usage * 100)}</span>}
    </span>
  )
}

function TranscriptItem({
  item,
  featureId,
  onRespond
}: {
  item: Item
  featureId: string
  onRespond(requestId: string, decision: PermissionDecision): void
}) {
  const t = useT()
  switch (item.type) {
    case 'user':
      return (
        <div className="msg user" data-seq={item.seq} onContextMenu={(e) => copyMenu(e, [{ label: 'message', text: item.text }])}>
          <SentAttachments featureId={featureId} images={item.images} files={item.files} />
          {item.text}
        </div>
      )
    case 'assistant':
      return (
        <div className="msg assistant" data-seq={item.seq} onContextMenu={(e) => copyMenu(e, [{ label: 'message', text: item.text }])}>
          <Markdown remarkPlugins={[remarkGfm]} components={MARKDOWN}>{item.text}</Markdown>
        </div>
      )
    case 'tool': {
      const tasks = agentTasks(item.name, item.input)
      return (
        <details
          className={`tool${item.result?.isError ? ' failed' : ''}`}
          onContextMenu={(e) =>
            copyMenu(e, [
              { label: 'input', text: toolSummary(item.input, item.name) || JSON.stringify(item.input, null, 2) },
              { label: 'output', text: item.result?.content ?? '' }
            ])
          }
        >
          <summary>
            <ToolGlyph tool={item} />
            <span className="tool-name">{tasks.length ? t.permission.createAgents(tasks.length) : item.name}</span>
            <FileText className="tool-summary" text={toolSummary(item.input, item.name)} />
            {!item.result && <span className="tool-state">{item.orphaned ? t.feature.noResult : t.feature.running}</span>}
            {item.result?.isError && <span className="tool-state">{t.feature.failed}</span>}
          </summary>
          <pre>{JSON.stringify(item.input, null, 2)}</pre>
          {item.result && <pre className="tool-result">{item.result.content || t.feature.noOutput}</pre>}
        </details>
      )
    }
    case 'permission':
      return <PermissionCard item={item} onRespond={(decision) => onRespond(item.requestId, decision)} />
    case 'turn_end':
      return (
        <>
          {item.error && <div className="note error">{item.error}</div>}
          <div className="turn-end">
            <span>{item.interrupted ? t.feature.stopped : item.error ? t.feature.turnFailed : t.feature.turnFinished}</span>
            {item.stats && <TurnFigures stats={item.stats} />}
            {item.costUsd > 0 && <span className="num">${item.costUsd.toFixed(3)}</span>}
          </div>
        </>
      )
    case 'note':
      return (
        <div className={`note ${item.tone}`}>
          {item.text}
          {item.resume && featureId && (
            <button className="link" onClick={() => void window.api.send(featureId, t.notice.resume)}>
              {t.notice.resume}
            </button>
          )}
        </div>
      )
  }
}
