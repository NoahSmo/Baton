import { randomUUID } from 'node:crypto'
import { mkdirSync } from 'node:fs'
import {
  query,
  type PermissionResult,
  type PermissionUpdate,
  type Query,
  type SDKMessage,
  type SDKUserMessage
} from '@anthropic-ai/claude-agent-sdk'
import { byServer, type ContextUsage } from '../shared/context'
import { localCommandOutput, type SlashCommandInfo } from '../shared/slashCommands'
import type { AgentEffort, AgentModel, BackgroundTask, ImageInput, PermissionDecision, PermissionMode, TurnStats, UiEvent } from '../shared/types'
import { claudeEnv, configDirOf } from './claudeAccount'
import { guruServer, type CreateAgents } from './splitWork'
import { agentExtras, getTokenSaver } from './tokenSaver'

const MAX_TOOL_RESULT_CHARS = 20_000

export type AgentOutput =
  | { type: 'event'; event: UiEvent }
  | { type: 'session'; sessionId: string; model: string }
  | { type: 'stream'; text: string }
  /** Tokens the last request sent: the whole conversation, which every following request sends again. */
  | { type: 'context'; tokens: number }
  /** `ok` is false when the summary failed; the request was paid for all the same. */
  | { type: 'compacted'; ok: boolean; preTokens?: number; postTokens?: number; costUsd: number }
  /** Everything still running in the background, as a whole. */
  | { type: 'background'; tasks: BackgroundTask[] }
  | { type: 'closed' }

export interface AgentOptions {
  cwd: string
  /** Folder of the documents attached to messages, which the agent reads on its own. */
  attachmentsDir: string
  permissionMode: PermissionMode
  model: AgentModel
  effort: AgentEffort | null
  /** Session to resume; the conversation survives app restarts through it. */
  sessionId: string | null
  /** Account whose login the agent runs under. */
  account: string | null
  /** Whether the claude.ai connectors are loaded; on when omitted. */
  connectors?: boolean
  /** Lets the agent hand tasks to new agents; it cannot when omitted. */
  createAgents?: CreateAgents
  emit(out: AgentOutput): void
}

/** What the turn in progress has cost so far. */
interface TurnTally extends TurnStats {
  /** Ids of the responses counted: a response comes as one message per content block. */
  seen: Set<string>
  /** Usage windows as they stood when the turn began. */
  usageAtStart: Map<string, number>
}

/** Share of a usage window the turn took; the five-hour window first, being the one a turn can visibly move. */
export function usageTaken(start: Map<string, number>, now: Map<string, number>): number | undefined {
  for (const type of ['five_hour', ...now.keys()]) {
    const from = start.get(type)
    const to = now.get(type)
    if (from !== undefined && to !== undefined) return Math.max(0, to - from)
  }
  return undefined
}

/** Unbounded queue feeding user messages to a long-lived query. */
class InputQueue implements AsyncIterable<SDKUserMessage> {
  private items: SDKUserMessage[] = []
  private waiter: ((r: IteratorResult<SDKUserMessage>) => void) | null = null
  private closed = false

  push(item: SDKUserMessage): void {
    if (this.waiter) {
      this.waiter({ value: item, done: false })
      this.waiter = null
    } else {
      this.items.push(item)
    }
  }

  close(): void {
    this.closed = true
    this.waiter?.({ value: undefined, done: true })
    this.waiter = null
  }

  [Symbol.asyncIterator](): AsyncIterator<SDKUserMessage> {
    return {
      next: () => {
        const item = this.items.shift()
        if (item) return Promise.resolve({ value: item, done: false })
        if (this.closed) return Promise.resolve({ value: undefined, done: true })
        return new Promise((resolve) => (this.waiter = resolve))
      }
    }
  }
}

interface PendingPermission {
  toolName: string
  input: Record<string, unknown>
  suggestions?: PermissionUpdate[]
  resolve(result: PermissionResult): void
}

function flattenContent(content: unknown): string {
  if (typeof content === 'string') return content
  if (!Array.isArray(content)) return content == null ? '' : JSON.stringify(content)
  return content
    .map((block) => {
      if (block?.type === 'text') return block.text as string
      if (block?.type === 'image') return '[image]'
      return JSON.stringify(block)
    })
    .join('\n')
}

