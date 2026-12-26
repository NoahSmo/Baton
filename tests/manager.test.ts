import { execFileSync } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentOptions } from '../src/main/agent'

/** What each fake agent was sent, in order. */
const sent: { featureId: string; text: string; compactFirst: boolean }[] = []
const agents = new Map<string, AgentOptions>()

vi.mock('../src/main/agent', () => ({
  AgentSession: class {
    constructor(private readonly opts: AgentOptions) {
      agents.set(opts.cwd, opts)
    }
    send(text: string, _images: unknown[], compactFirst = false) {
      sent.push({ featureId: this.opts.cwd, text, compactFirst })
    }
    setModel = vi.fn()
    close = vi.fn()
    get hasPendingRequests() {
      return false
    }
  }
}))

import { setAccounts } from '../src/main/claudeAccount'
import { Manager, type ManagerSink } from '../src/main/manager'
import { Store } from '../src/main/store'
import { DICTS } from '../src/shared/i18n'
import type { Feature, UsageWarning } from '../src/shared/types'

const HOUR = 60 * 60 * 1000

function setup(maxRunning = 1) {
  const dir = mkdtempSync(join(tmpdir(), 'baton-manager-'))
  const store = new Store(':memory:')
  store.insertProject({ id: 'p', name: 'P', path: dir, color: '#fff', linearProjects: [], linearLabels: [], commands: [], templates: [], worktrees: true, accountIds: [], qa: { enabled: false, command: '' } })
  const warnings: (UsageWarning | null)[] = []
  const lifted: string[][] = []
  const sink: ManagerSink = {
    event: () => {},
    feature: () => {},
    featureRemoved: () => {},
    projectRemoved: () => {},
    stream: () => {},
    backgroundTasks: () => {},
    attention: () => {},
    usageWarning: (w) => warnings.push(w),
    usageWindows: () => {},
    usageSpent: () => {},
    limitLifted: (stopped) => lifted.push(stopped.map((f) => f.id))
  }
  let max = maxRunning
  const manager = new Manager(store, join(dir, 'wt'), join(dir, 'att'), join(dir, 'trash'), {} as never, () => DICTS.en, () => max, sink)
  const add = (id: string, over: Partial<Feature> = {}) =>
    store.insertFeature({
      id,
      projectId: 'p',
      title: id,
      linear: null,
      branch: id,
      // The fake agent is keyed by it.
      worktreePath: id,
      status: 'idle',
      permissionMode: 'default',
      agentModel: 'sonnet',
      agentEffort: null,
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
      createdAt: 0,
      updatedAt: 0,
      ...over
    })
  /** Plays the end of a turn as the agent would report it. */
  const finish = (id: string) =>
    agents.get(id)!.emit({
      type: 'event',
      event: { kind: 'result', isError: false, interrupted: false, text: '', turnCostUsd: 0 }
    })
  return { store, manager, add, finish, warnings, lifted, setMax: (n: number) => (max = n) }
}

const flush = () => new Promise((resolve) => setTimeout(resolve, 0))

beforeEach(() => {
  sent.length = 0
  agents.clear()
})

