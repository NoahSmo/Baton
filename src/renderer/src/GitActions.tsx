import { useEffect, useRef, useState } from 'react'
import type { ConflictCheck, Feature, GitStatus } from '../../shared/types'
import { useT } from './i18n'
import { cleanError } from './NewFeatureDialog'
import { ConflictDialog } from './ConflictDialog'
import { PullRequestDialog } from './PullRequestDialog'
import { mergeBlock } from './PullRequestStatusCard'
import { Icon } from './ui/Icon'
import { DialogClose } from './DialogClose'

interface Props {
  feature: Feature
  git: GitStatus | null
  /** `commit` is the commit button alone, `sync` everything but the commit, `inline` all of it as a line of text. */
  variant?: 'inline' | 'commit' | 'sync'
}

/** Whether Ship has anything to do: changes to commit, commits to push or a pull request to open. */
export function canShip(feature: Feature, git: GitStatus | null): boolean {
  return Boolean(git?.branch) && (git!.changes.length > 0 || git!.ahead > 0 || !git!.upstream || !feature.prUrl)
}

/** Pull, push and commit of the feature's worktree, as buttons next to its branch. */
export function GitActions({ feature, git, variant = 'inline' }: Props) {
  const t = useT()
  const [running, setRunning] = useState<'pull' | 'push' | 'ship' | 'merge' | null>(null)
  const [shipStep, setShipStep] = useState<'commit' | 'push' | 'pr'>('commit')
  const [error, setError] = useState<string | null>(null)
  const [committing, setCommitting] = useState(false)
  const [openingPr, setOpeningPr] = useState(false)
  const [conflicts, setConflicts] = useState<ConflictCheck | null>(null)

  // The palette and the shortcut act through the header's buttons, the one instance always on screen.
  const commands = useRef({ ship, merge })
  commands.current = { ship, merge }
  useEffect(() => {
    if (variant !== 'inline') return
    const onShip = () => void commands.current.ship()
    const onMerge = () => void commands.current.merge()
    window.addEventListener('baton:ship', onShip)
    window.addEventListener('baton:merge', onMerge)
    return () => {
      window.removeEventListener('baton:ship', onShip)
      window.removeEventListener('baton:merge', onMerge)
    }
  }, [variant])

  if (!git || !git.branch) return null

  async function run(action: 'pull' | 'push') {
    setRunning(action)
    setError(null)
    try {
      if (action === 'pull') await window.api.gitPull(feature.id)
      else {
        // A merge that would conflict is resolved, and reviewed, before anything is pushed.
        const found = await window.api.gitCheckConflicts(feature.id)
        if (found) setConflicts(found)
        else await window.api.gitPush(feature.id)
      }
    } catch (err) {
      setError(cleanError(err))
    } finally {
      setRunning(null)
    }
  }

  /** Checks the CLI is there before a dialog that would only end in an error. */
  async function startPr() {
    setError(null)
    const support = await window.api.prSupport(feature.id)
    if (support.ok) setOpeningPr(true)
    else setError(support.reason === 'missing' ? t.pr.missing(support.cli) : t.pr.signedOut(support.cli))
  }

  /** Commit of every change, push and pull request in one go, each worded by Claude without a dialog. */
  async function ship() {
    if (running || !canShip(feature, git)) return
    setRunning('ship')
    setError(null)
    try {
      if (!feature.prUrl) {
        const support = await window.api.prSupport(feature.id)
        if (!support.ok) throw new Error(support.reason === 'missing' ? t.pr.missing(support.cli) : t.pr.signedOut(support.cli))
      }
      const paths = git!.changes.map((c) => c.path)
      if (paths.length) {
        setShipStep('commit')
        const message = await window.api.gitDraftCommit(feature.id, paths)
        if (!message) throw new Error(t.git.draftFailed)
        await window.api.gitCommit(feature.id, message, paths)
      }
      setShipStep('push')
      // Same rule as the push button: conflicts are resolved in their dialog, then Ship again.
      const found = await window.api.gitCheckConflicts(feature.id)
      if (found) return setConflicts(found)
      await window.api.gitPush(feature.id)
      if (!feature.prUrl) {
        setShipStep('pr')
        const draft = await window.api.draftPullRequest(feature.id)
        if (!draft.title) throw new Error(t.pr.draftFailed)
        await window.api.createPullRequest(feature.id, draft)
      }
    } catch (err) {
      setError(cleanError(err))
    } finally {
      setRunning(null)
    }
  }

  /** Squash and merge, once the host says nothing stands in the way. The main process asks first. */
  async function merge() {
    if (running || !feature.prUrl) return
    setRunning('merge')
    setError(null)
    try {
      const pr = await window.api.pullRequestStatus(feature.id)
      const blocked = pr && mergeBlock(pr, t)
      if (!pr || blocked) throw new Error(blocked || t.pr.mergeFailed)
      await window.api.mergePullRequest(feature.id, 'squash')
    } catch (err) {
      setError(cleanError(err))
    } finally {
      setRunning(null)
    }
  }

  const canPull = Boolean(git.upstream) && !running
  // A branch without upstream is published by its first push.
  const canPush = (git.ahead > 0 || !git.upstream) && !running

  const commitButton = (
    <button
      className={variant === 'commit' ? 'primary' : 'git-action'}
      disabled={!git.changes.length || Boolean(running)}
      onClick={() => setCommitting(true)}
    >
      {variant === 'commit' ? t.git.commitAll : t.git.commit}
    </button>
  )

  return (
    <>
      {variant === 'commit' ? commitButton : (
      <span className="git-actions">
        <button className="git-action" disabled={!canPull} title={git.upstream ? t.git.pullHint(git.upstream) : undefined} onClick={() => void run('pull')}>
          {running === 'pull' ? t.git.pulling : `↓ ${t.git.pull}${git.behind > 0 ? ` ${git.behind}` : ''}`}
        </button>
        <button className="git-action" disabled={!canPush} title={git.upstream ? t.git.pushHint : t.git.publishHint} onClick={() => void run('push')}>
          {running === 'push' ? t.git.pushing : `↑ ${t.git.push}${git.ahead > 0 ? ` ${git.ahead}` : ''}`}
        </button>
        {variant === 'inline' && commitButton}
        {feature.prUrl ? (
          <a className="git-action" href={feature.prUrl} target="_blank" rel="noreferrer" title={t.pr.open}>
            {running === 'merge' ? t.pr.merging : 'PR ↗'}
          </a>
        ) : (
          <button className="git-action" disabled={Boolean(running)} title={t.pr.createHint} onClick={() => void startPr()}>
            {t.pr.create}
          </button>
        )}
        <button
          className="git-action"
          disabled={Boolean(running) || !canShip(feature, git)}
          title={t.pr.shipHint}
          onClick={() => void ship()}
        >
          {running === 'ship' ? t.pr.shipping[shipStep] : `⇪ ${t.pr.ship}`}
        </button>
      </span>
      )}
      {error && (
        <span className="git-error" title={error} role="alert">
          {error}
          <button className="link" onClick={() => setError(null)} aria-label={t.permission.dismiss}>
            <Icon name="close" size={12} />
          </button>
        </span>
      )}
      {conflicts && <ConflictDialog feature={feature} check={conflicts} onClose={() => setConflicts(null)} />}
      {openingPr && <PullRequestDialog feature={feature} onClose={() => setOpeningPr(false)} />}
      {committing && <CommitDialog feature={feature} git={git} onClose={() => setCommitting(false)} />}
    </>
  )
}