/**
 * One Claude Code process bound to one feature worktree. The process stays
 * alive across turns; it is started lazily on the first message and resumed
 * from the stored session id after a restart.
 */
export class AgentSession {
  private q: Query | null = null
  private input: InputQueue | null = null
  private pending = new Map<string, PendingPermission>()
  private sessionId: string | null
  private streamed = ''
  private interrupted = false
  /** Cost counters are cumulative per process, so a turn's cost is a delta. */
  private processCostUsd = 0
  private permissionMode: PermissionMode
  private model: AgentModel
  private effort: AgentEffort | null
  /** Compactions asked for and not finished yet: their results are not turns of the user's. */
  private compactions = 0
  private compactedFrom: { preTokens: number; postTokens?: number } | null = null
  private contextTokens = 0
  private turn: TurnTally | null = null
  /** Last reported share of each usage window, by its type. */
  private usage = new Map<string, number>()
  /** Live background tasks as the SDK last reported them, and what we know of each one's progress. */
  private bgTasks: { task_id: string; task_type: string; subagent_type?: string; description: string }[] = []
  private bgMeta = new Map<string, { startedAt: number; detail?: string; toolUses?: number }>()

  constructor(private readonly opts: AgentOptions) {
    this.sessionId = opts.sessionId
    this.permissionMode = opts.permissionMode
    this.model = opts.model
    this.effort = opts.effort
  }

  /** Whether the agent is still blocked on an answer from the user. */
  get hasPendingRequests(): boolean {
    return this.pending.size > 0
  }

  get isRunning(): boolean {
    return this.q !== null
  }

  /**
   * With `compactFirst`, the conversation is summarised before the message goes:
   * after a long pause the prompt cache is gone, and the next requests would
   * otherwise pay for the whole conversation again, then read all of it each time.
   */
  send(text: string, images: ImageInput[] = [], compactFirst = false): void {
    if (!this.q) this.start()
    this.interrupted = false
    this.turn ??= {
      seen: new Set(),
      usageAtStart: new Map(this.usage),
      requests: 0,
      tokens: 0,
      subagentTokens: 0,
      contextFrom: 0,
      contextTo: 0
    }
    if (compactFirst) {
      this.compactions++
      this.input!.push({ type: 'user', message: { role: 'user', content: '/compact' }, parent_tool_use_id: null })
    }
    this.input!.push({
      type: 'user',
      message: {
        role: 'user',
        content: images.length
          ? [
              ...images.map((image) => ({
                type: 'image' as const,
                source: { type: 'base64' as const, media_type: image.mediaType, data: image.data }
              })),
              // The API refuses an empty text block: images can go alone.
              ...(text ? [{ type: 'text' as const, text }] : [])
            ]
          : text
      },
      parent_tool_use_id: null
    })
  }

  respond(requestId: string, decision: PermissionDecision): boolean {
    const pending = this.pending.get(requestId)
    if (!pending) return false
    this.pending.delete(requestId)
    if (decision.behavior === 'deny') {
      pending.resolve({ behavior: 'deny', message: decision.message || 'The user denied this action.' })
    } else {
      pending.resolve({
        behavior: 'allow',
        // AskUserQuestion is answered by allowing it with the answers filled in.
        updatedInput: decision.answers ? { ...pending.input, answers: decision.answers } : pending.input,
        ...(decision.always && pending.suggestions ? { updatedPermissions: pending.suggestions } : {})
      })
    }
    this.opts.emit({
      type: 'event',
      event: { kind: 'permission_resolved', requestId, behavior: decision.behavior }
    })
    return true
  }

  /** Applies to the running turn as well as the next ones. */
  async setPermissionMode(mode: PermissionMode): Promise<void> {
    this.permissionMode = mode
    if (!this.q) return
    await this.q.setPermissionMode(mode)
    if (mode !== 'bypassPermissions') return
    // Requests already on screen were asked under the previous mode; a question still needs its answer.
    for (const [requestId, pending] of [...this.pending]) {
      if (pending.toolName !== 'AskUserQuestion') this.respond(requestId, { behavior: 'allow' })
    }
  }

  /** Commands the session understands, its skills and the user's own included; null before the process is up. */
  async commands(): Promise<SlashCommandInfo[] | null> {
    if (!this.q) return null
    const list = await this.q.supportedCommands()
    return list.map((c) => ({ name: c.name, description: c.description, ...(c.argumentHint ? { argumentHint: c.argumentHint } : {}) }))
  }