describe('agent slots', () => {
  it('queues an agent while the slots are taken, and starts it when one frees up', async () => {
    const { store, manager, add, finish } = setup(1)
    add('a')
    add('b')
    manager.send('a', 'go a')
    manager.send('b', 'go b')
    expect(sent.map((s) => s.featureId)).toEqual(['a'])
    expect(store.getFeature('b')!.status).toBe('queued')

    finish('a')
    await flush()
    expect(sent.map((s) => s.featureId)).toEqual(['a', 'b'])
    expect(store.getFeature('b')!.status).toBe('working')
  })

  it('lets a running agent take more messages without a slot of its own', () => {
    const { manager, add } = setup(1)
    add('a')
    manager.send('a', 'one')
    manager.send('a', 'two')
    expect(sent.map((s) => s.text)).toEqual(['one', 'two'])
  })

  it('keeps every message of a queued agent, in order', async () => {
    const { manager, add, finish } = setup(1)
    add('a')
    add('b')
    manager.send('a', 'go')
    manager.send('b', 'one')
    manager.send('b', 'two')
    finish('a')
    await flush()
    expect(sent.filter((s) => s.featureId === 'b').map((s) => s.text)).toEqual(['one', 'two'])
  })

  it('drops the messages of a queued agent that is stopped', () => {
    const { store, manager, add } = setup(1)
    add('a')
    add('b')
    manager.send('a', 'go')
    manager.send('b', 'go')
    void manager.interrupt('b')
    expect(store.getFeature('b')!.status).toBe('idle')
  })

  it('starts queued agents when the limit is raised', () => {
    const { manager, add, setMax } = setup(1)
    add('a')
    add('b')
    manager.send('a', 'go')
    manager.send('b', 'go')
    setMax(0)
    manager.startQueued()
    expect(sent.map((s) => s.featureId)).toEqual(['a', 'b'])
  })

  it('holds the queue while the usage limit refuses requests', async () => {
    const { manager, add, finish } = setup(1)
    add('a')
    add('b')
    manager.send('a', 'go')
    manager.send('b', 'go')
    agents.get('a')!.emit({
      type: 'event',
      event: { kind: 'rate_limit', status: 'rejected', resetsAt: Math.floor(Date.now() / 1000) + 3600 }
    })
    finish('a')
    await flush()
    expect(sent.map((s) => s.featureId)).toEqual(['a'])
  })

  const reject = (id: string, resetsAt = Math.floor(Date.now() / 1000) + 3600) =>
    agents.get(id)!.emit({ type: 'event', event: { kind: 'rate_limit', status: 'rejected', resetsAt, limitType: 'five_hour' } })

  it('hands the agents the limit stopped to the sink once it lifts', () => {
    const { store, manager, add, lifted } = setup(0)
    add('a')
    add('b')
    manager.send('a', 'go')
    reject('a')
    agents.get('a')!.emit({ type: 'event', event: { kind: 'rate_limit', status: 'allowed', limitType: 'five_hour' } })
    expect(lifted).toEqual([['a']])
    // Acted upon, but not kept: Claude sends one at every request.
    expect(store.listEvents('a').map((e) => e.event).filter((e) => e.kind === 'rate_limit')).toMatchObject([{ status: 'rejected' }])
  })

  it('queues a new message instead of sending it into the limit', () => {
    const { store, manager, add } = setup(0)
    add('a')
    add('b')
    manager.send('a', 'go')
    reject('a')
    manager.send('b', 'go')
    expect(store.getFeature('b')!.status).toBe('queued')
    expect(sent.map((s) => s.featureId)).toEqual(['a'])
  })

  it('lets everything go again once Claude allows the window', () => {
    const { store, manager, add, warnings } = setup(0)
    add('a')
    add('b')
    manager.send('a', 'go')
    reject('a')
    manager.send('b', 'go')
    agents.get('a')!.emit({ type: 'event', event: { kind: 'rate_limit', status: 'allowed', limitType: 'seven_day' } })
    expect(store.getFeature('b')!.status).toBe('queued')
    agents.get('a')!.emit({ type: 'event', event: { kind: 'rate_limit', status: 'allowed', limitType: 'five_hour' } })
    expect(store.getFeature('a')).toMatchObject({ status: 'idle', limitResetsAt: null })
    expect(store.getFeature('b')!.status).toBe('working')
    expect(warnings.at(-1)).toBeNull()
  })

  it('frees a limited agent once its reset time has passed', () => {
    vi.useFakeTimers()
    try {
      const { store, manager, add } = setup(0)
      add('a')
      manager.send('a', 'go')
      reject('a', Math.floor(Date.now() / 1000) + 60)
      expect(store.getFeature('a')!.status).toBe('limited')
      vi.advanceTimersByTime(66_000)
      expect(store.getFeature('a')).toMatchObject({ status: 'idle', limitResetsAt: null })
    } finally {
      vi.useRealTimers()
    }
  })

  it('frees a limited agent soon after waking from a sleep that spanned the reset', () => {
    vi.useFakeTimers()
    try {
      const { store, manager, add } = setup(0)
      add('a')
      manager.send('a', 'go')
      reject('a', Math.floor(Date.now() / 1000) + 5 * 3600)
      // Asleep: the clock moves on, timers do not.
      vi.setSystemTime(Date.now() + 24 * 3600_000)
      vi.advanceTimersByTime(30_000)
      expect(store.getFeature('a')).toMatchObject({ status: 'idle', limitResetsAt: null })
    } finally {
      vi.useRealTimers()
    }
  })

  it('does not stay limited across a restart once the reset has passed', () => {
    const { store, manager, add } = setup(0)
    add('a', { status: 'limited', limitResetsAt: Math.floor(Date.now() / 1000) - 60 })
    add('b', { status: 'limited', limitResetsAt: Math.floor(Date.now() / 1000) + 3600 })
    new Manager(store, '', '', '', {} as never, () => DICTS.en, () => 0, {
      event: () => {},
      feature: () => {},
      featureRemoved: () => {},
      projectRemoved: () => {},
      stream: () => {},
    backgroundTasks: () => {},
      attention: () => {},
      usageWarning: () => {},
      usageWindows: () => {},
      usageSpent: () => {},
    limitLifted: () => {}
    })
    expect(store.getFeature('a')!.status).toBe('idle')
    expect(store.getFeature('b')!.status).toBe('limited')
    manager.shutdown()
  })
})

