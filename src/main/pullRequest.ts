import { execFile } from 'node:child_process'
import { promisify } from 'node:util'
import type { Cli, MergeMethod, PullRequestDraft, PullRequestStatus, PullRequestSupport } from '../shared/types'
import { askClaude } from './ask'
import { clip } from './commitMessage'
import { remoteBranches } from './git'
import { git, gitRaw } from './worktree'

const exec = promisify(execFile)

const SCHEMA = {
  type: 'object',
  properties: { title: { type: 'string' }, body: { type: 'string' } },
  required: ['title', 'body'],
  additionalProperties: false
}

const prompt = (base: string, commits: string, stat: string, diff: string) => `Write the pull request for the branch checked out here, to be merged into ${base}.

Rules:
- A title of 70 characters or fewer, imperative, no trailing period.
- A body in Markdown: a short summary, then a bullet list of the notable changes. No long paragraphs.
- Write in the language of the commit subjects.
- Do not modify anything. Read files if the diff is not enough.

Commits of the branch:
${commits || '(none)'}

Files changed:
${stat || '(none)'}

Diff:
${diff || '(no diff)'}`

/** Keeps what of an agent's answer can open a pull request. */
export function parseDraft(output: unknown, base: string): PullRequestDraft {
  const { title, body } = (output ?? {}) as { title?: unknown; body?: unknown }
  const clean = (text: unknown) =>
    typeof text === 'string' ? text.replace(/^```\w*\n/, '').replace(/\n```\s*$/, '').trim() : ''
  return { title: clean(title).split('\n')[0], body: clean(body), base }
}

/** The error text of a failed command, which is where `gh` and git explain themselves. */
function explain(err: unknown): Error {
  const stderr = (err as { stderr?: string }).stderr?.trim()
  return stderr ? new Error(stderr) : err instanceof Error ? err : new Error(String(err))
}

/** The CLI that talks to the host of origin: `glab` for GitLab, `gh` otherwise. */
// ponytail: GitLab is spotted by "gitlab" in the host name; a self-hosted GitLab named otherwise is taken for GitHub.
export async function provider(root: string): Promise<Cli> {
  const url = await git(root, 'remote', 'get-url', 'origin').catch(() => '')
  // https://host/path, ssh://git@host/path and git@host:path alike; only the host counts, not the path.
  const host = url.match(/^[a-z+]+:\/\/(?:[^@/]*@)?([^/:]+)/i)?.[1] ?? url.match(/^[^@/]+@([^:]+):/)?.[1] ?? ''
  return /gitlab/i.test(host) ? 'glab' : 'gh'
}

export async function pullRequestSupport(root: string): Promise<PullRequestSupport> {
  const cli = await provider(root)
  try {
    await exec(cli, ['--version'])
  } catch {
    return { ok: false, cli, reason: 'missing' }
  }
  try {
    await exec(cli, ['auth', 'status'])
  } catch {
    return { ok: false, cli, reason: 'signed-out' }
  }
  return { ok: true, cli }
}

/** Branch a pull request targets: `preferred` when origin has it, the remote's default branch, a usual trunk otherwise. */
export async function baseBranch(root: string, preferred?: string | null): Promise<string> {
  if (preferred && (await remoteBranches(root)).includes(preferred)) return preferred
  const head = await git(root, 'symbolic-ref', '--short', 'refs/remotes/origin/HEAD').catch(() => '')
  if (head.startsWith('origin/')) return head.slice(7)
  for (const name of ['main', 'master', 'dev', 'develop']) {
    if (await git(root, 'show-ref', '--verify', '--quiet', `refs/remotes/origin/${name}`).then(() => true, () => false)) return name
  }
  return 'main'
}

/** Has Claude read the branch and word its pull request into `preferred`, see {@link baseBranch}. */
export async function draftPullRequest(root: string, abort: AbortController, preferred?: string | null): Promise<PullRequestDraft> {
  const base = await baseBranch(root, preferred)
  const range = `origin/${base}..HEAD`
  const [commits, stat, diff] = await Promise.all([
    git(root, 'log', '--format=- %s', range).catch(() => ''),
    git(root, 'diff', '--stat', `origin/${base}...HEAD`).catch(() => ''),
    gitRaw(root, 'diff', `origin/${base}...HEAD`).catch(() => '')
  ])
  const answer = await askClaude(root, prompt(base, commits, stat, clip(diff)), SCHEMA, abort)
  return parseDraft(answer, base)
}

/** The last URL a command printed. */
const lastUrl = (text: string) => text.match(/https?:\/\/\S+/g)?.pop()