  /** What fills the context window, by category; null before the process is up. Estimated from the last response, without extra token counts. */
  async contextUsage(): Promise<ContextUsage | null> {
    if (!this.q) return null
    const r = await this.q.getContextUsage({ detail: 'summary' })
    return {
      model: r.model,
      totalTokens: r.totalTokens,
      maxTokens: r.rawMaxTokens || r.maxTokens,
      percentage: r.percentage,
      categories: r.categories.map((c) => ({ ...(c.id ? { id: c.id } : {}), name: c.name, tokens: c.tokens, kind: c.kind })),
      mcpServers: byServer(r.mcpTools),
      memoryFiles: r.memoryFiles.map(({ path, type, tokens }) => ({ path, type, tokens })),
      skills: (r.skills?.skillFrontmatter ?? []).map(({ name, tokens }: { name: string; tokens: number }) => ({ name, tokens }))
    }
  }

  /** Takes effect from the next request. */
  async setModel(model: AgentModel): Promise<void> {
    this.model = model
    await this.q?.setModel(model)
  }

  /** Takes effect from the next request; without an effort, the model's own default applies. */
  async setEffort(effort: AgentEffort | null): Promise<void> {
    this.effort = effort
    await this.q?.applyFlagSettings({ effortLevel: effort })
  }

  async interrupt(): Promise<void> {
    if (!this.q) return
    this.interrupted = true
    this.denyAllPending('Interrupted by the user.')
    await this.q.interrupt()
  }

  close(): void {
    this.denyAllPending('The session was closed.')
    this.input?.close()
    this.q?.close()
  }

  private start(): void {
    this.input = new InputQueue()
    this.processCostUsd = 0
    this.compactions = 0
    this.compactedFrom = null
    // A folder missing at start-up is skipped, and reading from it would then ask for permission.
    mkdirSync(this.opts.attachmentsDir, { recursive: true })
    const extras = agentExtras(configDirOf(this.opts.account), this.model, { connectors: this.opts.connectors })
    this.q = query({
      prompt: this.input,
      options: {
        env: { ...claudeEnv(this.opts.account), ...extras.env },
        cwd: this.opts.cwd,
        model: this.model,
        ...(this.effort ? { effort: this.effort } : {}),
        additionalDirectories: [this.opts.attachmentsDir],
        permissionMode: this.permissionMode,
        // Only makes bypass available, so the mode can be switched to it mid-session.
        allowDangerouslySkipPermissions: true,
        ...(this.sessionId ? { resume: this.sessionId } : {}),
        includePartialMessages: true,
        systemPrompt: { type: 'preset', preset: 'claude_code', ...(extras.appendSystemPrompt ? { append: extras.appendSystemPrompt } : {}) },
        settingSources: ['user', 'project', 'local'],
        ...(extras.settings ? { settings: extras.settings } : {}),
        ...(this.opts.createAgents ? { mcpServers: guruServer(this.opts.createAgents) } : {}),
        canUseTool: (toolName, input, { suggestions, decisionReason, signal }) =>
          this.askPermission(toolName, input, suggestions, decisionReason, signal)
      }
    })
    void this.pump(this.q)
  }

  private askPermission(
    toolName: string,
    input: Record<string, unknown>,
    suggestions: PermissionUpdate[] | undefined,
    reason: string | undefined,
    signal: AbortSignal
  ): Promise<PermissionResult> {
    const requestId = randomUUID()
    return new Promise<PermissionResult>((resolve) => {
      this.pending.set(requestId, { toolName, input, suggestions, resolve })
      signal.addEventListener('abort', () => {
        if (this.pending.delete(requestId)) {
          resolve({ behavior: 'deny', message: 'Request cancelled.' })
          this.opts.emit({ type: 'event', event: { kind: 'permission_resolved', requestId, behavior: 'deny' } })
        }
      })
      this.opts.emit({
        type: 'event',
        event: {
          kind: 'permission_request',
          requestId,
          toolName,
          input,
          canAlwaysAllow: Boolean(suggestions?.length),
          ...(reason ? { reason } : {})
        }
      })
    })
  }

