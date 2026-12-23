import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, it } from 'vitest'
import { Manager } from '../src/main/manager'
import { Store } from '../src/main/store'
import { DICTS } from '../src/shared/i18n'

it('brings a deleted agent back with its work, model, mode and issue', async () => {
  const base = realpathSync(mkdtempSync(join(tmpdir(), 'baton-restore-')))
  try {
    execFileSync('git', ['init', '-q', '-b', 'main', join(base, 'repo')])
    execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.com', 'commit', '-q', '--allow-empty', '-m', 'first'], { cwd: join(base, 'repo') })
    const sink = new Proxy({}, { get: () => () => {} })
    const manager = new Manager(new Store(':memory:'), join(base, 'wt'), join(base, 'att'), join(base, 'trash'), {} as never, () => DICTS.en, () => 0, sink as never)
    const project = await manager.createProject({ path: join(base, 'repo'), name: 'Repo', color: '#fff', linearProjects: [], worktrees: true })
    const linear = { issueId: 'i', identifier: 'ENG-1', url: 'https://linear.app/x' }
    const made = await manager.createFeature({ projectId: project.id, title: 'Dark mode', prompt: '', permissionMode: 'plan', agentModel: 'opus', agentEffort: null, linear })
    writeFileSync(join(made.worktreePath, 'a.txt'), 'draft\n')
    await manager.removeFeature(made.id)

    const back = await manager.trashRestore(made.id)
    expect(back).toMatchObject({ title: 'Dark mode', branch: made.branch, permissionMode: 'plan', agentModel: 'opus', agentEffort: null, linear })
    expect(readFileSync(join(back.worktreePath, 'a.txt'), 'utf8')).toBe('draft\n')
  } finally {
    rmSync(base, { recursive: true, force: true })
  }
})
