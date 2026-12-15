import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { agentExtras, lightQueryOptions, settingsRunRtk, usageAdvice } from '../src/main/tokenSaver'
import { CAVEMAN_PROMPT, DEFAULT_TOKEN_SAVER, contextShare, normalizeTokenSaver, type TokenSaver } from '../src/shared/tokenSaver'

const all: TokenSaver = { rtk: true, caveman: true, compactAt: 200_000, lightSubagents: true, capOutputs: true, turnBudget: 10_000_000 }
const none: TokenSaver = { rtk: false, caveman: false, compactAt: 0, lightSubagents: false, capOutputs: false, turnBudget: 0 }
const emptyDir = () => mkdtempSync(join(tmpdir(), 'baton-saver-'))

describe('token saver', () => {
  it('falls back to the defaults on anything malformed', () => {
    expect(normalizeTokenSaver(undefined)).toEqual(DEFAULT_TOKEN_SAVER)
    expect(normalizeTokenSaver({ rtk: 'yes', compactAt: 123, caveman: true, turnBudget: 7 })).toEqual({ ...DEFAULT_TOKEN_SAVER, caveman: true })
    expect(normalizeTokenSaver({ turnBudget: 0, capOutputs: false })).toEqual({ ...DEFAULT_TOKEN_SAVER, turnBudget: 0, capOutputs: false })
  })

  it('adds nothing when everything is off', () => {
    expect(agentExtras(emptyDir(), 'opus', {}, none, '/bin/rtk')).toEqual({ env: {} })
  })

  it('compacts earlier, lightens sub-agents, caps outputs, hooks RTK and asks for terse replies', () => {
    expect(agentExtras(emptyDir(), 'opus', {}, all, '/opt/bin/rtk')).toEqual({
      env: { CLAUDE_CODE_AUTO_COMPACT_WINDOW: '200000', CLAUDE_CODE_SUBAGENT_MODEL: 'sonnet', MAX_MCP_OUTPUT_TOKENS: '10000' },
      settings: {
        bashOutputMaxChars: 12_000,
        hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: "'/opt/bin/rtk' hook claude" }] }] }
      },
      appendSystemPrompt: CAVEMAN_PROMPT
    })
  })

  it('leaves the claude.ai connectors out of a project that does without them', () => {
    expect(agentExtras(emptyDir(), 'sonnet', { connectors: false }, none, null)).toEqual({ env: {}, settings: { disableClaudeAiConnectors: true } })
  })

  it('keeps the sub-agents of a light model on their own model', () => {
    expect(agentExtras(emptyDir(), 'sonnet[1m]', {}, all, null).env).not.toHaveProperty('CLAUDE_CODE_SUBAGENT_MODEL')
    expect(agentExtras(emptyDir(), 'haiku', {}, all, null).env).not.toHaveProperty('CLAUDE_CODE_SUBAGENT_MODEL')
  })

  it('skips RTK when it is missing or the account already runs it', () => {
    expect(agentExtras(emptyDir(), 'opus', {}, all, null).settings).not.toHaveProperty('hooks')
    const dir = emptyDir()
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'rtk hook claude' }] }] } }))
    expect(settingsRunRtk(dir)).toBe(true)
    expect(agentExtras(dir, 'opus', {}, all, '/opt/bin/rtk').settings).not.toHaveProperty('hooks')
  })

  it('turns off every plugin of the account for the small helper calls', () => {
    const dir = emptyDir()
    writeFileSync(join(dir, 'settings.json'), JSON.stringify({ enabledPlugins: { 'a@m': true, 'b@m': false } }))
    expect(lightQueryOptions(dir).settings).toEqual({ disableAllHooks: true, disableClaudeAiConnectors: true, enabledPlugins: { 'a@m': false } })
  })

  it('fills the gauge up to the summary threshold', () => {
    expect(contextShare(50_000, 200_000, 1_000_000)).toBe(25)
    expect(contextShare(50_000, 0, 1_000_000)).toBe(5)
    expect(contextShare(50_000, 0, null)).toBeNull()
    expect(contextShare(500_000, 200_000, null)).toBe(100)
  })

  it('points at what spends the limit faster in each account', () => {
    const dir = emptyDir()
    writeFileSync(
      join(dir, 'settings.json'),
      JSON.stringify({
        effortLevel: 'high',
        enabledPlugins: { 'learning-output-style@claude-plugins-official': true, 'explanatory-output-style@x': false },
        env: { ANTHROPIC_CUSTOM_MODEL_OPTION: 'caveman-auto[1m]' }
      })
    )
    expect(usageAdvice([{ name: 'Work', configDir: dir }], 0, all, null)).toEqual([
      { code: 'output_style', account: 'Work', plugin: 'learning-output-style' },
      { code: 'high_effort', account: 'Work', level: 'high' },
      { code: 'model_switching', account: 'Work' },
      { code: 'no_rtk', account: 'Work' },
      { code: 'unlimited_parallel' }
    ])
    expect(usageAdvice([{ name: null, configDir: emptyDir() }], 2, all, '/opt/bin/rtk')).toEqual([])
  })
})