  private denyAllPending(message: string): void {
    // Emptied first: the status projection reads hasPendingRequests while handling each event.
    const denied = [...this.pending]
    this.pending.clear()
    for (const [requestId, pending] of denied) {
      pending.resolve({ behavior: 'deny', message })
      this.opts.emit({ type: 'event', event: { kind: 'permission_resolved', requestId, behavior: 'deny' } })
    }
  }

  private async pump(q: Query): Promise<void> {
    try {
      for await (const message of q) this.handle(message)
    } catch (err) {
      if (!this.interrupted) {
        this.opts.emit({ type: 'event', event: { kind: 'error', message: err instanceof Error ? err.message : String(err) } })
      }
    } finally {
      if (this.q === q) {
        this.q = null
        this.input = null
      }
      this.denyAllPending('The session ended.')
      this.setStream('')
      this.turn = null
      this.bgTasks = []
      this.bgMeta.clear()
      this.emitBackground()
      this.opts.emit({ type: 'closed' })
    }
  }

  private setStream(text: string): void {
    if (text === this.streamed) return
    this.streamed = text
    this.opts.emit({ type: 'stream', text })
  }

  private emitBackground(): void {
    this.opts.emit({
      type: 'background',
      tasks: this.bgTasks.map((task) => {
        const meta = this.bgMeta.get(task.task_id) ?? { startedAt: Date.now() }
        this.bgMeta.set(task.task_id, meta)
        return {
          id: task.task_id,
          kind: task.subagent_type ?? task.task_type,
          description: task.description,
          startedAt: meta.startedAt,
          detail: meta.detail,
          toolUses: meta.toolUses
        }
      })
    })
  }

