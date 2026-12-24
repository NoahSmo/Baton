import { describe, expect, it } from 'vitest'
import { messageMatcher } from '../src/shared/messageSearch'

describe('messageMatcher', () => {
  it('gives the text as written, with what surrounds it', () => {
    expect(messageMatcher(' ecran ')('Un\nÉcran de  réglages')).toEqual({ before: 'Un ', match: 'Écran', after: ' de réglages' })
    expect(messageMatcher('zzz')('Un écran')).toBeNull()
  })

  it('cuts a long message around the match, past characters whose case changes length', () => {
    const found = messageMatcher('needle')(`${'İ🎼'.repeat(60)}needle${'b'.repeat(300)}`)!
    expect(found.match).toBe('needle')
    expect(found.before.startsWith('…')).toBe(true)
    expect(found.after.endsWith('…')).toBe(true)
  })
})
