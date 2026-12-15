import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentOutput } from '../src/main/agent'

const sdk = vi.hoisted(() => ({ messages: [] as unknown[], interrupt: vi.fn() }))

vi.mock('@anthropic-ai/claude-agent-sdk', () => ({
  query: () => {
    let stopped = false
    sdk.interrupt.mockImplementation(async () => {
      stopped = true
    })
    return {
      async *[Symbol.asyncIterator]() {
        for (const m of sdk.messages) {
          // An interrupted turn still ends with its result.
          if (stopped && (m as { type: string }).type !== 'result') continue
          yield m
        }
      },
      interrupt: sdk.interrupt,
      close: () => {}
    }
  }
}))

const { AgentSession, usageTaken } = await import('../src/main/agent')
const { setTokenSaver } = await import('../src/main/tokenSaver')
const { DEFAULT_TOKEN_SAVER } = await import('../src/shared/tokenSaver')

const reply = (id: string, read: number, subagent = false) => ({
  type: 'assistant',
  parent_tool_use_id: subagent ? 'task' : null,
  message: { id, usage: { input_tokens: 0, cache_read_input_tokens: read, cache_creation_input_tokens: 0 }, content: [] }
})
const result = { type: 'result', subtype: 'success', is_error: false, result: '', total_cost_usd: 1 }

function run(): Promise<AgentOutput[]> {
  const out: AgentOutput[] = []
  return new Promise((resolve) => {
    const session = new AgentSession({
      cwd: tmpdir(),
      attachmentsDir: join(mkdtempSync(join(tmpdir(), 'baton-agent-')), 'files'),
      permissionMode: 'default',
      model: 'sonnet',
      effort: null,
      sessionId: null,
      account: null,
      emit: (o) => {
        out.push(o)
        if (o.type === 'closed') resolve(out)
      }
    })
    session.send('go')
  })
}

const events = (out: AgentOutput[]) => out.flatMap((o) => (o.type === 'event' ? [o.event] : []))

describe('agent turn figures', () => {
  beforeEach(() => {
    sdk.interrupt.mockClear()
    setTokenSaver({ ...DEFAULT_TOKEN_SAVER, rtk: false, turnBudget: 5_000_000 })
  })

  it('counts each request once, sub-agents apart, and the context at both ends', async () => {
    sdk.messages = [reply('m1', 30_000), reply('m1', 30_000), reply('s1', 8_000, true), reply('m2', 45_000), result]
    const end = events(await run()).find((e) => e.kind === 'result')
    expect(end).toMatchObject({ stats: { requests: 3, tokens: 83_000, subagentTokens: 8_000, contextFrom: 30_000, contextTo: 45_000 } })
    expect(sdk.interrupt).not.toHaveBeenCalled()
  })

  it('stops a turn past its budget and says so', async () => {
    sdk.messages = [reply('m1', 3_000_000), reply('m2', 3_000_000), reply('m3', 3_000_000), result]
    const all = events(await run())
    expect(sdk.interrupt).toHaveBeenCalledTimes(1)
    expect(all).toContainEqual({ kind: 'notice', notice: { code: 'turn_paused', tokens: 6_000_000, requests: 2 } })
    expect(all.find((e) => e.kind === 'result')).toMatchObject({ interrupted: true, stats: { requests: 2, paused: true } })
  })

  it('lets a turn run on when the budget is off', async () => {
    setTokenSaver({ ...DEFAULT_TOKEN_SAVER, rtk: false, turnBudget: 0 })
    sdk.messages = [reply('m1', 30_000_000), result]
    await run()
    expect(sdk.interrupt).not.toHaveBeenCalled()
  })

  it('measures the share of the limit on the five-hour window first', () => {
    const start = new Map([['five_hour', 0.2], ['seven_day', 0.5]])
    expect(usageTaken(start, new Map([['five_hour', 0.26], ['seven_day', 0.51]]))).toBeCloseTo(0.06)
    expect(usageTaken(new Map([['seven_day', 0.5]]), new Map([['seven_day', 0.52]]))).toBeCloseTo(0.02)
    expect(usageTaken(new Map(), new Map([['five_hour', 0.3]]))).toBeUndefined()
  })
})
