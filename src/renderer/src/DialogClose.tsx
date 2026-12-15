import { useEffect, useRef } from 'react'
import { useT } from './i18n'
import { Icon } from './ui/Icon'

/**
 * The corner button that dismisses a dialog, for whoever looks for it before looking for Cancel.
 * Escape presses it too, for the topmost dialog only, and not when a menu inside took the key first.
 */
export function DialogClose({ onClose, disabled }: { onClose(): void; disabled?: boolean }) {
  const t = useT()
  const button = useRef<HTMLButtonElement>(null)
  const latest = useRef({ onClose, disabled })
  latest.current = { onClose, disabled }

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || e.defaultPrevented || latest.current.disabled) return
      const top = [...document.querySelectorAll<HTMLElement>('.overlay .dialog')].pop()
      if (!button.current || !top?.contains(button.current)) return
      e.preventDefault()
      latest.current.onClose()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])

  return (
    <button ref={button} type="button" className="dialog-close" aria-label={t.update.close} title={t.update.close} disabled={disabled} onClick={onClose}>
      <Icon name="close" size={14} />
    </button>
  )
}
