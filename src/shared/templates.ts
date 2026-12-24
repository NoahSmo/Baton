import type { PromptTemplate } from './types'

/** Prompts fit to be stored: trimmed, without the empty ones, each with a name. */
export function sanitizeTemplates(raw: unknown): PromptTemplate[] {
  const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '')
  return (Array.isArray(raw) ? (raw as Partial<PromptTemplate>[]) : [])
    .map((x) => ({ id: text(x?.id) || crypto.randomUUID(), name: text(x?.name), text: text(x?.text) }))
    .filter((x) => x.text)
    .map((x) => ({ ...x, name: x.name || x.text.slice(0, 24).trim() }))
}
