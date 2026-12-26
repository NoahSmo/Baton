import { existsSync } from 'node:fs'
import { join } from 'node:path'

/**
 * The folder named after the app, or the one from its former name when that is what exists. Data
 * stays where it is: worktrees, agent sessions and account logins are all tied to their paths.
 */
export function namedFolder(parent: string, name: string, legacyName: string): string {
  const legacy = join(parent, legacyName)
  return existsSync(legacy) ? legacy : join(parent, name)
}
