import { isLoginError } from '../../shared/accounts'
import type { Dict, Lang } from '../../shared/i18n'
import { agentTasks } from '../../shared/splitWork'
import { formatReset } from '../../shared/time'
import type { FileRef, ImageRef, Notice, Question, StoredEvent, TurnStats } from '../../shared/types'

export type Item =
  | { type: 'user'; seq: number; text: string; images: ImageRef[]; files: FileRef[] }
  | { type: 'assistant'; seq: number; text: string }
  | {
      type: 'tool'
      seq: number
      name: string
      input: Record<string, unknown>
      result?: { content: string; isError: boolean }
      /** The turn ended without this call ever reporting a result. */
      orphaned?: boolean
    }
  | {
      type: 'permission'
      seq: number
      requestId: string
      toolName: string
      input: Record<string, unknown>
      canAlwaysAllow: boolean
      reason?: string
      resolved?: 'allow' | 'deny'
    }
  | { type: 'turn_end'; seq: number; costUsd: number; interrupted: boolean; error?: string; stats?: TurnStats }
  | { type: 'note'; seq: number; text: string; tone: 'info' | 'warn' | 'error'; /** Offers to carry on a turn the budget stopped. */ resume?: boolean }

/**
 * What can be offered once the agent stopped: carrying on, and sending the last message
 * again when its turn failed, signing in when that is why it failed. Null when nothing ran, or when a paused turn already offers it.
 */
export function followUp(items: Item[]): { retry: string | null; login: boolean } | null {
  const asked = items.findLastIndex((i) => i.type === 'user')
  const message = items[asked]
  const answer = items.slice(asked + 1)
  if (message?.type !== 'user' || !answer.length || answer.some((i) => i.type === 'note' && i.resume)) return null
  const last = answer.findLast((i) => (i.type === 'turn_end' && i.error) || (i.type === 'note' && i.tone === 'error'))
  const reason = last?.type === 'turn_end' ? last.error : last?.type === 'note' ? last.text : undefined
  // Attachments are not sent again: without them the message would not mean the same.
  const whole = message.text && !message.images.length && !message.files.length
  return { retry: last && whole ? message.text : null, login: Boolean(reason && isLoginError(reason)) }
}

export interface Todo {
  content: string
  status: 'pending' | 'in_progress' | 'completed'
  activeForm?: string
}

export interface Transcript {
  items: Item[]
  /** Latest task list published by the agent, if any. */
  todos: Todo[]
}

function noticeText(notice: Notice, t: Dict): string {
  switch (notice.code) {
    case 'app_closed':
      return t.notice.appClosed
    case 'linear_moved':
      return t.notice.linearMoved(notice.identifier, notice.state)
    case 'linear_failed':
      return t.notice.linearFailed(notice.identifier, notice.reason)
    case 'context_compacted':
      return t.notice.contextCompacted(notice.preTokens, notice.postTokens)
    case 'queued':
      return t.notice.queued(notice.maxRunning)
    case 'account_switched':
      return t.notice.accountSwitched(notice.from, notice.to, notice.resumed)
    case 'turn_paused':
      return t.notice.turnPaused(notice.tokens, notice.requests)
    case 'agents_created':
      return t.notice.agentsCreated(notice.titles)
  }
}

