import type { Feature, Project, TurnCost } from './types'

export interface DayCost {
  /** Local date, "2026-10-18". */
  day: string
  costUsd: number
}

export interface CostRow {
  id: string
  name: string
  costUsd: number
}

export interface UsageSummary {
  /** The last `days` days, oldest first, empty days included. */
  byDay: DayCost[]
  byProject: CostRow[]
  byFeature: CostRow[]
  totalUsd: number
}

const pad = (n: number) => String(n).padStart(2, '0')

/** Local calendar day of a moment. */
export function dayKey(at: number): string {
  const d = new Date(at)
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`
}

/** Costs of the turns within the last `days` days, by day, project and feature. */
export function summarizeUsage(
  turns: TurnCost[],
  features: Pick<Feature, 'id' | 'title' | 'projectId'>[],
  projects: Pick<Project, 'id' | 'name'>[],
  now: number,
  days: number
): UsageSummary {
  const keys: string[] = []
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date(now)
    d.setDate(d.getDate() - i)
    keys.push(dayKey(d.getTime()))
  }
  const perDay = new Map(keys.map((k) => [k, 0]))
  const perFeature = new Map<string, number>()
  const perProject = new Map<string, number>()
  const featureById = new Map(features.map((f) => [f.id, { title: f.title, projectId: f.projectId }]))
  for (const { featureId, deleted } of turns) if (deleted) featureById.set(featureId, deleted)
  let total = 0

  for (const turn of turns) {
    const key = dayKey(turn.at)
    if (!perDay.has(key)) continue
    perDay.set(key, perDay.get(key)! + turn.costUsd)
    total += turn.costUsd
    perFeature.set(turn.featureId, (perFeature.get(turn.featureId) ?? 0) + turn.costUsd)
    const projectId = featureById.get(turn.featureId)?.projectId
    if (projectId) perProject.set(projectId, (perProject.get(projectId) ?? 0) + turn.costUsd)
  }

  const rows = (costs: Map<string, number>, name: (id: string) => string | undefined): CostRow[] =>
    [...costs]
      .flatMap(([id, costUsd]) => {
        const label = name(id)
        return label === undefined ? [] : [{ id, name: label, costUsd }]
      })
      .sort((a, b) => b.costUsd - a.costUsd)

  return {
    byDay: keys.map((day) => ({ day, costUsd: perDay.get(day)! })),
    byProject: rows(perProject, (id) => projects.find((p) => p.id === id)?.name),
    byFeature: rows(perFeature, (id) => featureById.get(id)?.title),
    totalUsd: total
  }
}

/** The most expensive turns of the last `days` days, and how much of what turns sent came from sub-agents. */
export function costliestTurns(turns: TurnCost[], now: number, days: number, count = 8): { turns: TurnCost[]; subagentShare: number | null } {
  const since = new Date(now)
  since.setDate(since.getDate() - (days - 1))
  since.setHours(0, 0, 0, 0)
  const recent = turns.filter((turn) => turn.at >= since.getTime())
  const counted = recent.filter((turn) => turn.tokens)
  const tokens = counted.reduce((sum, turn) => sum + (turn.tokens ?? 0), 0)
  const subagents = counted.reduce((sum, turn) => sum + (turn.subagentTokens ?? 0), 0)
  return {
    turns: [...recent].sort((a, b) => b.costUsd - a.costUsd).slice(0, count),
    subagentShare: tokens ? Math.round((subagents / tokens) * 100) : null
  }
}
