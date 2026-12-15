import { useEffect, useRef, useState } from 'react'
import { contextRows, type ContextRow, type ContextSnapshot } from '../../shared/context'
import { kTokens } from '../../shared/i18n'
import { contextShare } from '../../shared/tokenSaver'
import type { Feature } from '../../shared/types'
import { useLang, useT } from './i18n'
import { Icon } from './ui/Icon'

/** Color of a row, by its stable id; rows the app does not know yet stay neutral. */
const COLORS: Record<string, string> = {
  messages: 'var(--blue)',
  mcp_tools: 'var(--orange)',
  system_tools: 'var(--green)',
  system_prompt: 'var(--amber)',
  custom_agents: 'var(--purple)',
  skills: 'var(--cyan)',
  mcp_instructions: 'var(--muted)',
  memory_files: 'var(--faint)'
}
const colorOf = (row: ContextRow) => (row.kind === 'used' ? (COLORS[row.id ?? ''] ?? 'var(--muted)') : undefined)

/** "3 hours ago", in the interface language. */
function ago(at: number, lang: string, now = Date.now()): string {
  const rtf = new Intl.RelativeTimeFormat(lang, { numeric: 'auto' })
  const minutes = Math.round((at - now) / 60_000)
  if (Math.abs(minutes) < 60) return rtf.format(minutes, 'minute')
  const hours = Math.round(minutes / 60)
  if (Math.abs(hours) < 48) return rtf.format(hours, 'hour')
  return rtf.format(Math.round(hours / 24), 'day')
}

const percent = (share: number) => `${share < 10 ? share.toFixed(1) : Math.round(share)} %`

/** The window as one bar: a segment per category in use, then the compaction reserve, hatched. */
function UsageBar({ rows, reserve }: { rows: ContextRow[]; reserve: number }) {
  return (
    <span className="ctx-bar" aria-hidden="true">
      {rows.map((row) => (
        <span key={row.id ?? row.name} style={{ width: `${row.share}%`, background: colorOf(row) }} />
      ))}
      {reserve > 0 && <span className="ctx-bar-reserve" style={{ width: `${reserve}%` }} />}
    </span>
  )
}

