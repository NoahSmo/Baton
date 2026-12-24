export interface FileIndex {
  paths: Set<string>
  /** Paths by file name, to find a file written without its folders. */
  byName: Map<string, string[]>
}

export interface FileTarget {
  path: string
  line?: number
}

const nameOf = (path: string) => path.slice(path.lastIndexOf('/') + 1)

export function fileIndex(paths: string[]): FileIndex {
  const byName = new Map<string, string[]>()
  for (const path of paths) {
    const same = byName.get(nameOf(path))
    if (same) same.push(path)
    else byName.set(nameOf(path), [path])
  }
  return { paths: new Set(paths), byName }
}

/**
 * The file of the worktree at `root` a text names, with the line when it gives one: `src/a.ts`, `a.ts:12`,
 * `./src/a.ts#L12`, or an absolute path. Null when no file, or more than one, fits.
 */
export function findFile(text: string, index: FileIndex, root: string): FileTarget | null {
  if (!text || text.length > 300 || text.includes('\n')) return null
  const [, raw, a, b] = /^(.*?)(?::(\d+)(?:[:-]\d+)*|#L(\d+)(?:-L?\d+)?)?$/.exec(text.trim())!
  const line = Number(a ?? b) || undefined
  let path = raw.replaceAll('\\', '/')
  const base = root.replaceAll('\\', '/')
  if (path.startsWith(`${base}/`)) path = path.slice(base.length + 1)
  path = path.replace(/^(?:\.\/)+/, '')
  const found = (target: string) => (line ? { path: target, line } : { path: target })
  if (index.paths.has(path)) return found(path)
  // Without its folders, or with only the last ones.
  if (path.startsWith('/')) return null
  const candidates = (index.byName.get(nameOf(path)) ?? []).filter((p) => p === path || p.endsWith(`/${path}`))
  return candidates.length === 1 ? found(candidates[0]) : null
}
