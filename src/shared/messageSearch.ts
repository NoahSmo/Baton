/** Characters of context kept around a match. */
const BEFORE = 50
const AFTER = 110

/** Without accents nor case, one character for one, so offsets keep pointing at the same place. */
const fold = (text: string) => Array.from({ length: text.length }, (_, i) => text[i].normalize('NFD')[0].toLowerCase()[0]).join('')

export interface Snippet {
  before: string
  match: string
  after: string
}

/** Finds a text in messages whatever its case and accents, and cuts out what surrounds the first match. */
export function messageMatcher(query: string): (text: string) => Snippet | null {
  const needle = fold(query.normalize('NFC').trim())
  return (raw) => {
    const text = raw.normalize('NFC')
    const at = needle ? fold(text).indexOf(needle) : -1
    if (at === -1) return null
    const end = at + needle.length
    const from = Math.max(0, at - BEFORE)
    const flat = (part: string) => part.replace(/\s+/g, ' ')
    return {
      before: (from ? '…' : '') + flat(text.slice(from, at)),
      match: text.slice(at, end),
      after: flat(text.slice(end, end + AFTER)) + (end + AFTER < text.length ? '…' : '')
    }
  }
}
