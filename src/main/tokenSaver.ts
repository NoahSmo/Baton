import { accessSync, constants, readFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { delimiter, join } from 'node:path'
import type { Settings } from '@anthropic-ai/claude-agent-sdk'
import { BASH_OUTPUT_MAX_CHARS, CAVEMAN_PROMPT, DEFAULT_TOKEN_SAVER, MCP_OUTPUT_MAX_TOKENS, type TokenSaver, type UsageAdvice } from '../shared/tokenSaver'
import type { AgentModel } from '../shared/types'

let current: TokenSaver = DEFAULT_TOKEN_SAVER

export function setTokenSaver(next: TokenSaver): void {
  current = next
}

export function getTokenSaver(): TokenSaver {
  return current
}

/** Full path of a program on the PATH; null when it is not installed. */
export function findOnPath(program: string, pathEnv = process.env.PATH ?? ''): string | null {
  for (const dir of pathEnv.split(delimiter)) {
    if (!dir) continue
    const file = join(dir, program)
    try {
      accessSync(file, constants.X_OK)
      return file
    } catch {
      // Not in this folder.
    }
  }
  return null
}

function readSettingsText(configDir: string | null): string {
  try {
    return readFileSync(join(configDir ?? join(homedir(), '.claude'), 'settings.json'), 'utf8')
  } catch {
    return ''
  }
}

/** Whether the account's own settings already send commands through RTK: a second hook would only slow them down. */
export function settingsRunRtk(configDir: string | null): boolean {
  return /\brtk\s+hook\b/.test(readSettingsText(configDir))
}

/** Plugins the account turns on; empty when its settings cannot be read. */
export function enabledPlugins(configDir: string | null): string[] {
  try {
    const plugins = (JSON.parse(readSettingsText(configDir) || '{}') as { enabledPlugins?: Record<string, unknown> }).enabledPlugins
    return Object.entries(plugins ?? {})
      .filter(([, on]) => on !== false)
      .map(([id]) => id)
  } catch {
    return []
  }
}

/**
 * For the small Haiku calls (commit messages, suggestions, summaries): no
 * Claude Code system prompt, no plugins, hooks, skills or MCP servers. They
 * would be sent along with every request for a task that needs none of them.
 */
export function lightQueryOptions(configDir: string | null): {
  systemPrompt: string
  settings: Settings
  strictMcpConfig: true
  skills: string[]
} {
  return {
    systemPrompt:
      'You are a helper inside Guru, a desktop app that runs Claude Code agents. Do exactly the task in the user message, using the tools you are given only when the task needs them.',
    settings: {
      disableAllHooks: true,
      disableClaudeAiConnectors: true,
      enabledPlugins: Object.fromEntries(enabledPlugins(configDir).map((id) => [id, false]))
    },
    strictMcpConfig: true,
    skills: []
  }
}

/** Opus and Fable sub-agents are the costly ones; a Sonnet or Haiku agent keeps its own. */
function isHeavy(model: AgentModel): boolean {
  return !/sonnet|haiku/.test(model)
}

export interface AgentExtras {
  env: Record<string, string>
  settings?: Settings
  appendSystemPrompt?: string
}

/**
 * What an agent's process gets on top of the user's settings. Fixed for the
 * life of the process, so the prompt cache is not broken mid-conversation.
 */
export function agentExtras(
  configDir: string | null,
  model: AgentModel,
  { connectors = true }: { connectors?: boolean } = {},
  saver: TokenSaver = current,
  rtkPath: string | null = saver.rtk ? findOnPath('rtk') : null
): AgentExtras {
  const env: Record<string, string> = {}
  const settings: Settings = {}
  if (saver.compactAt > 0) env.CLAUDE_CODE_AUTO_COMPACT_WINDOW = String(saver.compactAt)
  if (saver.lightSubagents && isHeavy(model)) env.CLAUDE_CODE_SUBAGENT_MODEL = 'sonnet'
  if (saver.capOutputs) {
    settings.bashOutputMaxChars = BASH_OUTPUT_MAX_CHARS
    env.MAX_MCP_OUTPUT_TOKENS = String(MCP_OUTPUT_MAX_TOKENS)
  }
  // Every connector's tools are listed in each request, used or not.
  if (!connectors) settings.disableClaudeAiConnectors = true
  if (saver.rtk && rtkPath && !settingsRunRtk(configDir)) {
    settings.hooks = { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: `'${rtkPath}' hook claude` }] }] }
  }
  return {
    env,
    ...(Object.keys(settings).length ? { settings } : {}),
    ...(saver.caveman ? { appendSystemPrompt: CAVEMAN_PROMPT } : {})
  }
}

const OUTPUT_STYLE_PLUGIN = /^(learning|explanatory)-output-style@/

/** What, in each account's settings and in ours, makes agents spend more than they need to. */
export function usageAdvice(
  accounts: { name: string | null; configDir: string | null }[],
  maxRunning: number,
  saver: TokenSaver = current,
  rtkPath: string | null = findOnPath('rtk')
): UsageAdvice[] {
  const advice: UsageAdvice[] = []
  for (const { name, configDir } of accounts) {
    let settings: { effortLevel?: unknown; env?: Record<string, unknown> } = {}
    try {
      settings = JSON.parse(readSettingsText(configDir) || '{}')
    } catch {
      // Unreadable: nothing to say about it.
    }
    for (const plugin of enabledPlugins(configDir)) if (OUTPUT_STYLE_PLUGIN.test(plugin)) advice.push({ code: 'output_style', account: name, plugin: plugin.split('@')[0] })
    if (typeof settings.effortLevel === 'string' && ['high', 'xhigh', 'max'].includes(settings.effortLevel)) {
      advice.push({ code: 'high_effort', account: name, level: settings.effortLevel })
    }
    if (/auto/i.test(String(settings.env?.ANTHROPIC_CUSTOM_MODEL_OPTION ?? ''))) advice.push({ code: 'model_switching', account: name })
    if (!(saver.rtk && rtkPath) && !settingsRunRtk(configDir)) advice.push({ code: 'no_rtk', account: name })
  }
  if (maxRunning <= 0) advice.push({ code: 'unlimited_parallel' })
  return advice
}