/** Opens the pull request of the checked out branch, which must be pushed already. Resolves with its URL. */
export async function createPullRequest(root: string, branch: string, draft: PullRequestDraft): Promise<string> {
  if (!draft.title.trim()) throw new Error('A pull request needs a title')
  const cli = await provider(root)
  const title = draft.title.trim()
  const args =
    cli === 'gh'
      ? ['pr', 'create', '--base', draft.base, '--head', branch, '--title', title, '--body', draft.body]
      : ['mr', 'create', '--target-branch', draft.base, '--source-branch', branch, '--title', title, '--description', draft.body, '--yes']
  try {
    const { stdout } = await exec(cli, args, { cwd: root, timeout: 60_000 })
    const url = lastUrl(stdout)
    if (!url) throw new Error(stdout.trim() || `${cli} did not say where the pull request is`)
    return url
  } catch (err) {
    // A second pull request for a branch is refused; gh says where the first one is, glab does not.
    const existing = ((err as { stderr?: string }).stderr ?? '').match(/https?:\/\/\S+\/(?:pull|merge_requests)\/\d+/)?.[0]
    if (existing) return existing
    if (cli === 'glab' && /already exists/i.test((err as { stderr?: string }).stderr ?? '')) {
      const found = (await pullRequestStatus(root, branch))?.url
      if (found) return found
    }
    throw explain(err)
  }
}

/** How one check of a pull request went. A check run has a status and a conclusion; a commit status has only a state. */
function outcomeOf(c: Record<string, unknown>): 'passed' | 'failed' | 'pending' {
  const outcome = String(c.conclusion || c.state || c.status || '').toUpperCase()
  if (['SUCCESS', 'NEUTRAL', 'SKIPPED'].includes(outcome)) return 'passed'
  if (['FAILURE', 'ERROR', 'TIMED_OUT', 'CANCELLED', 'ACTION_REQUIRED', 'STARTUP_FAILURE'].includes(outcome)) return 'failed'
  return 'pending'
}

/** What `gh pr view --json …` said, reduced to what the panel shows; null when it is not a pull request. */
export function parseStatus(raw: unknown): PullRequestStatus | null {
  const pr = (raw ?? {}) as Record<string, unknown>
  if (typeof pr.number !== 'number' || typeof pr.url !== 'string') return null
  const checks = { passed: 0, failed: 0, pending: 0 }
  for (const c of Array.isArray(pr.statusCheckRollup) ? (pr.statusCheckRollup as Record<string, unknown>[]) : []) {
    checks[outcomeOf(c)]++
  }
  const state = String(pr.state).toUpperCase()
  const review = { APPROVED: 'approved', CHANGES_REQUESTED: 'changes', REVIEW_REQUIRED: 'required' }[String(pr.reviewDecision)] as PullRequestStatus['review'] | undefined
  return {
    number: pr.number,
    url: pr.url,
    state: state === 'MERGED' ? 'merged' : state === 'CLOSED' ? 'closed' : 'open',
    draft: pr.isDraft === true,
    mergeable: pr.mergeable === 'MERGEABLE' ? true : pr.mergeable === 'CONFLICTING' ? false : null,
    review: review ?? null,
    checks
  }
}

/** Characters of a failing job's log kept: the end, where the error is. */
const MAX_LOG_CHARS = 20_000

/** Jobs whose log is fetched: past a few, they mostly fail for the same reason. */
const MAX_LOGS = 4