describe('resuming after a pause', () => {
  it('compacts a big conversation whose cache has expired', () => {
    const { store, manager, add } = setup(0)
    add('a', { sessionId: 's', contextTokens: 150_000 })
    store.appendEvent('a', { kind: 'user', text: 'earlier' })
    vi.useFakeTimers({ now: Date.now() + 2 * HOUR, toFake: ['Date'] })
    try {
      manager.send('a', 'Continue')
    } finally {
      vi.useRealTimers()
    }
    expect(sent).toEqual([{ featureId: 'a', text: 'Continue', compactFirst: true }])
  })

  it('leaves a recent or small conversation alone', () => {
    const { store, manager, add } = setup(0)
    add('recent', { sessionId: 's', contextTokens: 150_000 })
    store.appendEvent('recent', { kind: 'user', text: 'earlier' })
    add('small', { sessionId: 's', contextTokens: 20_000 })
    store.appendEvent('small', { kind: 'user', text: 'earlier' })
    manager.send('recent', 'go')
    vi.useFakeTimers({ now: Date.now() + 2 * HOUR, toFake: ['Date'] })
    try {
      manager.send('small', 'go')
    } finally {
      vi.useRealTimers()
    }
    expect(sent.map((s) => s.compactFirst)).toEqual([false, false])
  })

  it('counts the compaction in the cost and the new size of the conversation', () => {
    const { store, add, manager } = setup(0)
    add('a', { costUsd: 1, contextTokens: 150_000 })
    manager.send('a', 'go')
    agents.get('a')!.emit({ type: 'compacted', ok: true, preTokens: 150_000, postTokens: 12_000, costUsd: 0.5 })
    expect(store.getFeature('a')).toMatchObject({ costUsd: 1.5, contextTokens: 12_000 })
  })
})

describe('usage warnings', () => {
  it('warns once per usage window', () => {
    const { manager, add, warnings } = setup(0)
    add('a')
    manager.send('a', 'go')
    const warn = (resetsAt: number) =>
      agents.get('a')!.emit({ type: 'event', event: { kind: 'rate_limit', status: 'allowed_warning', resetsAt, utilization: 0.9 } })
    warn(100)
    warn(100)
    warn(200)
    expect(warnings).toEqual([
      { limitType: undefined, resetsAt: 100, utilization: 0.9 },
      { limitType: undefined, resetsAt: 200, utilization: 0.9 }
    ])
  })
})

