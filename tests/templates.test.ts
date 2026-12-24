import { describe, expect, it } from 'vitest'
import { sanitizeTemplates } from '../src/shared/templates'

describe('sanitizeTemplates', () => {
  it('trims, names the unnamed and drops the empty', () => {
    expect(sanitizeTemplates([{ id: 'a', name: ' Test ', text: ' run ' }, { id: 'b', name: '', text: 'write the docs' }, { id: 'c', name: 'x', text: ' ' }])).toEqual([
      { id: 'a', name: 'Test', text: 'run' },
      { id: 'b', name: 'write the docs', text: 'write the docs' }
    ])
  })

  it('survives a malformed file', () => {
    expect(sanitizeTemplates(undefined)).toEqual([])
    expect(sanitizeTemplates([null, 3, { text: 5 }])).toEqual([])
    expect(sanitizeTemplates([{ text: 'go' }])[0].id).toBeTruthy()
  })
})
