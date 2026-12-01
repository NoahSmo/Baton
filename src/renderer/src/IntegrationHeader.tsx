import { Icon, type IconName } from './ui/Icon'

interface Props {
  icon: IconName
  title: string
  connected: boolean
  /** What the status line reads: who or what is connected, or how to connect. */
  status: string
}

/** Head of a service's dialog: what it is, and whether Guru reaches it. */
export function IntegrationHeader({ icon, title, connected, status }: Props) {
  return (
    <header className="integration-head">
      <span className="integration-glyph" aria-hidden="true">
        <Icon name={icon} size={18} />
      </span>
      <div>
        <h2>{title}</h2>
        <p className={`integration-status${connected ? ' on' : ''}`}>
          <span className="integration-dot" aria-hidden="true" />
          {status}
        </p>
      </div>
    </header>
  )
}
