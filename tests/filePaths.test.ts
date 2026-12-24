import { describe, expect, it } from 'vitest'
import { fileIndex, findFile } from '../src/shared/filePaths'

const index = fileIndex(['src/main/index.ts', 'src/preload/index.ts', 'src/main/git.ts', 'README.md', 'src/a b.ts'])
const find = (text: string) => findFile(text, index, '/work/tree')

describe('findFile', () => {
  it('finds a path, relative or absolute, with its line', () => {
    expect(find('src/main/git.ts')).toEqual({ path: 'src/main/git.ts' })
    expect(find('./src/main/git.ts:12')).toEqual({ path: 'src/main/git.ts', line: 12 })
    expect(find('src/main/git.ts:12:4')).toEqual({ path: 'src/main/git.ts', line: 12 })
    expect(find('src/main/git.ts:12-20')).toEqual({ path: 'src/main/git.ts', line: 12 })
    expect(find('/work/tree/src/main/git.ts#L7')).toEqual({ path: 'src/main/git.ts', line: 7 })
    expect(find('src/a b.ts')).toEqual({ path: 'src/a b.ts' })
  })

  it('finds a file by its name or last folders, unless several fit', () => {
    expect(find('git.ts:3')).toEqual({ path: 'src/main/git.ts', line: 3 })
    expect(find('preload/index.ts')).toEqual({ path: 'src/preload/index.ts' })
    expect(find('index.ts')).toBeNull()
  })

  it('leaves alone what is no file of the worktree', () => {
    for (const text of ['', 'npm test', 'it.ts', '/etc/README.md', '../README.md', 'src/main', 'a\nREADME.md']) expect(find(text)).toBeNull()
  })
})
