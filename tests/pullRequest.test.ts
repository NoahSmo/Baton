import { describe, expect, it } from 'vitest'
import { parseGitlabStatus, parseStatus } from '../src/main/pullRequest'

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
