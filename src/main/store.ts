import { DatabaseSync } from 'node:sqlite'
import type { ContextUsage } from '../shared/context'
import { messageMatcher } from '../shared/messageSearch'
import { AGENT_EFFORTS, AGENT_MODELS, DEFAULT_AGENT_MODEL, DEFAULT_QA, PROJECT_COLORS, type AgentEffort, type AgentModel, type Feature, type LaunchCommand, type LinearLabel, type LinearProjectLink, type MessageHit, type Project, type QaConfig, type QaRun, type PromptTemplate, type StoredEvent, type TurnCost, type UiEvent } from '../shared/types'

type Row = Record<string, unknown>

/** Labels a project maps to; databases from before several were allowed hold a single one in two plain columns. */
function linearLabelsOf(r: Row): LinearLabel[] {
  if (typeof r.linear_labels === 'string') {
    try {
      return JSON.parse(r.linear_labels) as LinearLabel[]
    } catch {
      return []
    }
  }
  return r.linear_label_id ? [{ id: r.linear_label_id as string, name: r.linear_label_name as string }] : []
}

function linearProjectsOf(r: Row): LinearProjectLink[] {
  try {
    return typeof r.linear_projects === 'string' ? (JSON.parse(r.linear_projects) as LinearProjectLink[]) : []
  } catch {
    return []
  }
}

function accountIdsOf(r: Row): string[] {
  try {
    return typeof r.account_ids === 'string' ? (JSON.parse(r.account_ids) as string[]) : []
  } catch {
    return []
  }
}

function toProject(r: Row): Project {
  return {
    id: r.id as string,
    name: r.name as string,
    path: r.path as string,
    color: (r.color as string | null) ?? PROJECT_COLORS[0],
    image: (r.image as string | null) ?? null,
    linearProjects: linearProjectsOf(r),
    linearLabels: linearLabelsOf(r),
    commands: r.commands ? (JSON.parse(r.commands as string) as LaunchCommand[]) : [],
    templates: r.templates ? (JSON.parse(r.templates as string) as PromptTemplate[]) : [],
    worktrees: r.worktrees !== 0,
    pullBranch: (r.pull_branch as string | null) ?? null,
    accountIds: accountIdsOf(r),
    connectors: r.connectors !== 0,
    qa: r.qa ? (JSON.parse(r.qa as string) as QaConfig) : DEFAULT_QA
  }
}

function toQaRun(r: Row): QaRun {
  return {
    id: r.id as string,
    featureId: r.feature_id as string,
    projectId: r.project_id as string,
    featureTitle: r.feature_title as string,
    command: r.command as string,
    status: r.status as QaRun['status'],
    exitCode: (r.exit_code as number | null) ?? null,
    output: r.output as string,
    recap: r.recap as string,
    startedAt: r.started_at as number,
    endedAt: (r.ended_at as number | null) ?? null
  }
}

function toFeature(r: Row): Feature {
  return {
    id: r.id as string,
    projectId: r.project_id as string,
    title: r.title as string,
    linear: r.linear_issue_id
      ? {
          issueId: r.linear_issue_id as string,
          identifier: r.linear_identifier as string,
          url: r.linear_url as string
        }
      : null,
    branch: r.branch as string,
    worktreePath: r.worktree_path as string,
    status: r.status as Feature['status'],
    permissionMode: r.permission_mode as Feature['permissionMode'],
    agentModel: AGENT_MODELS.includes(r.agent_model as AgentModel) ? (r.agent_model as AgentModel) : DEFAULT_AGENT_MODEL,
    agentEffort: AGENT_EFFORTS.includes(r.agent_effort as AgentEffort) ? (r.agent_effort as AgentEffort) : null,
    accountId: (r.account_id as string | null) ?? null,
    sessionId: (r.session_id as string | null) ?? null,
    model: (r.model as string | null) ?? null,
    costUsd: r.cost_usd as number,
    contextTokens: (r.context_tokens as number | null) ?? 0,
    limitResetsAt: (r.limit_resets_at as number | null) ?? null,
    pinned: Boolean(r.pinned),
    archived: Boolean(r.archived),
    queuePosition: null,
    prUrl: (r.pr_url as string | null) ?? null,
    turnBase: (r.turn_base as string | null) ?? null,
    parentId: (r.parent_id as string | null) ?? null,
    createdAt: r.created_at as number,
    updatedAt: r.updated_at as number
  }
}