/** Folds the flat journal into display items, pairing results and answers with what they belong to. */
export function buildTranscript(events: StoredEvent[], t: Dict, lang: Lang): Transcript {
  const items: Item[] = []
  const tools = new Map<string, Extract<Item, { type: 'tool' }>>()
  const permissions = new Map<string, Extract<Item, { type: 'permission' }>>()
  let todos: Todo[] = []
  /** Reset time of the usage window already warned about, to warn once per window. */
  let warnedReset: number | undefined | null = null
  const orphanOpenTools = () => {
    for (const tool of tools.values()) if (!tool.result) tool.orphaned = true
  }

  for (const { seq, event: ev } of events) {
    switch (ev.kind) {
      case 'user':
        items.push({ type: 'user', seq, text: ev.text, images: ev.images ?? [], files: ev.files ?? [] })
        break
      case 'assistant_text':
        items.push({ type: 'assistant', seq, text: ev.text })
        break
      case 'tool_use': {
        if (ev.name === 'TodoWrite' && Array.isArray(ev.input.todos)) {
          todos = ev.input.todos as Todo[]
          break
        }
        // The question card that follows already shows everything this call contains.
        if (ev.name === 'AskUserQuestion') break
        const item: Extract<Item, { type: 'tool' }> = { type: 'tool', seq, name: ev.name, input: ev.input }
        tools.set(ev.toolUseId, item)
        items.push(item)
        break
      }
      case 'tool_result': {
        const tool = tools.get(ev.toolUseId)
        if (tool) tool.result = { content: ev.content, isError: ev.isError }
        break
      }
      case 'permission_request': {
        const item: Extract<Item, { type: 'permission' }> = {
          type: 'permission',
          seq,
          requestId: ev.requestId,
          toolName: ev.toolName,
          input: ev.input,
          canAlwaysAllow: ev.canAlwaysAllow,
          reason: ev.reason
        }
        permissions.set(ev.requestId, item)
        items.push(item)
        break
      }
      case 'permission_resolved': {
        const permission = permissions.get(ev.requestId)
        if (permission) permission.resolved = ev.behavior
        break
      }
      case 'result':
        orphanOpenTools()
        items.push({
          type: 'turn_end',
          seq,
          costUsd: ev.turnCostUsd,
          interrupted: ev.interrupted,
          ...(ev.stats ? { stats: ev.stats } : {}),
          ...(ev.isError && !ev.interrupted && ev.text ? { error: ev.text } : {})
        })
        break
      case 'rate_limit':
        if (ev.status === 'rejected') {
          items.push({ type: 'note', seq, tone: 'error', text: t.notice.limitReached(formatReset(ev.resetsAt, lang), ev.limitType) })
        } else if (ev.status === 'allowed_warning' && warnedReset !== ev.resetsAt) {
          warnedReset = ev.resetsAt
          items.push({ type: 'note', seq, tone: 'warn', text: t.notice.limitNear(formatReset(ev.resetsAt, lang), ev.limitType) })
        }
        break
      case 'error':
        items.push({ type: 'note', seq, tone: 'error', text: ev.message })
        break
      case 'notice':
        // Notices mark a turn cut short by the app closing, but for this one, written while its call runs.
        if (ev.notice?.code !== 'agents_created') orphanOpenTools()
        items.push({
          type: 'note',
          seq,
          tone: ev.notice?.code === 'turn_paused' ? 'warn' : 'info',
          text: ev.notice ? noticeText(ev.notice, t) : (ev.text ?? ''),
          ...(ev.notice?.code === 'turn_paused' ? { resume: true } : {})
        })
        break
    }
  }
  return { items, todos }
}

/** One-line description of what a tool call is about. */
export function toolSummary(input: Record<string, unknown>, toolName = ''): string {
  const tasks = agentTasks(toolName, input)
  if (tasks.length) return tasks.map((task) => task.title).join(', ')
  for (const key of ['file_path', 'command', 'pattern', 'url', 'query', 'description', 'path', 'skill']) {
    const value = input[key]
    if (typeof value === 'string' && value) return value.split('\n')[0]
  }
  return ''
}

export function asQuestions(input: Record<string, unknown>): Question[] {
  return Array.isArray(input.questions) ? (input.questions as Question[]) : []
}

/**
 * The first request still waiting for an answer that "allow" settles by itself: a question
 * needs the user's own answers, so it is never the one a shortcut approves.
 */
export function pendingRequest(events: StoredEvent[]): { requestId: string } | null {
  const open = new Map<string, string>()
  for (const { event } of events) {
    if (event.kind === 'permission_request') open.set(event.requestId, event.toolName)
    else if (event.kind === 'permission_resolved') open.delete(event.requestId)
  }
  for (const [requestId, toolName] of open) if (toolName !== 'AskUserQuestion') return { requestId }
  return null
}

export type ToolItem = Extract<Item, { type: 'tool' }>

/** What the thread shows: items, with runs of two or more tool calls folded into one cluster. */
export type Block = Item | { type: 'tools'; seq: number; tools: ToolItem[] }

/** Consecutive tool calls make a wall of boxes; a cluster keeps the conversation readable. */
export function groupTools(items: Item[]): Block[] {
  const out: Block[] = []
  let run: ToolItem[] = []
  const flush = () => {
    if (run.length === 1) out.push(run[0])
    else if (run.length > 1) out.push({ type: 'tools', seq: run[0].seq, tools: run })
    run = []
  }
  for (const item of items) {
    if (item.type === 'tool') run.push(item)
    else {
      flush()
      out.push(item)
    }
  }
  flush()
  return out
}

/** How a tool call stands, for its icon and its label. */
export function toolState(tool: ToolItem): 'running' | 'failed' | 'done' | 'orphaned' {
  if (!tool.result) return tool.orphaned ? 'orphaned' : 'running'
  return tool.result.isError ? 'failed' : 'done'
}
