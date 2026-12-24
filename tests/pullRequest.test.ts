import { describe, expect, it } from 'vitest'
import { cleanLog, failedRuns, parseGitlabStatus, parseStatus } from '../src/main/pullRequest'
import { pullRequestEvent } from '../src/shared/pullRequest'
import type { PullRequestStatus } from '../src/shared/types'

const base = { number: 7, url: 'https://github.com/o/r/pull/7', state: 'OPEN', isDraft: false, mergeable: 'MERGEABLE', reviewDecision: 'APPROVED' }

describe('parseStatus', () => {
  it('reads state, review and mergeability', () => {
    expect(parseStatus({ ...base, statusCheckRollup: [] })).toEqual({
      number: 7,
      url: base.url,
      state: 'open',
      draft: false,
      mergeable: true,
      review: 'approved',
      checks: { passed: 0, failed: 0, pending: 0 }
    })
    expect(parseStatus({ ...base, state: 'MERGED', mergeable: 'UNKNOWN', reviewDecision: '' })).toMatchObject({ state: 'merged', mergeable: null, review: null })
    expect(parseStatus({ ...base, mergeable: 'CONFLICTING', isDraft: true })).toMatchObject({ mergeable: false, draft: true })
  })

  it('counts check runs and commit statuses', () => {
    const status = parseStatus({
      ...base,
      statusCheckRollup: [
        { status: 'COMPLETED', conclusion: 'SUCCESS' },
        { status: 'COMPLETED', conclusion: 'SKIPPED' },
        { status: 'COMPLETED', conclusion: 'FAILURE' },
        { status: 'IN_PROGRESS', conclusion: '' },
        { state: 'PENDING' },
        { state: 'SUCCESS' }
      ]
    })
    expect(status?.checks).toEqual({ passed: 3, failed: 1, pending: 2 })
  })

  it('refuses what is not a pull request', () => {
    expect(parseStatus(null)).toBeNull()
    expect(parseStatus({ state: 'OPEN' })).toBeNull()
  })
})

describe('parseGitlabStatus', () => {
  const mr = { iid: 3, web_url: 'https://gitlab.com/o/r/-/merge_requests/3', state: 'opened', draft: false, detailed_merge_status: 'mergeable', head_pipeline: { status: 'success' } }

  it('reads state, mergeability and pipeline', () => {
    expect(parseGitlabStatus(mr)).toEqual({
      number: 3,
      url: mr.web_url,
      state: 'open',
      draft: false,
      mergeable: true,
      review: null,
      checks: { passed: 1, failed: 0, pending: 0 }
    })
  })

  it('maps conflicts, approvals and merged state', () => {
    expect(parseGitlabStatus({ ...mr, detailed_merge_status: 'conflict', head_pipeline: { status: 'failed' } })).toMatchObject({ mergeable: false, checks: { failed: 1 } })
    expect(parseGitlabStatus({ ...mr, detailed_merge_status: 'not_approved', head_pipeline: null })).toMatchObject({ review: 'required', checks: { passed: 0, failed: 0, pending: 0 } })
    expect(parseGitlabStatus({ ...mr, state: 'merged' })).toMatchObject({ state: 'merged' })
  })

  it('refuses what is not a merge request', () => {
    expect(parseGitlabStatus(null)).toBeNull()
  })
})

describe('failing checks', () => {
  it('keeps the failed ones, with their GitHub Actions job', () => {
    const statusCheckRollup = [
      { name: 'lint', conclusion: 'SUCCESS', detailsUrl: 'https://github.com/a/b/actions/runs/1/job/2' },
      { name: 'test', conclusion: 'FAILURE', detailsUrl: 'https://github.com/a/b/actions/runs/1/job/3' },
      { context: 'deploy', state: 'ERROR', targetUrl: 'https://ci.example.com/9' }
    ]
    expect(failedRuns({ statusCheckRollup })).toEqual([
      { name: 'test', url: 'https://github.com/a/b/actions/runs/1/job/3', job: '3' },
      { name: 'deploy', url: 'https://ci.example.com/9', job: null }
    ])
    expect(failedRuns(null)).toEqual([])
  })

  it('strips a log of its colours, prefixes and start', () => {
    expect(cleanLog('test\tRun npm test\t\uFEFF2026-01-02T03:04:05.678Z \x1b[31mFAIL\x1b[0m a.ts\r\ntest\tRun npm test\t2026-01-02T03:04:06.1Z   at b.ts')).toBe('FAIL a.ts\n  at b.ts')
    const long = cleanLog(`${'x'.repeat(50_000)}the error`)
    expect(long.length).toBeLessThan(21_000)
    expect(long.endsWith('the error')).toBe(true)
  })
})

describe('pullRequestEvent', () => {
  const pr = (checks = {}, rest = {}) =>
    ({ number: 1, state: 'open', draft: false, mergeable: true, review: null, checks: { passed: 0, failed: 0, pending: 0, ...checks }, ...rest }) as PullRequestStatus

  it('is silent at the first look, and while nothing changes', () => {
    expect(pullRequestEvent(undefined, pr({ failed: 1 }))).toBeNull()
    expect(pullRequestEvent(pr({ failed: 1 }), pr({ failed: 2 }))).toBeNull()
    expect(pullRequestEvent(pr({ passed: 1 }), pr({ passed: 2 }))).toBeNull()
  })

  it('tells a failure, and when the merge becomes possible', () => {
    expect(pullRequestEvent(pr({ pending: 1 }), pr({ failed: 1 }))).toBe('ciFailed')
    expect(pullRequestEvent(pr({ pending: 1 }), pr({ passed: 1 }))).toBe('prReady')
    expect(pullRequestEvent(pr({ passed: 1 }, { review: 'changes_requested' }), pr({ passed: 1 }, { review: 'approved' }))).toBe('prReady')
  })

  it('does not call ready one without checks, a draft, or a merged one', () => {
    expect(pullRequestEvent(pr({ pending: 1 }), pr())).toBeNull()
    expect(pullRequestEvent(pr({ pending: 1 }), pr({ passed: 1 }, { draft: true }))).toBeNull()
    expect(pullRequestEvent(pr({ pending: 1 }), pr({ passed: 1 }, { state: 'merged' }))).toBeNull()
  })
})