/** Free space below which shrinking the file is not worth the wait. */
const MIN_RECLAIMED_BYTES = 1024 * 1024

/** Results of a search across conversations, in all and from one agent. */
const MAX_HITS = 60
const MAX_HITS_PER_AGENT = 5

export class Store {
  private db: DatabaseSync

  constructor(file: string) {
    this.db = new DatabaseSync(file)
    const countedBefore = this.db.prepare(`SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'kept_costs'`).get()
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      CREATE TABLE IF NOT EXISTS projects (
        id TEXT PRIMARY KEY,
        name TEXT NOT NULL,
        path TEXT NOT NULL UNIQUE
      );
      CREATE TABLE IF NOT EXISTS features (
        id TEXT PRIMARY KEY,
        project_id TEXT NOT NULL REFERENCES projects(id),
        title TEXT NOT NULL,
        branch TEXT NOT NULL,
        worktree_path TEXT NOT NULL,
        status TEXT NOT NULL,
        permission_mode TEXT NOT NULL,
        session_id TEXT,
        model TEXT,
        cost_usd REAL NOT NULL DEFAULT 0,
        limit_resets_at INTEGER,
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS events (
        seq INTEGER PRIMARY KEY AUTOINCREMENT,
        feature_id TEXT NOT NULL,
        at INTEGER NOT NULL,
        payload TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS events_feature ON events(feature_id, seq);
      CREATE TABLE IF NOT EXISTS qa_runs (
        id TEXT PRIMARY KEY,
        feature_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        feature_title TEXT NOT NULL,
        command TEXT NOT NULL,
        status TEXT NOT NULL,
        exit_code INTEGER,
        output TEXT NOT NULL DEFAULT '',
        recap TEXT NOT NULL DEFAULT '',
        started_at INTEGER NOT NULL,
        ended_at INTEGER
      );
      -- Spending no turn of the journal accounts for: compactions, and the turns of deleted agents.
      CREATE TABLE IF NOT EXISTS kept_costs (
        feature_id TEXT NOT NULL,
        project_id TEXT NOT NULL,
        title TEXT,
        at INTEGER NOT NULL,
        cost_usd REAL NOT NULL,
        requests INTEGER,
        tokens INTEGER,
        subagent_tokens INTEGER,
        compaction INTEGER NOT NULL DEFAULT 0
      );
    `)
    this.addColumns('features', [
      'account_id TEXT',
      'linear_issue_id TEXT',
      'linear_identifier TEXT',
      'linear_url TEXT',
      'agent_model TEXT',
      'agent_effort TEXT',
      'context_tokens INTEGER',
      'pinned INTEGER',
      'archived INTEGER',
      'pr_url TEXT',
      'turn_base TEXT',
      'context_usage TEXT',
      'parent_id TEXT'
    ])
    this.addColumns('projects', ['color TEXT', 'linear_label_id TEXT', 'linear_label_name TEXT', 'linear_labels TEXT', 'linear_projects TEXT', 'commands TEXT', 'templates TEXT', 'worktrees INTEGER', 'qa TEXT', 'image TEXT', 'account_ids TEXT', 'pull_branch TEXT', 'connectors INTEGER'])
    if (!countedBefore) this.recoverCompactionCosts()
    this.tidy()
  }

  /** Drops the usage reports earlier versions kept at every request, and gives the disk back the space deleted agents left. */
  private tidy(): void {
    const pragma = (name: string) => Number((this.db.prepare(`PRAGMA ${name}`).get() as Row)[name])
    try {
      if (pragma('user_version') < 1) {
        this.db.exec(`
          DELETE FROM events WHERE json_extract(payload, '$.kind') = 'rate_limit' AND json_extract(payload, '$.status') = 'allowed';
          PRAGMA user_version = 1;
        `)
      }
      const free = pragma('freelist_count')
      if (free * pragma('page_size') > MIN_RECLAIMED_BYTES && free > pragma('page_count') / 4) this.db.exec('VACUUM')
    } catch {
      // Busy, or no room for the copy a VACUUM makes: next start will do.
    }
  }

  /**
   * Compactions used to be added to an agent's total only. What its turns do not explain is
   * theirs: it is shared evenly among them, since each one's own cost was not kept.
   */
  private recoverCompactionCosts(): void {
    this.db.exec(`
      INSERT INTO kept_costs (feature_id, project_id, at, cost_usd, compaction)
      SELECT f.id, f.project_id, e.at, f.missing / COUNT(*) OVER (PARTITION BY f.id), 1
      FROM (
        SELECT id, project_id, cost_usd - COALESCE((
          SELECT SUM(json_extract(r.payload, '$.turnCostUsd')) FROM events r
          WHERE r.feature_id = features.id AND json_extract(r.payload, '$.kind') = 'result'
        ), 0) AS missing FROM features
      ) f
      JOIN events e ON e.feature_id = f.id AND json_extract(e.payload, '$.notice.code') = 'context_compacted'
      WHERE f.missing > 0.001
    `)
  }

  /** Columns added after the first release; databases created before them are upgraded in place. */
  private addColumns(table: string, definitions: string[]): void {
    const existing = new Set((this.db.prepare(`PRAGMA table_info(${table})`).all() as Row[]).map((r) => r.name))
    for (const definition of definitions) {
      if (!existing.has(definition.split(' ')[0])) this.db.exec(`ALTER TABLE ${table} ADD COLUMN ${definition}`)
    }
  }

  listProjects(): Project[] {
    return (this.db.prepare('SELECT * FROM projects ORDER BY rowid').all() as Row[]).map(toProject)
  }

  getProject(id: string): Project | undefined {
    const row = this.db.prepare('SELECT * FROM projects WHERE id = ?').get(id) as Row | undefined
    return row && toProject(row)
  }

  getProjectByPath(path: string): Project | undefined {
    const row = this.db.prepare('SELECT * FROM projects WHERE path = ?').get(path) as Row | undefined
    return row && toProject(row)
  }

  insertProject(p: Project): void {
    this.db
      .prepare('INSERT INTO projects (id, name, path, color, image, linear_labels, linear_projects, worktrees, pull_branch, connectors) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)')
      .run(p.id, p.name, p.path, p.color, p.image ?? null, JSON.stringify(p.linearLabels), JSON.stringify(p.linearProjects), p.worktrees ? 1 : 0, p.pullBranch ?? null, p.connectors === false ? 0 : 1)
  }

  updateProject(p: Project): void {
    this.db
      .prepare('UPDATE projects SET name = ?, color = ?, image = ?, linear_labels = ?, linear_projects = ?, commands = ?, templates = ?, worktrees = ?, pull_branch = ?, qa = ?, account_ids = ?, connectors = ? WHERE id = ?')
      .run(p.name, p.color, p.image ?? null, JSON.stringify(p.linearLabels), JSON.stringify(p.linearProjects), JSON.stringify(p.commands), JSON.stringify(p.templates), p.worktrees ? 1 : 0, p.pullBranch ?? null, JSON.stringify(p.qa), JSON.stringify(p.accountIds), p.connectors === false ? 0 : 1, p.id)
  }

  deleteProject(id: string): void {
    this.db.prepare('DELETE FROM qa_runs WHERE project_id = ?').run(id)
    this.db.prepare('DELETE FROM projects WHERE id = ?').run(id)
  }

  listFeatures(): Feature[] {
    return (this.db.prepare('SELECT * FROM features ORDER BY created_at DESC').all() as Row[]).map(toFeature)
  }

  getFeature(id: string): Feature | undefined {
    const row = this.db.prepare('SELECT * FROM features WHERE id = ?').get(id) as Row | undefined
    return row && toFeature(row)
  }

  insertFeature(f: Feature): void {
    this.db
      .prepare(
        `INSERT INTO features (id, project_id, title, branch, worktree_path, status, permission_mode,
           session_id, model, cost_usd, limit_resets_at, created_at, updated_at,
           linear_issue_id, linear_identifier, linear_url, agent_model, context_tokens, agent_effort, parent_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        f.id,
        f.projectId,
        f.title,
        f.branch,
        f.worktreePath,
        f.status,
        f.permissionMode,
        f.sessionId,
        f.model,
        f.costUsd,
        f.limitResetsAt,
        f.createdAt,
        f.updatedAt,
        f.linear?.issueId ?? null,
        f.linear?.identifier ?? null,
        f.linear?.url ?? null,
        f.agentModel,
        f.contextTokens,
        f.agentEffort,
        f.parentId ?? null
      )
  }

  updateFeature(f: Feature): void {
    this.db
      .prepare(
        `UPDATE features SET title = ?, branch = ?, status = ?, permission_mode = ?, session_id = ?, model = ?, cost_usd = ?,
           limit_resets_at = ?, updated_at = ?, linear_issue_id = ?, linear_identifier = ?, linear_url = ?,
           agent_model = ?, context_tokens = ?, pinned = ?, archived = ?, pr_url = ?, turn_base = ?, agent_effort = ?, account_id = ?
         WHERE id = ?`
      )
      .run(
        f.title,
        f.branch,
        f.status,
        f.permissionMode,
        f.sessionId,
        f.model,
        f.costUsd,
        f.limitResetsAt,
        f.updatedAt,
        f.linear?.issueId ?? null,
        f.linear?.identifier ?? null,
        f.linear?.url ?? null,
        f.agentModel,
        f.contextTokens,
        f.pinned ? 1 : 0,
        f.archived ? 1 : 0,
        f.prUrl,
        f.turnBase,
        f.agentEffort,
        f.accountId,
        f.id
      )
  }

  /** Last context breakdown of an agent, kept so it can be shown while its process is down. */
  getContextUsage(featureId: string): { usage: ContextUsage; at: number } | null {
    const row = this.db.prepare('SELECT context_usage FROM features WHERE id = ?').get(featureId) as Row | undefined
    try {
      return typeof row?.context_usage === 'string' ? (JSON.parse(row.context_usage) as { usage: ContextUsage; at: number }) : null
    } catch {
      return null
    }
  }

  setContextUsage(featureId: string, snapshot: { usage: ContextUsage; at: number }): void {
    this.db.prepare('UPDATE features SET context_usage = ? WHERE id = ?').run(JSON.stringify(snapshot), featureId)
  }

  /** Deletes an agent and its history. What it cost stays, under its title. */
  deleteFeature(id: string): void {
    this.db.exec('BEGIN')
    try {
      this.db.prepare('UPDATE kept_costs SET title = (SELECT title FROM features WHERE id = ?) WHERE feature_id = ?').run(id, id)
      this.db
        .prepare(
          `INSERT INTO kept_costs (feature_id, project_id, title, at, cost_usd, requests, tokens, subagent_tokens)
           SELECT f.id, f.project_id, f.title, e.at, json_extract(e.payload, '$.turnCostUsd'), json_extract(e.payload, '$.stats.requests'),
             json_extract(e.payload, '$.stats.tokens'), json_extract(e.payload, '$.stats.subagentTokens')
           FROM events e JOIN features f ON f.id = e.feature_id
           WHERE f.id = ? AND json_extract(e.payload, '$.kind') = 'result' AND json_extract(e.payload, '$.turnCostUsd') > 0`
        )
        .run(id)
      this.db.prepare('DELETE FROM events WHERE feature_id = ?').run(id)
      this.db.prepare('DELETE FROM features WHERE id = ?').run(id)
      this.db.exec('COMMIT')
    } catch (err) {
      this.db.exec('ROLLBACK')
      throw err
    }
  }

  /** Records what summarising an agent's context cost: it belongs to no turn. */
  addCompactionCost(feature: Pick<Feature, 'id' | 'projectId'>, costUsd: number): void {
    this.db
      .prepare('INSERT INTO kept_costs (feature_id, project_id, at, cost_usd, compaction) VALUES (?, ?, ?, ?, 1)')
      .run(feature.id, feature.projectId, Date.now(), costUsd)
  }

  appendEvent(featureId: string, event: UiEvent): StoredEvent {
    const at = Date.now()
    const res = this.db
      .prepare('INSERT INTO events (feature_id, at, payload) VALUES (?, ?, ?)')
      .run(featureId, at, JSON.stringify(event))
    return { seq: Number(res.lastInsertRowid), featureId, at, event }
  }

  /** When the agent or the user last did anything, in epoch milliseconds. App notices do not count: no request went out. */
  lastEventAt(featureId: string): number | null {
    const row = this.db
      .prepare(`SELECT MAX(at) AS at FROM events WHERE feature_id = ? AND json_extract(payload, '$.kind') != 'notice'`)
      .get(featureId) as Row | undefined
    return (row?.at as number | null) ?? null
  }

  /** Cost of every finished turn and compaction, those of deleted agents included. */
  listTurnCosts(): TurnCost[] {
    const rows = this.db
      .prepare(
        `SELECT feature_id, at, json_extract(payload, '$.turnCostUsd') AS cost,
           json_extract(payload, '$.stats.requests') AS requests, json_extract(payload, '$.stats.tokens') AS tokens,
           json_extract(payload, '$.stats.subagentTokens') AS subagent_tokens,
           CASE WHEN json_extract(payload, '$.stats') IS NOT NULL THEN
             (SELECT substr(json_extract(u.payload, '$.text'), 1, 160) FROM events u
              WHERE u.feature_id = e.feature_id AND u.seq < e.seq AND json_extract(u.payload, '$.kind') = 'user'
              ORDER BY u.seq DESC LIMIT 1)
           END AS prompt
         FROM events e
         WHERE json_extract(payload, '$.kind') = 'result' AND json_extract(payload, '$.turnCostUsd') > 0`
      )
      .all() as Row[]
    const kept = this.db
      .prepare('SELECT feature_id, project_id, title, at, cost_usd AS cost, requests, tokens, subagent_tokens, compaction FROM kept_costs')
      .all() as Row[]
    return [...rows, ...kept].map((r) => ({
      featureId: r.feature_id as string,
      at: r.at as number,
      costUsd: r.cost as number,
      ...(typeof r.title === 'string' ? { deleted: { title: r.title, projectId: r.project_id as string } } : {}),
      ...(r.compaction ? { compaction: true } : {}),
      ...(typeof r.requests === 'number' ? { requests: r.requests, tokens: r.tokens as number, subagentTokens: (r.subagent_tokens as number | null) ?? 0 } : {}),
      ...(typeof r.prompt === 'string' ? { prompt: r.prompt } : {})
    }))
  }

  listEvents(featureId: string): StoredEvent[] {
    const rows = this.db
      .prepare('SELECT seq, at, payload FROM events WHERE feature_id = ? ORDER BY seq')
      .all(featureId) as Row[]
    return rows.map((r) => ({
      seq: r.seq as number,
      featureId,
      at: r.at as number,
      event: JSON.parse(r.payload as string) as UiEvent
    }))
  }

  /** Messages of every conversation holding a text, newest first; only a few from each, so one agent does not hide the others. */
  searchMessages(query: string): MessageHit[] {
    const match = messageMatcher(query)
    const perAgent = new Map<string, number>()
    const hits: MessageHit[] = []
    const rows = this.db
      .prepare(
        `SELECT seq, feature_id, at, json_extract(payload, '$.kind') AS kind, json_extract(payload, '$.text') AS text FROM events
         WHERE json_extract(payload, '$.kind') IN ('user', 'assistant_text') AND feature_id IN (SELECT id FROM features)
         ORDER BY seq DESC`
      )
      .iterate() as Iterable<Row>
    for (const r of rows) {
      const featureId = r.feature_id as string
      const count = perAgent.get(featureId) ?? 0
      const snippet = count < MAX_HITS_PER_AGENT && typeof r.text === 'string' ? match(r.text) : null
      if (!snippet) continue
      perAgent.set(featureId, count + 1)
      hits.push({ featureId, seq: r.seq as number, at: r.at as number, from: r.kind === 'user' ? 'user' : 'assistant', ...snippet })
      if (hits.length >= MAX_HITS) break
    }
    return hits
  }

  listQaRuns(): QaRun[] {
    return (this.db.prepare('SELECT * FROM qa_runs ORDER BY started_at DESC').all() as Row[]).map(toQaRun)
  }

  getQaRun(id: string): QaRun | undefined {
    const row = this.db.prepare('SELECT * FROM qa_runs WHERE id = ?').get(id) as Row | undefined
    return row && toQaRun(row)
  }

  saveQaRun(r: QaRun): void {
    this.db
      .prepare(
        `INSERT OR REPLACE INTO qa_runs (id, feature_id, project_id, feature_title, command, status, exit_code, output, recap, started_at, ended_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(r.id, r.featureId, r.projectId, r.featureTitle, r.command, r.status, r.exitCode, r.output, r.recap, r.startedAt, r.endedAt)
  }

  /** Keeps the newest runs of a project; a monitor left on for weeks would pile them up. */
  pruneQaRuns(projectId: string, keep: number): void {
    this.db
      .prepare(
        `DELETE FROM qa_runs WHERE project_id = ? AND id NOT IN
           (SELECT id FROM qa_runs WHERE project_id = ? ORDER BY started_at DESC LIMIT ?)`
      )
      .run(projectId, projectId, keep)
  }
}