describe('the queue', () => {
  it('numbers queued agents and starts the one moved to the front first', async () => {
    const { manager, add, finish } = setup(1)
    add('a')
    add('b')
    add('c')
    manager.send('a', 'go')
    manager.send('b', 'go')
    manager.send('c', 'go')
    const places = () => Object.fromEntries(manager.getState().features.map((f) => [f.id, f.queuePosition]))
    expect(places()).toEqual({ a: null, b: 1, c: 2 })

    manager.promoteQueued('c')
    expect(places()).toEqual({ a: null, b: 2, c: 1 })

    finish('a')
    await flush()
    expect(sent.map((s) => s.featureId)).toEqual(['a', 'c'])
    expect(places()).toEqual({ a: null, b: 1, c: null })
  })

  it('ignores a request to move an agent that is not queued', () => {
    const { manager, add } = setup(1)
    add('a')
    expect(() => manager.promoteQueued('a')).not.toThrow()
  })
})

describe('several accounts', () => {
  const reject = (id: string) =>
    agents.get(id)!.emit({ type: 'event', event: { kind: 'rate_limit', status: 'rejected', resetsAt: Math.floor(Date.now() / 1000) + 3600 } })

  it('carries a turn over to the next account when one runs out, and stops when all have', () => {
    setAccounts([{ id: 'w', name: 'Work', configDir: '/nowhere' }], null)
    const { store, manager, add } = setup(0)
    add('a')
    manager.send('a', 'go')
    expect(store.getFeature('a')?.accountId).toBe('default')

    reject('a')
    expect(store.getFeature('a')).toMatchObject({ accountId: 'w', status: 'working' })
    expect(agents.get('a')!.account).toBe('w')
    expect(sent.map((s) => s.text)).toEqual(['go', 'go'])

    reject('a')
    expect(store.getFeature('a')?.status).toBe('limited')
    setAccounts([], null)
  })

  it('summarises a big conversation before the next account takes it over, its cache having none of it', () => {
    const home = mkdtempSync(join(tmpdir(), 'baton-accounts-'))
    const [from, to] = [join(home, 'from'), join(home, 'to')]
    mkdirSync(join(from, 'projects', 'a'), { recursive: true })
    writeFileSync(join(from, 'projects', 'a', 's.jsonl'), '{}\n')
    setAccounts([{ id: 'x', name: 'X', configDir: from }, { id: 'w', name: 'Work', configDir: to }], 'x')
    const { store, manager, add } = setup(0)
    store.updateProject({ ...store.getProject('p')!, accountIds: ['x', 'w'] })
    add('a', { sessionId: 's', contextTokens: 150_000 })
    // Inserting leaves the account out: it is set as an update.
    store.updateFeature({ ...store.getFeature('a')!, accountId: 'x' })
    manager.send('a', 'go')
    reject('a')
    expect(store.getFeature('a')).toMatchObject({ accountId: 'w', sessionId: 's' })
    expect(sent.map((s) => s.compactFirst)).toEqual([false, true])
    setAccounts([], null)
  })

  it('keeps a pinned project on its own accounts', () => {
    setAccounts([{ id: 'w', name: 'Work', configDir: '/nowhere' }], null)
    const { store, manager, add } = setup(0)
    store.updateProject({ ...store.getProject('p')!, accountIds: ['default'] })
    add('a')
    manager.send('a', 'go')
    reject('a')
    expect(store.getFeature('a')).toMatchObject({ accountId: 'default', status: 'limited' })
    setAccounts([], null)
  })
})

