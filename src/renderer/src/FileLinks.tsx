import { createContext, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import type { Components } from 'react-markdown'
import { fileIndex, findFile, type FileTarget } from '../../shared/filePaths'
import type { Feature } from '../../shared/types'

interface FileLinks {
  find(text: string): FileTarget | null
  open(target: FileTarget): void
}

const Context = createContext<FileLinks | null>(null)

interface ProviderProps {
  feature: Feature
  /** Changes when files may have been added or removed. */
  revision: unknown
  onOpen(target: FileTarget): void
  children: ReactNode
}

/** Lets the conversation tell which of the texts it shows name a file of the worktree. */
export function FileLinksProvider({ feature, revision, onOpen, children }: ProviderProps) {
  const [paths, setPaths] = useState<string[]>([])
  useEffect(() => {
    let stale = false
    window.api.worktreeFiles(feature.id).then(
      (list) => !stale && setPaths(list),
      // Not a repository, or gone: nothing to link to.
      () => !stale && setPaths([])
    )
    return () => {
      stale = true
    }
  }, [feature.id, revision])
  const index = useMemo(() => fileIndex(paths), [paths])
  const links = useMemo(() => ({ find: (text: string) => findFile(text, index, feature.worktreePath), open: onOpen }), [index, feature.worktreePath, onOpen])
  return <Context.Provider value={links}>{children}</Context.Provider>
}

/** Text that opens the file it names in the editor; shown as is when it names none. */
export function FileText({ text, className = '', children = text }: { text: string; className?: string; children?: ReactNode }) {
  const links = useContext(Context)
  const target = links?.find(text)
  if (!target) return <span className={className}>{children}</span>
  const open = (e: React.SyntheticEvent) => {
    // It may sit in the summary of a tool call, which would unfold.
    e.preventDefault()
    e.stopPropagation()
    links!.open(target)
  }
  return (
    <span
      className={`${className} file-link`}
      role="link"
      tabIndex={0}
      title={target.path}
      onClick={(e) => {
        if (!window.getSelection()?.toString()) open(e)
      }}
      onKeyDown={(e) => e.key === 'Enter' && open(e)}
    >
      {children}
    </span>
  )
}

const decoded = (href: string) => {
  try {
    return decodeURI(href)
  } catch {
    return href
  }
}

/** Markdown of the agents: file names open in the editor, web links in the browser. */
export const MARKDOWN: Components = {
  code({ node: _node, className, children, ...props }) {
    const code = (
      <code className={className} {...props}>
        {children}
      </code>
    )
    // A block of code ends with a line break, which no file name holds.
    return typeof children === 'string' && !className ? <FileText text={children}>{code}</FileText> : code
  },
  a({ node: _node, href = '', children, ...props }) {
    if (/^(https?|mailto):/.test(href)) {
      return (
        <a href={href} target="_blank" rel="noreferrer" {...props}>
          {children}
        </a>
      )
    }
    return <FileText text={decoded(href) || String(children)}>{children}</FileText>
  }
}
