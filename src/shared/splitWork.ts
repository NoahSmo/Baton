/** One piece of work an agent hands to a new agent of its own. */
export interface AgentTask {
  title: string
  prompt: string
}

/** Name of the MCP server Guru gives its agents, and of its tool as the agent's calls carry it. */
export const GURU_SERVER = 'guru'
export const CREATE_AGENTS = 'create_agents'
export const CREATE_AGENTS_TOOL = `mcp__${GURU_SERVER}__${CREATE_AGENTS}`

/** Agents one call may create: past that, a request is better cut up by its author. */
export const MAX_AGENT_TASKS = 8

/** The tasks of a call to the tool, as the journal kept its input; empty for any other call. */
export function agentTasks(toolName: string, input: Record<string, unknown>): AgentTask[] {
  if (toolName !== CREATE_AGENTS_TOOL || !Array.isArray(input.agents)) return []
  return (input.agents as (Partial<AgentTask> | null)[]).flatMap((a) =>
    typeof a?.title === 'string' && typeof a.prompt === 'string' ? [{ title: a.title, prompt: a.prompt }] : []
  )
}