describe('organising agents', () => {
  it('pins and archives, and keeps it', () => {
    const { store, manager, add } = setup()
    add('a')
    manager.setPinned('a', true)
    manager.setArchived('a', true)
    expect(store.getFeature('a')).toMatchObject({ pinned: true, archived: true })
    manager.setArchived('a', false)
    expect(store.getFeature('a')).toMatchObject({ pinned: true, archived: false })
  })

  it('keeps a project\'s prompt templates, dropping empty ones and naming the unnamed', () => {
    const { store, manager } = setup()
    manager.setProjectTemplates('p', [
      { id: '1', name: ' Tests ', text: ' Add tests ' },
      { id: '2', name: '', text: 'Review the diff of this branch carefully' },
      { id: '3', name: 'Empty', text: '  ' }
    ])
    expect(store.getProject('p')!.templates).toEqual([
      { id: '1', name: 'Tests', text: 'Add tests' },
      { id: '2', name: 'Review the diff of this', text: 'Review the diff of this branch carefully' }
    ])
  })

  it('opens a folder that is not a git repository, without worktrees', async () => {
    const { manager } = setup()
    const dir = mkdtempSync(join(tmpdir(), 'baton-plain-'))
    const project = await manager.createProject({ path: dir, name: '', color: '#fff', linearProjects: [], worktrees: true })
    expect(project.worktrees).toBe(false)
    const feature = await manager.createFeature({ projectId: project.id, title: 'Tweak', prompt: '', permissionMode: 'default' })
    expect(feature.worktreePath).toBe(dir)
    expect(feature.branch).toBe('')
  })

  it('leaves the project folder alone when an agent working in it is removed', async () => {
    const { manager } = setup()
    const dir = mkdtempSync(join(tmpdir(), 'baton-plain-'))
    const project = await manager.createProject({ path: dir, name: 'Plain', color: '#fff', linearProjects: [], worktrees: false })
    const feature = await manager.createFeature({ projectId: project.id, title: 'Tweak', prompt: '', permissionMode: 'default' })
    await manager.removeFeature(feature.id)
    expect(existsSync(dir)).toBe(true)
    expect(manager.getState().features.find((f) => f.id === feature.id)).toBeUndefined()
  })

  it('never takes an agent working in place for a merged one', async () => {
    const { manager, add } = setup()
    add('inplace', { worktreePath: manager.getState().projects[0].path })
    expect(await manager.isMerged('inplace')).toBe(false)
  })

  it('adds up the cost of finished turns', () => {
    const { store, manager, add } = setup()
    add('a')
    manager.send('a', 'go')
    agents.get('a')!.emit({ type: 'event', event: { kind: 'result', isError: false, interrupted: false, text: '', turnCostUsd: 0.25 } })
    const turns = store.listTurnCosts()
    expect(turns).toHaveLength(1)
    expect(turns[0]).toMatchObject({ featureId: 'a', costUsd: 0.25 })
    expect(manager.turnCosts()).toEqual(turns)
  })

  it('counts compactions, and what a deleted agent cost', () => {
    const { store, manager, add } = setup()
    add('a', { title: 'Old one' })
    manager.send('a', 'go')
    agents.get('a')!.emit({ type: 'compacted', ok: true, preTokens: 9, postTokens: 1, costUsd: 0.5 })
    agents.get('a')!.emit({ type: 'event', event: { kind: 'result', isError: false, interrupted: false, text: '', turnCostUsd: 0.25 } })
    expect(store.listTurnCosts()).toEqual([
      expect.objectContaining({ featureId: 'a', costUsd: 0.25 }),
      expect.objectContaining({ featureId: 'a', costUsd: 0.5, compaction: true })
    ])
    store.deleteFeature('a')
    const deleted = { title: 'Old one', projectId: 'p' }
    expect(store.listTurnCosts()).toEqual([
      expect.objectContaining({ costUsd: 0.5, compaction: true, deleted }),
      expect.objectContaining({ costUsd: 0.25, deleted })
    ])
  })

  it('starts a new process after an expired login, so it reads the new one', async () => {
    const { store, manager, add } = setup()
    add('a')
    manager.send('a', 'go')
    const refused = agents.get('a')!
    const text = 'Failed to authenticate: OAuth session expired and could not be refreshed'
    refused.emit({ type: 'event', event: { kind: 'result', isError: true, interrupted: false, text, turnCostUsd: 0 } })
    expect(store.getFeature('a')!.status).toBe('error')
    manager.send('a', 'go')
    expect(agents.get('a')).not.toBe(refused)
    // The old process shutting down late does not stop the new turn.
    refused.emit({ type: 'closed' })
    expect(store.getFeature('a')!.status).toBe('working')
  })

  it('keeps the figures and the prompt of each counted turn', () => {
    const { store, add } = setup()
    add('a')
    store.appendEvent('a', { kind: 'user', text: 'first' })
    store.appendEvent('a', { kind: 'user', text: 'go' })
    const stats = { requests: 73, tokens: 26_800_000, subagentTokens: 1_000_000, contextFrom: 300_000, contextTo: 415_000 }
    store.appendEvent('a', { kind: 'result', isError: false, interrupted: false, text: '', turnCostUsd: 3, stats })
    expect(store.listTurnCosts()).toEqual([
      expect.objectContaining({ featureId: 'a', costUsd: 3, requests: 73, tokens: 26_800_000, subagentTokens: 1_000_000, prompt: 'go' })
    ])
  })
})

