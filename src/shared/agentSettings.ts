import { AGENT_EFFORTS, AGENT_MODELS, PERMISSION_MODES, type AgentEffort, type AgentModel, type PermissionMode } from './types'

/** What the last agent of a project was started with, offered to the next one. */
export interface AgentSettings {
  model: AgentModel
  effort: AgentEffort | null
  permissionMode: PermissionMode
}

/** Settings read back from storage; null when absent, or not all understood by this version. */
export function parseAgentSettings(raw: string | null): AgentSettings | null {
  try {
    const { model, effort, permissionMode } = (JSON.parse(raw ?? 'null') ?? {}) as Record<string, unknown>
    if (!AGENT_MODELS.includes(model as AgentModel)) return null
    if (effort !== null && !AGENT_EFFORTS.includes(effort as AgentEffort)) return null
    if (!PERMISSION_MODES.includes(permissionMode as PermissionMode)) return null
    return { model: model as AgentModel, effort: effort as AgentEffort | null, permissionMode: permissionMode as PermissionMode }
  } catch {
    return null
  }
}
