import { mkdtempSync } from 'node:fs'
import { DatabaseSync } from 'node:sqlite'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { Store } from '../src/main/store'

const project = { id: 'p', name: 'P', path: '/p', color: '#fff', linearProjects: [], linearLabels: [], commands: [], templates: [], worktrees: true, accountIds: [], qa: { enabled: false, command: '' } }

describe('project Linear links', () => {
  it('keeps the Linear projects a repository serves, and which one is the main repository', () => {
    const store = new Store(':memory:')
    const links = [{ id: 'p1', name: 'Web', primary: true }, { id: 'p2', name: 'API' }]
    store.insertProject({ ...project, linearProjects: links })
    expect(store.getProject('p')?.linearProjects).toEqual(links)
    store.updateProject({ ...project, linearProjects: [] })
    expect(store.getProject('p')?.linearProjects).toEqual([])
  })
})

describe('project accounts', () => {
  it('keeps the accounts a project is pinned to', () => {
    const store = new Store(':memory:')
    store.insertProject(project)
    expect(store.getProject('p')?.accountIds).toEqual([])
    store.updateProject({ ...project, accountIds: ['default', 'work'] })
    expect(store.getProject('p')?.accountIds).toEqual(['default', 'work'])
  })
})

describe('legacy project Linear labels', () => {
  it('keeps several labels per project', () => {
    const store = new Store(':memory:')
    store.insertProject({ ...project, linearLabels: [{ id: 'l1', name: 'Web' }, { id: 'l2', name: 'API' }] })
    expect(store.getProject('p')?.linearLabels.map((l) => l.id)).toEqual(['l1', 'l2'])
    store.updateProject({ ...project, linearLabels: [] })
    expect(store.getProject('p')?.linearLabels).toEqual([])
  })

  it('upgrades the single label of an older database', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'baton-store-')), 'old.db')
    const old = new DatabaseSync(file)
    old.exec(`CREATE TABLE projects (id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE, linear_label_id TEXT, linear_label_name TEXT)`)
    old.prepare('INSERT INTO projects (id, name, path, linear_label_id, linear_label_name) VALUES (?, ?, ?, ?, ?)').run('p', 'P', '/p', 'l1', 'Web')
    old.close()
    expect(new Store(file).getProject('p')?.linearLabels).toEqual([{ id: 'l1', name: 'Web' }])
  })
})

describe('kept context breakdown', () => {
  it('keeps the last breakdown of an agent, and nothing for one never measured', () => {
    const store = new Store(':memory:')
    store.insertProject(project)
    store.insertFeature({
      id: 'f', projectId: 'p', title: 'T', linear: null, branch: 'b', worktreePath: '/w', status: 'idle', permissionMode: 'default',
      agentModel: 'sonnet', agentEffort: null, sessionId: null, model: null, costUsd: 0, contextTokens: 0, limitResetsAt: null,
      pinned: false, archived: false, queuePosition: null, prUrl: null, turnBase: null, createdAt: 0, updatedAt: 0
    })
    expect(store.getContextUsage('f')).toBeNull()
    const usage = { model: 'm', totalTokens: 10, maxTokens: 100, percentage: 10, categories: [], mcpServers: [], memoryFiles: [], skills: [] }
    store.setContextUsage('f', { usage, at: 42 })
    expect(store.getContextUsage('f')).toEqual({ usage, at: 42 })
  })
})