describe('splitting work', () => {
  function repo(maxRunning: number) {
    const ctx = setup(maxRunning)
    const { path } = ctx.store.getProject('p')!
    const run = (...args: string[]) => execFileSync('git', args, { cwd: path })
    run('init', '-q', '-b', 'main')
    run('-c', 'user.email=t@t', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'one')
    return ctx
  }
  const tasks = [
    { title: 'Fix login', prompt: 'fix it' },
    { title: 'Dark mode', prompt: 'add it' }
  ]

  it('gives each task an agent set up like the one asking, on its own branch, within the slots', async () => {
    const { store, manager, add } = repo(2)
    add('a', { agentModel: 'opus', permissionMode: 'acceptEdits' })
    manager.send('a', 'two things')
    const answer = await agents.get('a')!.createAgents!(tasks)
    const child = (title: string) => store.listFeatures().find((f) => f.title === title)!
    expect(child('Fix login')).toMatchObject({ parentId: 'a', branch: 'feat/fix-login', status: 'working', agentModel: 'opus', permissionMode: 'acceptEdits' })
    expect(child('Dark mode')).toMatchObject({ parentId: 'a', branch: 'feat/dark-mode', status: 'queued' })
    expect(sent.at(-1)).toMatchObject({ featureId: child('Fix login').worktreePath, text: 'fix it' })
    expect(answer).toContain('"Fix login": started, on branch feat/fix-login')
    expect(answer).toContain('"Dark mode": queued')
    expect(store.listEvents('a').at(-1)!.event).toEqual({ kind: 'notice', notice: { code: 'agents_created', titles: ['Fix login', 'Dark mode'] } })
    // A created agent does not create others.
    expect(agents.get(child('Fix login').worktreePath)!.createAgents).toBeUndefined()
  })

  it('creates nothing once the turn is stopped or the setting is off', async () => {
    const { store, manager, add } = repo(2)
    add('a')
    manager.send('a', 'two things')
    const create = agents.get('a')!.createAgents!
    await expect(create(tasks, AbortSignal.abort())).rejects.toThrow('not created')
    manager.splitWork = false
    await expect(create(tasks)).rejects.toThrow('turned off')
    expect(store.listFeatures()).toHaveLength(1)
  })

  it('is not offered without worktrees, where agents would edit the same files', () => {
    const { store, manager, add } = repo(2)
    store.updateProject({ ...store.getProject('p')!, worktrees: false })
    add('a')
    manager.send('a', 'two things')
    expect(agents.get('a')!.createAgents).toBeUndefined()
  })
})
