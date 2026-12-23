import { useEffect, useMemo, useState } from 'react'
import type { Feature, Project, TurnCost } from '../../shared/types'
import { costliestTurns, summarizeUsage, type CostRow } from '../../shared/usage'
import type { UsageAdvice } from '../../shared/tokenSaver'
import { formatUsd } from '../../shared/format'
import { useT } from './i18n'
import { DialogClose } from './DialogClose'

interface Props {
  projects: Project[]
  features: Feature[]
  onClose(): void
}

const PERIODS = [7, 14, 30] as const

/** What the agents cost, per day, per project and per agent. */
export function UsageDialog({ projects, features, onClose }: Props) {
  const t = useT()
  const [turns, setTurns] = useState<TurnCost[] | null>(null)
  const [days, setDays] = useState<(typeof PERIODS)[number]>(14)
  const [advice, setAdvice] = useState<UsageAdvice[]>([])

  useEffect(() => {
    void window.api.turnCosts().then(setTurns)
    void window.api.usageAdvice().then(setAdvice)
  }, [])

  const summary = useMemo(() => summarizeUsage(turns ?? [], features, projects, Date.now(), days), [turns, features, projects, days])
  const peak = Math.max(0.0001, ...summary.byDay.map((d) => d.costUsd))
  const costliest = useMemo(() => costliestTurns(turns ?? [], Date.now(), days), [turns, days])
  const agentTitle = (turn: TurnCost) => turn.deleted?.title ?? features.find((f) => f.id === turn.featureId)?.title ?? ''
  const turnTitle = (turn: TurnCost) => (turn.compaction ? t.usage.compaction : turn.prompt ? `« ${turn.prompt.split('\n')[0]} »` : agentTitle(turn))
  const adviceLine = (a: UsageAdvice) => {
    const text =
      a.code === 'output_style' ? t.usage.adviceText.output_style(a.plugin) : a.code === 'high_effort' ? t.usage.adviceText.high_effort(a.level) : t.usage.adviceText[a.code]()
    return a.code === 'unlimited_parallel' ? text : `${a.account ?? t.usage.defaultAccount} · ${text}`
  }

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <div className="dialog usage-dialog" role="dialog" aria-labelledby="usage-title">
        <DialogClose onClose={onClose} />
        <div className="commit-head">
          <h2 id="usage-title">{t.usage.title}</h2>
          <span className="lang-switch" role="group" aria-label={t.usage.title}>
            {PERIODS.map((n) => (
              <button key={n} className={n === days ? 'selected' : ''} aria-pressed={n === days} title={t.usage.lastDays(n)} onClick={() => setDays(n)}>
                {t.usage.period(n)}
              </button>
            ))}
          </span>
        </div>
        <p className="usage-total">
          <span className="hint">
            {t.usage.lastDays(days)} · {t.usage.total}
          </span>{' '}
          <span className="num strong">{formatUsd(summary.totalUsd)}</span>
        </p>

        {turns && summary.totalUsd === 0 ? (
          <p className="hint">{t.usage.none}</p>
        ) : (
          <>
            <h3 className="usage-title">{t.usage.byDay}</h3>
            <div className="usage-days" role="img" aria-label={t.usage.byDay}>
              {summary.byDay.map((d) => (
                <div key={d.day} className="usage-day" title={`${d.day} · ${formatUsd(d.costUsd)}`}>
                  <span style={{ height: `${(d.costUsd / peak) * 100}%` }} />
                </div>
              ))}
            </div>
            <Rows title={t.usage.byProject} rows={summary.byProject} total={summary.totalUsd} />
            <Rows title={t.usage.byAgent} rows={summary.byFeature.slice(0, 10)} total={summary.totalUsd} />
            {costliest.turns.length > 0 && (
              <>
                <h3 className="usage-title">{t.usage.costliest}</h3>
                <div className="usage-rows">
                  {costliest.turns.map((turn, i) => (
                    <div key={i} className="usage-row usage-turn">
                      <span className="usage-name" title={turn.prompt ?? turnTitle(turn)}>
                        {turnTitle(turn)}
                        {(turn.compaction || turn.prompt) && <span className="hint"> · {agentTitle(turn)}</span>}
                      </span>
                      <span className="num hint">{turn.requests ? t.usage.turnFigures(turn.requests, turn.tokens ?? 0) : ''}</span>
                      <span className="num">{formatUsd(turn.costUsd)}</span>
                    </div>
                  ))}
                </div>
                {costliest.subagentShare !== null && <p className="hint">{t.usage.subagentShare(costliest.subagentShare)}</p>}
              </>
            )}
          </>
        )}
        {advice.length > 0 && (
          <>
            <h3 className="usage-title">{t.usage.advice}</h3>
            <ul className="usage-advice">
              {advice.map((a, i) => (
                <li key={i}>{adviceLine(a)}</li>
              ))}
            </ul>
          </>
        )}
        <p className="hint">{t.usage.note}</p>
        <div className="dialog-actions">
          <span className="spacer" />
          <button onClick={onClose}>{t.update.close}</button>
        </div>
      </div>
    </div>
  )
}

function Rows({ title, rows, total }: { title: string; rows: CostRow[]; total: number }) {
  if (!rows.length) return null
  return (
    <>
      <h3 className="usage-title">{title}</h3>
      <div className="usage-rows">
        {rows.map((r) => (
          <div key={r.id} className="usage-row">
            <span className="usage-name" title={r.name}>
              {r.name}
            </span>
            <span className="usage-bar">
              <span style={{ width: `${total ? (r.costUsd / total) * 100 : 0}%` }} />
            </span>
            <span className="num">{formatUsd(r.costUsd)}</span>
          </div>
        ))}
      </div>
    </>
  )
}