describe('costs of past compactions', () => {
  it('recovers once what the turns of an older database do not explain', () => {
    const file = join(mkdtempSync(join(tmpdir(), 'baton-store-')), 'old.db')
    const store = new Store(file)
    store.insertProject(project)
    for (const [id, costUsd] of [['f', 3], ['g', 1]] as const) {
      store.insertFeature({
        id, projectId: 'p', title: id, linear: null, branch: id, worktreePath: '/w', status: 'idle', permissionMode: 'default',
        agentModel: 'sonnet', agentEffort: null, sessionId: null, model: null, costUsd, contextTokens: 0, limitResetsAt: null,
        pinned: false, archived: false, queuePosition: null, prUrl: null, turnBase: null, createdAt: 0, updatedAt: 0
      })
      store.appendEvent(id, { kind: 'result', isError: false, interrupted: false, text: '', turnCostUsd: 1 })
      store.appendEvent(id, { kind: 'notice', notice: { code: 'context_compacted', preTokens: 2 } })
    }
    store.appendEvent('f', { kind: 'notice', notice: { code: 'context_compacted', preTokens: 2 } })
    const raw = new DatabaseSync(file)
    raw.exec('DROP TABLE kept_costs')
    raw.close()
    const recovered = () => new Store(file).listTurnCosts().filter((c) => c.compaction).map((c) => [c.featureId, c.costUsd])
    expect(recovered()).toEqual([['f', 1], ['f', 1]])
    expect(recovered()).toHaveLength(2)
  })
})

const agent = (id: string) =>
  ({ id, projectId: 'p', title: id, linear: null, branch: id, worktreePath: '/w', status: 'idle', permissionMode: 'default', agentModel: 'sonnet', agentEffort: null, accountId: null, sessionId: null, model: null, costUsd: 0, contextTokens: 0, limitResetsAt: null, pinned: false, archived: false, createdAt: 0, updatedAt: 0 }) as never

describe('search across conversations', () => {
  const store = new Store(':memory:')
  store.insertProject(project)
  for (const id of ['a', 'b']) store.insertFeature(agent(id))
  for (let i = 0; i < 8; i++) store.appendEvent('a', { kind: 'user', text: `Réglage ${i}` })
  store.appendEvent('b', { kind: 'assistant_text', text: 'Les réglages sont prêts' })
  store.appendEvent('b', { kind: 'notice', notice: { code: 'queued', maxRunning: 1 } })

  it('finds messages whatever the accents, newest first, a few per agent', () => {
    const hits = store.searchMessages('REGLAGE')
    expect(hits.map((h) => h.featureId)).toEqual(['b', 'a', 'a', 'a', 'a', 'a'])
    expect(hits[0]).toMatchObject({ from: 'assistant', before: 'Les ', match: 'réglage', after: 's sont prêts' })
    expect(hits[1].after).toBe(' 7')
  })

  it('finds nothing for an empty text, nor in what is no message', () => {
    expect(store.searchMessages(' ')).toEqual([])
    expect(store.searchMessages('queued')).toEqual([])
  })
})

describe('tidying the database', () => {
  it('drops the usage reports once, and shrinks a file left mostly empty', () => {
    const path = join(mkdtempSync(join(tmpdir(), 'baton-tidy-')), 'state.db')
    const first = new Store(path)
    first.insertProject(project)
    for (const id of ['keep', 'gone']) first.insertFeature(agent(id))
    first.appendEvent('keep', { kind: 'rate_limit', status: 'allowed' })
    first.appendEvent('keep', { kind: 'rate_limit', status: 'rejected' })
    first.appendEvent('keep', { kind: 'user', text: 'hello' })
    for (let i = 0; i < 40; i++) first.appendEvent('gone', { kind: 'user', text: 'x'.repeat(100_000) })
    first.deleteFeature('gone')

    const raw = new DatabaseSync(path)
    raw.exec('PRAGMA user_version = 0')
    const pages = () => (raw.prepare('PRAGMA page_count').get() as { page_count: number }).page_count
    const before = pages()
    const second = new Store(path)
    expect(second.listEvents('keep').map((e) => e.event)).toEqual([
      { kind: 'rate_limit', status: 'rejected' },
      { kind: 'user', text: 'hello' }
    ])
    expect(pages()).toBeLessThan(before / 4)
    expect(raw.prepare('PRAGMA user_version').get()).toEqual({ user_version: 1 })
  })
})