function CommitDialog({ feature, git, onClose }: { feature: Feature; git: GitStatus; onClose(): void }) {
  const t = useT()
  const [checked, setChecked] = useState(() => new Set(git.changes.map((c) => c.path)))
  const [message, setMessage] = useState('')
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [drafting, setDrafting] = useState(false)
  const latest = useRef(0)
  const pathsRef = useRef<string[]>([])

  // The status moves while the dialog is open: a file that went away cannot stay selected.
  const present = new Set(git.changes.map((c) => c.path))
  const paths = [...checked].filter((p) => present.has(p))
  const all = paths.length === git.changes.length
  pathsRef.current = paths

  async function draft() {
    const run = ++latest.current
    setDrafting(true)
    setError(null)
    try {
      const text = await window.api.gitDraftCommit(feature.id, pathsRef.current)
      if (run !== latest.current) return
      if (!text) setError(t.git.draftFailed)
      else setMessage(text)
    } catch (err) {
      if (run === latest.current) setError(cleanError(err))
    } finally {
      if (run === latest.current) setDrafting(false)
    }
  }

  // Claude only words the commit when asked; a draft still running is dropped with the dialog.
  useEffect(() => {
    return () => {
      latest.current++
      window.api.cancelGitDraftCommit(feature.id)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [])

  function toggle(path: string) {
    const next = new Set(checked)
    if (!next.delete(path)) next.add(path)
    setChecked(next)
  }

  async function commit() {
    setBusy(true)
    setError(null)
    try {
      await window.api.gitCommit(feature.id, message, paths)
      onClose()
    } catch (err) {
      setError(cleanError(err))
      setBusy(false)
    }
  }

  const ready = paths.length > 0 && message.trim().length > 0 && !busy

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && !busy && onClose()}>
      <div className="dialog commit-dialog" role="dialog" aria-labelledby="commit-title">
        <DialogClose onClose={onClose} disabled={busy} />
        <h2 id="commit-title">{t.git.commitTitle}</h2>
        <p className="hint">{t.git.commitHint}</p>
        <div className="commit-head">
          <label>{t.git.commitMessage}</label>
          <button className="link" disabled={drafting || busy || !paths.length} onClick={() => void draft()}>
            {drafting ? t.git.drafting : message.trim() ? t.git.redraft : t.git.draft}
          </button>
        </div>
        <textarea
          autoFocus
          rows={5}
          value={message}
          placeholder={drafting ? t.git.drafting : undefined}
          onChange={(e) => setMessage(e.target.value)}
          onKeyDown={(e) => e.key === 'Enter' && (e.metaKey || e.ctrlKey) && ready && void commit()}
        />
        <div className="commit-head">
          <label className="commit-row">
            <input
              type="checkbox"
              checked={all}
              onChange={() => setChecked(all ? new Set() : new Set(git.changes.map((c) => c.path)))}
            />
            {t.git.selectAll}
          </label>
          <span className="hint">{t.git.selected(paths.length, git.changes.length)}</span>
        </div>
        <div className="commit-list">
          {git.changes.map((c) => (
            <label key={c.path} className="commit-row" title={c.from ? `${c.from} → ${c.path}` : c.path}>
              <input type="checkbox" checked={checked.has(c.path)} onChange={() => toggle(c.path)} />
              <span className={`commit-kind ${c.kind}`}>{t.git.kind[c.kind]}</span>
              <span className="commit-path">{c.path}</span>
            </label>
          ))}
        </div>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button onClick={onClose} disabled={busy}>
            {t.common.cancel}
          </button>
          <button className="primary" disabled={!ready} onClick={() => void commit()}>
            {busy ? t.git.committing : t.git.commit}
          </button>
        </div>
      </div>
    </div>
  )
}