/** Header gauge of the agent's context window; opens a card with what fills it, like /context. */
export function ContextMeter({ feature, onContinue }: { feature: Feature; onContinue(): void }) {
  const t = useT()
  const lang = useLang()
  const [snapshot, setSnapshot] = useState<ContextSnapshot | null>(null)
  const usage = snapshot?.usage ?? null
  const [open, setOpen] = useState(false)
  const [compactAt, setCompactAt] = useState(0)
  const root = useRef<HTMLDivElement>(null)
  // Against the summary threshold rather than the whole window: 50k of 1M reads "5 %", when each request already sends 50k.
  const share = contextShare(feature.contextTokens, compactAt, usage?.maxTokens ?? null)
  const heavy = feature.contextTokens > 100_000 || (compactAt > 0 && share !== null && share >= 60)

  useEffect(() => {
    void window.api.getTokenSaver().then((saver) => setCompactAt(saver.compactAt))
  }, [open])

  // Asked again after every turn (the size moves) and on opening; while the process is down, the one kept from its last turn comes back.
  useEffect(() => {
    let stale = false
    window.api
      .contextUsage(feature.id)
      .then((next) => !stale && setSnapshot(next))
      .catch(() => {})
    return () => {
      stale = true
    }
  }, [feature.id, feature.contextTokens, open])

  useEffect(() => setSnapshot(null), [feature.id])

  useEffect(() => {
    if (!open) return
    const onDown = (e: MouseEvent) => !root.current?.contains(e.target as Node) && setOpen(false)
    // Taken before the dialog around it sees the key, so Escape closes the menu alone.
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return
      e.preventDefault()
      setOpen(false)
    }
    window.addEventListener('mousedown', onDown)
    window.addEventListener('keydown', onKey, true)
    return () => {
      window.removeEventListener('mousedown', onDown)
      window.removeEventListener('keydown', onKey, true)
    }
  }, [open])

  const rows = usage ? contextRows(usage) : null
  const reserve = rows?.rest.filter((r) => r.kind === 'buffer').reduce((sum, r) => sum + (r.share ?? 0), 0) ?? 0
  const name = (row: ContextRow) => (row.id && t.contextCard.rows[row.id]) || row.name

  return (
    <div className="stat ctx" ref={root}>
      <button
        className="ctx-trigger"
        aria-expanded={open}
        aria-haspopup="dialog"
        title={compactAt > 0 ? `${t.feature.contextShareOf(feature.contextTokens, compactAt)}\n${t.feature.contextSize}` : t.feature.contextSize}
        onClick={() => setOpen((v) => !v)}
      >
        <span className="stat-label">{t.feature.context}</span>
        <span className={`stat-value num${heavy ? ' heavy' : ''}`}>
          {kTokens(feature.contextTokens)}
          {share !== null && feature.contextTokens > 0 && ` · ${share} %`}
        </span>
        {rows && <UsageBar rows={rows.used} reserve={reserve} />}
      </button>
      {heavy && feature.sessionId && (
        <button className="link" title={t.handoff.heavy} onClick={onContinue}>
          {t.handoff.button}
        </button>
      )}

      {open && (
        <div className="ctx-card" role="dialog" aria-label={t.contextCard.title}>
          <h3 className="ctx-title">{t.contextCard.title}</h3>
          {!usage || !rows ? (
            <>
              <p className="ctx-total">
                <span className="num">{kTokens(feature.contextTokens)}</span>
              </p>
              <p className="ctx-empty">{t.contextCard.offline}</p>
            </>
          ) : (
            <>
              <p className="ctx-total">
                <span>{t.contextCard.used(usage.percentage)}</span>
                <span className="num ctx-muted">
                  {kTokens(usage.totalTokens)} / {kTokens(usage.maxTokens)}
                </span>
              </p>
              {snapshot && !snapshot.live && <p className="ctx-asof">{t.contextCard.asOf(ago(snapshot.at, lang))}</p>}
              <UsageBar rows={rows.used} reserve={reserve} />
              <ul className="ctx-rows">
                {rows.used.map((row) => (
                  <Row key={row.id ?? row.name} row={row} name={name(row)} color={colorOf(row)} />
                ))}
              </ul>
              {rows.rest.length > 0 && (
                <ul className="ctx-rows">
                  {rows.rest.map((row) => (
                    <Row key={row.id ?? row.name} row={row} name={name(row)} />
                  ))}
                </ul>
              )}
              {rows.deferred.length > 0 && (
                <ul className="ctx-rows ctx-deferred" title={t.contextCard.deferredHint}>
                  {rows.deferred.map((row) => (
                    <Row key={row.id ?? row.name} row={row} name={name(row)} />
                  ))}
                </ul>
              )}
              <Details label={t.contextCard.mcpTools} items={usage.mcpServers} />
              <Details label={t.contextCard.memoryFiles} items={usage.memoryFiles.map((f) => ({ name: f.path.split('/').slice(-2).join('/'), tokens: f.tokens, title: f.path }))} />
              <Details label={t.contextCard.skills} items={usage.skills} />
              <p className="ctx-model">{usage.model}</p>
            </>
          )}
        </div>
      )}
    </div>
  )
}

function Row({ row, name, color }: { row: ContextRow; name: string; color?: string }) {
  return (
    <li className={`ctx-row ${row.kind}`}>
      <span className="ctx-swatch" style={color ? { background: color } : undefined} aria-hidden="true" />
      <span className="ctx-name">{name}</span>
      <span className="num ctx-muted">{kTokens(row.tokens)}</span>
      <span className="num ctx-share">{row.share === null ? '—' : percent(row.share)}</span>
    </li>
  )
}

/** A folded list under the rows: tools by server, memory files, skills. */
function Details({ label, items }: { label: string; items: { name: string; tokens: number; title?: string }[] }) {
  if (!items.length) return null
  return (
    <details className="ctx-details">
      <summary>
        <Icon name="chevron-right" size={10} />
        <span className="ctx-name">{label}</span>
        <span className="num ctx-muted">{items.length}</span>
      </summary>
      <ul>
        {items.map((item) => (
          <li key={item.title ?? item.name} title={item.title}>
            <span className="ctx-name">{item.name}</span>
            <span className="num ctx-muted">{kTokens(item.tokens)}</span>
          </li>
        ))}
      </ul>
    </details>
  )
}
