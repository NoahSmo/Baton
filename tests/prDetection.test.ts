import { execFileSync } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, readFileSync, realpathSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { AgentOptions } from '../src/main/agent'
import type { Feature, PullRequestStatus } from '../src/shared/types'

let agent: AgentOptions
vi.mock('../src/main/agent', () => ({
  AgentSession: class {
    constructor(opts: AgentOptions) {
      agent = opts
    }
    send = vi.fn()
    close = vi.fn()
    hasPendingRequests = false
  }
}))

const status = vi.hoisted(() => vi.fn())
const failedChecks = vi.hoisted(() => vi.fn())
vi.mock('../src/main/pullRequest', async (original) => ({ ...(await original<object>()), pullRequestStatus: status, failedChecks }))

import { Manager } from '../src/main/manager'
import { baseBranch } from '../src/main/pullRequest'
import { remoteBranches } from '../src/main/git'
import { Store } from '../src/main/store'
import { DICTS } from '../src/shared/i18n'

const pr = (state: PullRequestStatus['state'], checks = {}) =>
  ({ number: 7, url: 'https://github.com/a/b/pull/7', state, draft: false, mergeable: true, review: null, checks: { passed: 0, failed: 0, pending: 0, ...checks } }) as PullRequestStatus

describe('pull requests of a branch', () => {
  let base: string
  let clone: string
  let store: Store
  let manager: Manager
  let told: string[]
  const run = (cwd: string, ...args: string[]) =>
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', ...args], { cwd, stdio: 'pipe' }).toString()

  beforeEach(() => {
    status.mockReset()
    failedChecks.mockReset()
    told = []
    base = realpathSync(mkdtempSync(join(tmpdir(), 'baton-pr-')))
    clone = join(base, 'clone')
    run(base, 'init', '--bare', '-b', 'main', join(base, 'origin.git'))
    run(base, 'clone', join(base, 'origin.git'), clone)
    run(clone, 'switch', '-c', 'main')
    run(clone, 'commit', '--allow-empty', '-m', 'first')
    run(clone, 'push', 'origin', 'main', 'main:dev')
    run(clone, 'switch', '-c', 'feat/x')

    store = new Store(':memory:')
    store.insertProject({ id: 'p', name: 'P', path: clone, color: '#fff', linearProjects: [], linearLabels: [], commands: [], templates: [], worktrees: true, pullBranch: 'dev', accountIds: [], qa: { enabled: false, command: '' } } as never)
    store.insertFeature({ id: 'f', projectId: 'p', title: 'f', linear: null, branch: 'feat/x', worktreePath: clone, status: 'idle', permissionMode: 'default', agentModel: 'sonnet', agentEffort: null, accountId: null, sessionId: null, model: null, costUsd: 0, contextTokens: 0, limitResetsAt: null, pinned: false, archived: false, createdAt: 0, updatedAt: 0 } as unknown as Feature)
    const sink = new Proxy({}, { get: (_, name) => (_f: unknown, event: string) => name === 'pullRequest' && told.push(event) })
    manager = new Manager(store, join(base, 'wt'), join(base, 'att'), join(base, 'trash'), {} as never, () => DICTS.en, () => 0, sink as never)
  })
  afterEach(() => rmSync(base, { recursive: true, force: true }))

  const turn = () => {
    manager.send('f', 'go')
    agent.emit({ type: 'event', event: { kind: 'result', isError: false, interrupted: false, text: '', turnCostUsd: 0 } })
  }

  it('picks up at the end of a turn the one the agent opened', async () => {
    run(clone, 'push', 'origin', 'feat/x')
    status.mockResolvedValue(pr('open'))
    turn()
    await vi.waitFor(() => expect(store.getFeature('f')!.prUrl).toBe(pr('open').url))
  })

  it('does not ask the host about a branch that was never pushed', async () => {
    turn()
    await new Promise((resolve) => setTimeout(resolve, 300))
    expect(status).not.toHaveBeenCalled()
  })

  it('leaves alone a closed one, and those of the base branches', async () => {
    status.mockResolvedValue(pr('closed'))
    await manager.pullRequestStatus('f')
    expect(store.getFeature('f')!.prUrl ?? null).toBeNull()
    status.mockResolvedValue(pr('open'))
    for (const branch of ['main', 'dev']) {
      run(clone, 'switch', branch)
      await manager.pullRequestStatus('f')
      expect(store.getFeature('f')!.prUrl ?? null).toBeNull()
    }
  })

  it('targets the branch of the project when origin has it', async () => {
    run(clone, 'remote', 'set-head', 'origin', 'main')
    expect(await baseBranch(clone, 'dev')).toBe('dev')
    expect(await baseBranch(clone, 'gone')).toBe('main')
    expect(await baseBranch(clone)).toBe('main')
    expect((await remoteBranches(clone)).sort()).toEqual(['dev', 'main'])
    run(clone, 'switch', 'dev')
    expect(await baseBranch(clone, 'dev')).toBe('main')
  })
  it('follows an open one, and tells when its checks fail or it can be merged', async () => {
    store.updateFeature({ ...store.getFeature('f')!, prUrl: pr('open').url })
    const look = async (answer: PullRequestStatus | null) => {
      status.mockResolvedValue(answer)
      await manager.refreshPullRequests()
    }
    await look(pr('open', { pending: 1 }))
    await look(pr('open', { pending: 1, failed: 1 }))
    expect(told).toEqual(['ciFailed'])
    await look(pr('open', { pending: 1 }))
    await look(null)
    expect(manager.getState().features[0].pr?.checks.pending).toBe(1)
    await look(pr('open', { passed: 2 }))
    expect(told).toEqual(['ciFailed', 'prReady'])
    // Nothing is running any more: not asked again at once.
    const asked = status.mock.calls.length
    await look(pr('open', { passed: 2 }))
    expect(status).toHaveBeenCalledTimes(asked)
  })

  it('hands the logs of the failing checks to the agent', async () => {
    failedChecks.mockResolvedValue([{ name: 'test', url: 'https://ci/1', log: 'expected 1 to be 2' }])
    await manager.fixChecks('f')
    const sent = store.listEvents('f').map((e) => e.event).find((e) => e.kind === 'user') as { text: string; files: unknown[] }
    expect(sent.text).toContain('test')
    expect(sent.files).toHaveLength(1)
    const logs = readdirSync(join(base, 'att'), { recursive: true, encoding: 'utf8' }).map((f) => join(base, 'att', f)).filter((f) => f.endsWith('.log'))
    expect(logs).toHaveLength(1)
    expect(existsSync(logs[0]) && readFileSync(logs[0], 'utf8')).toContain('expected 1 to be 2')
  })

  it('says so when no check fails', async () => {
    failedChecks.mockResolvedValue([])
    await expect(manager.fixChecks('f')).rejects.toThrow(DICTS.en.errors.noFailedCheck)
  })
})