/** A job's log without colours, nor the job, step and time GitHub puts before each line. */
export function cleanLog(raw: string): string {
  const text = raw
    .replace(/\x1b\[[0-9;]*[A-Za-z]/g, '')
    .replace(/\r/g, '')
    .replace(/^\uFEFF/gm, '')
    .replace(/^(?:[^\t\n]*\t[^\t\n]*\t)?\uFEFF?\d{4}-\d\d-\d\dT[\d:.]+Z ?/gm, '')
    .trim()
  return text.length > MAX_LOG_CHARS ? `… (start cut)\n${text.slice(-MAX_LOG_CHARS)}` : text
}

export interface FailedCheck {
  name: string
  url: string
  /** Empty when the check keeps its log elsewhere. */
  log: string
}

/** Checks of `gh pr view --json statusCheckRollup` that failed, with the GitHub Actions job behind each. */
export function failedRuns(raw: unknown): { name: string; url: string; job: string | null }[] {
  const all = (raw as { statusCheckRollup?: unknown } | null)?.statusCheckRollup
  return (Array.isArray(all) ? (all as Record<string, unknown>[]) : []).filter((c) => outcomeOf(c) === 'failed').map((c) => {
    const url = String(c.detailsUrl ?? c.targetUrl ?? '')
    return { name: String(c.name ?? c.context ?? 'check'), url, job: url.match(/\/actions\/runs\/\d+\/job\/(\d+)/)?.[1] ?? null }
  })
}

const LOG_OPTIONS = { timeout: 60_000, maxBuffer: 64 * 1024 * 1024 }

/** What the failing checks of a branch's pull request printed. */
export async function failedChecks(root: string, branch: string): Promise<FailedCheck[]> {
  const output = (cli: Cli, ...args: string[]) => exec(cli, args, { cwd: root, ...LOG_OPTIONS }).then((r) => r.stdout)
  if ((await provider(root)) === 'glab') {
    const mr = await glabView(root, branch)
    const pipeline = mr?.head_pipeline as { id?: number; project_id?: number } | null | undefined
    if (!pipeline?.id) return []
    const project = `projects/${pipeline.project_id ?? mr!.project_id}`
    try {
      const jobs = JSON.parse(await output('glab', 'api', `${project}/pipelines/${pipeline.id}/jobs?scope[]=failed`)) as { id: number; name: string; web_url: string }[]
      return await Promise.all(
        jobs.map(async (job, i) => ({
          name: job.name,
          url: job.web_url,
          log: i < MAX_LOGS ? await output('glab', 'api', `${project}/jobs/${job.id}/trace`).then(cleanLog, () => '') : ''
        }))
      )
    } catch (err) {
      throw explain(err)
    }
  }
  try {
    const failed = failedRuns(JSON.parse(await output('gh', 'pr', 'view', branch, '--json', 'statusCheckRollup')))
    return await Promise.all(
      failed.map(async ({ name, url, job }, i) => {
        // gh keeps to the failing steps, but only once the whole run is over; the API has a job's log before that.
        const log =
          job && i < MAX_LOGS
            ? await output('gh', 'run', 'view', '--job', job, '--log-failed')
                .then((text) => text.trim() || Promise.reject(new Error('empty')))
                .catch(() => output('gh', 'api', `repos/{owner}/{repo}/actions/jobs/${job}/logs`))
                .then(cleanLog, () => '')
            : ''
        return { name, url, log }
      })
    )
  } catch (err) {
    throw explain(err)
  }
}

/** What `glab mr view --output json` said, reduced like {@link parseStatus}. */
export function parseGitlabStatus(raw: unknown): PullRequestStatus | null {
  const mr = (raw ?? {}) as Record<string, unknown>
  if (typeof mr.iid !== 'number' || typeof mr.web_url !== 'string') return null
  const checks = { passed: 0, failed: 0, pending: 0 }
  const pipeline = (mr.head_pipeline as { status?: string } | null | undefined)?.status
  if (pipeline) {
    if (['success', 'skipped'].includes(pipeline)) checks.passed++
    else if (['failed', 'canceled', 'canceling'].includes(pipeline)) checks.failed++
    else checks.pending++
  }
  const detail = String(mr.detailed_merge_status ?? '')
  return {
    number: mr.iid,
    url: mr.web_url,
    state: mr.state === 'merged' ? 'merged' : mr.state === 'closed' ? 'closed' : 'open',
    draft: mr.draft === true,
    mergeable: mr.has_conflicts === true || detail === 'conflict' ? false : detail === 'mergeable' ? true : null,
    review: detail === 'not_approved' ? 'required' : null,
    checks
  }
}

/** The raw MR of a branch; null when there is none. glab reads a bare number as an MR id, so an answer about another branch is refused. */
async function glabView(root: string, branch: string): Promise<Record<string, unknown> | null> {
  try {
    const { stdout } = await exec('glab', ['mr', 'view', branch, '--output', 'json'], { cwd: root, timeout: 30_000 })
    const raw = JSON.parse(stdout)
    return raw?.source_branch === branch ? raw : null
  } catch {
    return null
  }
}

/** The pull request of a branch; null when there is none, or the CLI cannot say. */
export async function pullRequestStatus(root: string, branch: string): Promise<PullRequestStatus | null> {
  if ((await provider(root)) === 'glab') return parseGitlabStatus(await glabView(root, branch))
  try {
    const { stdout } = await exec('gh', ['pr', 'view', branch, '--json', 'number,url,state,isDraft,mergeable,reviewDecision,statusCheckRollup'], { cwd: root, timeout: 30_000 })
    return parseStatus(JSON.parse(stdout))
  } catch {
    return null
  }
}

/** Merges the pull request of a branch on its host. The local branch and worktree are left alone. */
export async function mergePullRequest(root: string, branch: string, method: MergeMethod): Promise<void> {
  const cli = await provider(root)
  try {
    if (cli === 'gh') await exec('gh', ['pr', 'merge', branch, `--${method}`], { cwd: root, timeout: 60_000 })
    else {
      // Merge by the id of an open MR whose head is this worktree's HEAD; --sha fails the merge if it moves meanwhile.
      const mr = await glabView(root, branch)
      if (!mr || mr.state !== 'opened') throw new Error(`No open merge request found for ${branch}`)
      const head = await git(root, 'rev-parse', 'HEAD')
      if (mr.sha !== head) throw new Error(`The merge request of ${branch} is not at the commit checked out here: push or pull first`)
      const args = ['mr', 'merge', String(mr.iid), '--yes', '--sha', head, ...(method === 'merge' ? [] : [`--${method}`])]
      await exec('glab', args, { cwd: root, timeout: 60_000 })
    }
  } catch (err) {
    throw explain(err)
  }
}
