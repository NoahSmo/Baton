import { useEffect, useRef, useState } from 'react'
import type { Feature, MessageHit, Project } from '../../shared/types'
import { useLang, useT } from './i18n'

/** Below this, nearly every message matches. */
const MIN_QUERY = 2

interface Props {
  features: Feature[]
  projects: Project[]
  initialQuery: string
  onOpen(feature: Feature, hit: MessageHit): void
  onClose(): void
}

/** Finds a message in every conversation, whichever the project. */
export function MessageSearchDialog({ features, projects, initialQuery, onOpen, onClose }: Props) {
  const t = useT()
  const lang = useLang()
  const [query, setQuery] = useState(initialQuery)
  /** Null until the text typed has been looked for. */
  const [hits, setHits] = useState<MessageHit[] | null>(null)
  const [at, setAt] = useState(0)
  const list = useRef<HTMLDivElement>(null)
  const asked = query.trim()

  useEffect(() => {
    if (asked.length < MIN_QUERY) return setHits(null)
    let stale = false
    const timer = setTimeout(() => {
      window.api.searchMessages(asked).then(
        (found) => {
          if (stale) return
          setHits(found)
          setAt(0)
        },
        () => !stale && setHits([])
      )
    }, 120)
    return () => {
      stale = true
      clearTimeout(timer)
    }
  }, [asked])

  useEffect(() => {
    list.current?.querySelector('.palette-item.active')?.scrollIntoView({ block: 'nearest' })
  }, [at, hits])

  const shown = (hits ?? []).flatMap((hit) => {
    const feature = features.find((f) => f.id === hit.featureId)
    return feature ? [{ hit, feature }] : []
  })

  function choose(index: number) {
    const entry = shown[index]
    if (!entry) return
    onClose()
    onOpen(entry.feature, entry.hit)
  }

  function onKeyDown(e: React.KeyboardEvent) {
    if (e.key === 'Escape') return onClose()
    if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
      e.preventDefault()
      return choose(at)
    }
    const step = e.key === 'ArrowDown' ? 1 : e.key === 'ArrowUp' ? -1 : 0
    if (!step || !shown.length) return
    e.preventDefault()
    setAt((at + step + shown.length) % shown.length)
  }

  return (
    <div className="overlay palette-overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="palette message-search" role="dialog" aria-label={t.search.everywhere}>
        <input
          autoFocus
          value={query}
          placeholder={t.search.everywhere}
          aria-label={t.search.everywhere}
          role="combobox"
          aria-expanded="true"
          aria-controls="message-hits"
          aria-activedescendant={shown[at] ? `hit-${shown[at].hit.seq}` : undefined}
          onChange={(e) => setQuery(e.target.value)}
          onKeyDown={onKeyDown}
        />
        {hits && (
          <div className="palette-list" id="message-hits" role="listbox" aria-label={t.search.everywhere} ref={list}>
            {shown.map(({ hit, feature }, i) => (
              <div
                key={hit.seq}
                id={`hit-${hit.seq}`}
                role="option"
                aria-selected={i === at}
                className={`palette-item message-hit${i === at ? ' active' : ''}`}
                onMouseMove={() => setAt(i)}
                onClick={() => choose(i)}
              >
                <span className="message-hit-head">
                  <span className="palette-label">{feature.title}</span>
                  <span className="palette-hint">
                    {[projects.length > 1 && projects.find((p) => p.id === feature.projectId)?.name, feature.archived && t.search.archived, new Date(hit.at).toLocaleDateString(lang, { day: 'numeric', month: 'short', year: 'numeric' })]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                <span className="message-hit-text">
                  <span className="message-hit-from">{hit.from === 'user' ? t.search.you : t.search.agent}</span> {hit.before}
                  <mark>{hit.match}</mark>
                  {hit.after}
                </span>
              </div>
            ))}
            {!shown.length && <p className="palette-none">{t.palette.none}</p>}
          </div>
        )}
      </div>
    </div>
  )
}
