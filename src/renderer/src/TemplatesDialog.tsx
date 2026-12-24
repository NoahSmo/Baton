import { useState, type FormEvent } from 'react'
import type { Project, PromptTemplate } from '../../shared/types'
import { useT } from './i18n'
import { cleanError } from './NewFeatureDialog'
import { Icon } from './ui/Icon'
import { DialogClose } from './DialogClose'

interface Props {
  project: Project
  /** Prompts offered in every project. */
  shared: PromptTemplate[]
  onClose(): void
  onSaved(project: Project, shared: PromptTemplate[]): void
}

const blank = (): PromptTemplate => ({ id: crypto.randomUUID(), name: '', text: '' })

type Scope = 'project' | 'shared'

/** Edits the ready-made prompts of a project, and those every project shares. */
export function TemplatesDialog({ project, shared, onClose, onSaved }: Props) {
  const t = useT()
  const [scope, setScope] = useState<Scope>('project')
  // Both lists are kept while switching, and saved together.
  const [initial] = useState<Record<Scope, PromptTemplate[]>>(() => ({
    project: project.templates.length ? project.templates : [blank()],
    shared: shared.length ? shared : [blank()]
  }))
  const [lists, setLists] = useState(initial)
  const rows = lists[scope]
  const setRows = (change: (list: PromptTemplate[]) => PromptTemplate[]) => setLists((all) => ({ ...all, [scope]: change(all[scope]) }))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const edit = (id: string, patch: Partial<PromptTemplate>) =>
    setRows((list) => list.map((row) => (row.id === id ? { ...row, ...patch } : row)))

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    setBusy(true)
    setError('')
    try {
      // A list left alone is not written back.
      const saved = lists.shared === initial.shared ? shared : await window.api.setSharedTemplates(lists.shared)
      onSaved(await window.api.setProjectTemplates(project.id, lists.project), saved)
    } catch (err) {
      setError(cleanError(err))
      setBusy(false)
    }
  }

  return (
    <div className="overlay" onMouseDown={(e) => e.target === e.currentTarget && onClose()}>
      <form className="dialog" onSubmit={submit}>
        <DialogClose onClose={onClose} />
        <h2>{t.templates.title}</h2>
        <p className="hint">{t.templates.hint}</p>
        <div className="template-scope" role="group" aria-label={t.templates.scope}>
          {(['project', 'shared'] as const).map((x) => (
            <button key={x} type="button" className={`filter${scope === x ? ' selected' : ''}`} aria-pressed={scope === x} onClick={() => setScope(x)}>
              {x === 'project' ? t.templates.thisProject : t.templates.everyProject}
            </button>
          ))}
        </div>
        <div className="template-rows" key={scope}>
          {rows.map((row, i) => (
            <div className="template-row" key={row.id}>
              <input
                aria-label={t.templates.name}
                placeholder={t.templates.namePlaceholder}
                value={row.name}
                autoFocus={i === rows.length - 1 && !row.text}
                onChange={(e) => edit(row.id, { name: e.target.value })}
              />
              <textarea
                aria-label={t.templates.text}
                placeholder={t.templates.textPlaceholder}
                rows={2}
                value={row.text}
                onChange={(e) => edit(row.id, { text: e.target.value })}
              />
              <button
                type="button"
                className="icon-button danger"
                title={t.templates.remove}
                aria-label={t.templates.remove}
                onClick={() => setRows((list) => list.filter((r) => r.id !== row.id))}
              >
                <Icon name="trash" />
              </button>
            </div>
          ))}
        </div>
        <p className="hint">
          <button type="button" className="link" onClick={() => setRows((list) => [...list, blank()])}>
            <span className="plus"><Icon name="plus" /></span> {t.templates.add}
          </button>
        </p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="dialog-actions">
          <button type="button" onClick={onClose}>
            {t.common.cancel}
          </button>
          <button type="submit" className="primary" disabled={busy}>
            {t.common.save}
          </button>
        </div>
      </form>
    </div>
  )
}

/** One-click prompts, as chips. */
export function TemplateChips({ templates, onPick }: { templates: PromptTemplate[]; onPick(text: string): void }) {
  const t = useT()
  if (!templates.length) return null
  return (
    <div className="template-chips" role="group" aria-label={t.feature.templates}>
      {templates.map((x) => (
        <button key={x.id} type="button" className="filter" title={x.text} onClick={() => onPick(x.text)}>
          {x.name}
        </button>
      ))}
    </div>
  )
}