  private handle(m: SDKMessage): void {
    const emit = (event: UiEvent) => this.opts.emit({ type: 'event', event })

    switch (m.type) {
      case 'system':
        if (m.subtype === 'init') {
          this.sessionId = m.session_id
          this.opts.emit({ type: 'session', sessionId: m.session_id, model: m.model })
        } else if (m.subtype === 'background_tasks_changed') {
          this.bgTasks = m.tasks.filter((task) => !task.ambient)
          const live = new Set(this.bgTasks.map((task) => task.task_id))
          for (const id of this.bgMeta.keys()) if (!live.has(id)) this.bgMeta.delete(id)
          this.emitBackground()
        } else if (m.subtype === 'task_started') {
          this.bgMeta.set(m.task_id, { startedAt: Date.now() })
          this.emitBackground()
        } else if (m.subtype === 'task_progress') {
          const meta = this.bgMeta.get(m.task_id) ?? { startedAt: Date.now() - m.usage.duration_ms }
          meta.toolUses = m.usage.tool_uses
          meta.detail = m.summary ?? (m.last_tool_name ? m.last_tool_name : meta.detail)
          this.bgMeta.set(m.task_id, meta)
          this.emitBackground()
        } else if (m.subtype === 'compact_boundary') {
          const from = { preTokens: m.compact_metadata.pre_tokens, postTokens: m.compact_metadata.post_tokens }
          // Typed by the user as /compact: the turn is theirs, only the notice is ours to add.
          if (this.compactions > 0) this.compactedFrom = from
          else this.opts.emit({ type: 'compacted', ok: true, ...from, costUsd: 0 })
        } else if (m.subtype === 'local_command_output') {
          if (m.content.trim()) emit({ kind: 'assistant_text', text: m.content })
        }
        return

      case 'stream_event': {
        if (m.parent_tool_use_id) return
        const ev = m.event
        if (ev.type === 'content_block_delta' && ev.delta.type === 'text_delta') {
          this.setStream(this.streamed + ev.delta.text)
        }
        return
      }

      case 'assistant': {
        this.tally(m.message.id, m.message.usage, Boolean(m.parent_tool_use_id))
        // Sub-agent chatter stays out of the feature transcript.
        if (m.parent_tool_use_id) return
        const usage = m.message.usage
        const tokens = usage
          ? usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0)
          : 0
        if (tokens && tokens !== this.contextTokens) {
          this.contextTokens = tokens
          this.opts.emit({ type: 'context', tokens })
        }
        for (const block of m.message.content) {
          if (block.type === 'text' && block.text.trim()) {
            this.setStream('')
            emit({ kind: 'assistant_text', text: block.text })
          } else if (block.type === 'tool_use') {
            emit({
              kind: 'tool_use',
              toolUseId: block.id,
              name: block.name,
              input: (block.input ?? {}) as Record<string, unknown>
            })
          }
        }
        return
      }

      case 'user': {
        if (m.parent_tool_use_id) return
        if (typeof m.message.content === 'string') {
          // Local commands (/mcp, /cost…) answer as a user message wrapping their output in tags.
          const output = localCommandOutput(m.message.content)
          if (output) emit({ kind: 'assistant_text', text: output })
          return
        }
        for (const block of m.message.content) {
          if (block.type !== 'tool_result') continue
          const content = flattenContent(block.content)
          emit({
            kind: 'tool_result',
            toolUseId: block.tool_use_id,
            content:
              content.length > MAX_TOOL_RESULT_CHARS
                ? `${content.slice(0, MAX_TOOL_RESULT_CHARS)}\n… (${content.length - MAX_TOOL_RESULT_CHARS} more characters)`
                : content,
            isError: Boolean(block.is_error)
          })
        }
        return
      }

      case 'result': {
        this.setStream('')
        const turnCostUsd = Math.max(0, m.total_cost_usd - this.processCostUsd)
        this.processCostUsd = m.total_cost_usd
        if (this.compactions > 0) {
          // The user's own message is next in line: their turn has not ended.
          this.compactions--
          const from = this.compactedFrom
          this.compactedFrom = null
          this.opts.emit({ type: 'compacted', ok: Boolean(from), ...from, costUsd: turnCostUsd })
          return
        }
        const stats = this.turnStats()
        emit({
          kind: 'result',
          isError: m.is_error,
          interrupted: this.interrupted,
          text: m.subtype === 'success' ? m.result : m.errors.join('\n'),
          turnCostUsd,
          ...(stats ? { stats } : {})
        })
        this.interrupted = false
        return
      }

      case 'rate_limit_event': {
        const info = m.rate_limit_info
        if (info.utilization !== undefined) {
          const type = info.rateLimitType ?? ''
          // A process's first report comes during its first turn: the turn is measured from there.
          if (this.turn && !this.turn.usageAtStart.has(type)) this.turn.usageAtStart.set(type, info.utilization)
          this.usage.set(type, info.utilization)
        }
        emit({
          kind: 'rate_limit',
          status: info.status,
          ...(info.resetsAt ? { resetsAt: info.resetsAt } : {}),
          ...(info.rateLimitType ? { limitType: info.rateLimitType } : {}),
          ...(info.utilization !== undefined ? { utilization: info.utilization } : {})
        })
        return
      }
    }
  }

  /**
   * Counts a response towards the turn, and stops a turn past its budget: an
   * agent left to itself can go through hundreds of requests on one message.
   */
  private tally(id: string, usage: { input_tokens: number; cache_creation_input_tokens?: number | null; cache_read_input_tokens?: number | null } | undefined, subagent: boolean): void {
    const turn = this.turn
    if (!turn || !usage || turn.seen.has(id)) return
    turn.seen.add(id)
    const sent = usage.input_tokens + (usage.cache_creation_input_tokens ?? 0) + (usage.cache_read_input_tokens ?? 0)
    turn.requests++
    turn.tokens += sent
    if (subagent) turn.subagentTokens += sent
    else {
      turn.contextFrom ||= sent
      turn.contextTo = sent
    }
    const budget = getTokenSaver().turnBudget
    if (budget > 0 && turn.tokens >= budget && !turn.paused && !this.interrupted) {
      turn.paused = true
      this.opts.emit({ type: 'event', event: { kind: 'notice', notice: { code: 'turn_paused', tokens: turn.tokens, requests: turn.requests } } })
      void this.interrupt()
    }
  }

  /** The finished turn's figures; the next message starts a new count. */
  private turnStats(): TurnStats | null {
    const turn = this.turn
    this.turn = null
    if (!turn || !turn.requests) return null
    const usage = usageTaken(turn.usageAtStart, this.usage)
    return {
      requests: turn.requests,
      tokens: turn.tokens,
      subagentTokens: turn.subagentTokens,
      contextFrom: turn.contextFrom,
      contextTo: turn.contextTo,
      // Nothing reported since the turn began says nothing of what it took.
      ...(usage ? { usage } : {}),
      ...(turn.paused ? { paused: true } : {})
    }
  }

}
