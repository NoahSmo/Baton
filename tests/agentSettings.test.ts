import { describe, expect, it } from 'vitest'
import { parseAgentSettings } from '../src/shared/agentSettings'

describe('parseAgentSettings', () => {
  const good = { model: 'opus', effort: null, permissionMode: 'plan' }

  it('reads back what was stored', () => {
    expect(parseAgentSettings(JSON.stringify(good))).toEqual(good)
  })

  it('refuses anything this version does not understand', () => {
    for (const bad of [{ ...good, model: 'gpt' }, { ...good, effort: 'huge' }, { ...good, permissionMode: 'root' }, null, 3]) {
      expect(parseAgentSettings(JSON.stringify(bad))).toBeNull()
    }
    expect(parseAgentSettings('nope')).toBeNull()
    expect(parseAgentSettings(null)).toBeNull()
  })
})
