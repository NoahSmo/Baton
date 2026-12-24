import type { PullRequestStatus } from './types'

/** What a pull request can do that is worth a notification. */
export type PullRequestEvent = 'ciFailed' | 'prReady'

/** Whether nothing stands between the pull request and its merge. */
export function isMergeable(pr: PullRequestStatus): boolean {
  return (
    pr.state === 'open' &&
    !pr.draft &&
    pr.mergeable === true &&
    !pr.checks.failed &&
    !pr.checks.pending &&
    (pr.review === null || pr.review === 'approved')
  )
}

/** Outcome of the checks as a whole; null without any. */
export function checksState({ checks }: PullRequestStatus): 'failed' | 'pending' | 'passed' | null {
  return checks.failed ? 'failed' : checks.pending ? 'pending' : checks.passed ? 'passed' : null
}

/**
 * What changed between two looks at the same pull request. The first look only sets the scene.
 * Ready asks for a check that passed: right after a push, the new checks are not listed yet.
 */
export function pullRequestEvent(before: PullRequestStatus | undefined, now: PullRequestStatus): PullRequestEvent | null {
  if (!before || before.number !== now.number || now.state !== 'open') return null
  if (now.checks.failed && !before.checks.failed) return 'ciFailed'
  const ready = (pr: PullRequestStatus) => isMergeable(pr) && pr.checks.passed > 0
  return ready(now) && !ready(before) ? 'prReady' : null
}
