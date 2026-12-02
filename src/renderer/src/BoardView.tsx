import { useState } from 'react'
import { createPortal } from 'react-dom'
import type { Feature, SentryStatus } from '../../shared/types'
import { useT } from './i18n'
import { LinearView } from './LinearView'
import { SentryView } from './SentryView'
import { Icon } from './ui/Icon'

export type IssueSource = 'linear' | 'sentry'
export const ISSUE_SOURCES: IssueSource[] = ['linear', 'sentry']

type Props = Parameters<typeof LinearView>[0] & {
  /** Which service the Issues tab lists; the Kanban board is Linear's alone. */
  source: IssueSource
  onSource(source: IssueSource): void
  sentry: SentryStatus
  onConnectSentry(): void
  onLaunched(feature: Feature): void
}

/** The Kanban and Issues tabs, in place of the conversation. */
export function BoardView({ source, onSource, sentry, onConnectSentry, onLaunched, slot, ...props }: Props) {
  const t = useT()
  /** The views draw their own list under the switch, in the sidebar. */
  const [list, setList] = useState<HTMLElement | null>(null)
  const issues = props.mode === 'linear'
  const shown: IssueSource = issues ? source : 'linear'

  return (
    <section className="board">
      {slot &&
        createPortal(
          <>
            {issues && (
              <div className="issue-source-switch" role="radiogroup" aria-label={t.issueSource.label}>
                {ISSUE_SOURCES.map((s) => (
                  <button
                    key={s}
                    type="button"
                    role="radio"
                    aria-checked={source === s}
                    className={source === s ? 'selected' : ''}
                    onClick={() => onSource(s)}
                  >
                    <Icon name={s} size={13} />
                    {t.issueSource[s]}
                    <span className={`integration-dot${(s === 'sentry' ? sentry : props.linear).connected ? ' on' : ''}`} aria-hidden="true" />
                  </button>
                ))}
              </div>
            )}
            <div className="sidebar-board-list" ref={setList} />
          </>,
          slot
        )}
      {shown === 'sentry' ? (
        <SentryView
          status={sentry}
          linear={props.linear}
          projects={props.projects}
          defaultProjectId={props.defaultProjectId}
          slot={list}
          onConnect={onConnectSentry}
          onLaunched={onLaunched}
        />
      ) : (
        <LinearView {...props} slot={list} />
      )}
    </section>
  )
}
