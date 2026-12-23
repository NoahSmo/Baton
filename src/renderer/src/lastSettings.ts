import { parseAgentSettings, type AgentSettings } from '../../shared/agentSettings'
import { DEFAULT_AGENT_EFFORT, DEFAULT_AGENT_MODEL } from '../../shared/types'

const key = (projectId: string) => `baton.agent-settings.${projectId}`

/** Settings the project's last agent was created with, the app's defaults before the first one. */
export function loadLastSettings(projectId: string): AgentSettings {
  const defaults: AgentSettings = { model: DEFAULT_AGENT_MODEL, effort: DEFAULT_AGENT_EFFORT, permissionMode: 'default' }
  try {
    return parseAgentSettings(localStorage.getItem(key(projectId))) ?? defaults
  } catch {
    return defaults
  }
}

export function saveLastSettings(projectId: string, settings: AgentSettings): void {
  try {
    localStorage.setItem(key(projectId), JSON.stringify(settings))
  } catch {
    // Storage full or unavailable: the next agent starts from the defaults.
  }
}
