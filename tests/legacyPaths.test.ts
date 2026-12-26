import { mkdirSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { namedFolder } from '../src/main/legacyPaths'

describe('namedFolder', () => {
  it('uses the current name, unless the former one is there', () => {
    const parent = mkdtempSync(join(tmpdir(), 'guru-paths-'))
    expect(namedFolder(parent, '.guru', '.baton')).toBe(join(parent, '.guru'))
    mkdirSync(join(parent, '.baton'))
    mkdirSync(join(parent, '.guru'))
    expect(namedFolder(parent, '.guru', '.baton')).toBe(join(parent, '.baton'))
  })
})
