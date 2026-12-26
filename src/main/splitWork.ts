import { createSdkMcpServer, tool, type McpSdkServerConfigWithInstance } from '@anthropic-ai/claude-agent-sdk'
import { z } from 'zod'
import { CREATE_AGENTS, GURU_SERVER, MAX_AGENT_TASKS, type AgentTask } from '../shared/splitWork'

/** Creates the agents and says, for the agent that asked, what became of each task. */
export type CreateAgents = (tasks: AgentTask[], signal?: AbortSignal) => Promise<string>

const DESCRIPTION = `Create new Guru agents that work in parallel, each on one task. Guru is the app this conversation runs in: every new agent gets its own conversation, git worktree and branch, and the user follows and reviews it separately.

Use it when the user asks for several things that can be done independently of each other, or asks you to split the work. Keep one of the tasks for yourself and create agents for the others, in a single call. Do not use it for a single task, for quick changes, for steps that depend on each other or for tasks that would edit the same code: do those yourself.

The new agents start from the project's base branch. They see neither this conversation, nor its attachments, nor the changes made in your worktree, and you do not get their results: do not wait for them or redo their work. Tell the user which task went to which agent.`

const taskSchema = z.object({
  title: z.string().trim().min(1).max(80).describe("Short name of the task, in the user's language. It names the agent and its branch."),
  prompt: z
    .string()
    .trim()
    .min(1)
    .describe("Everything the agent needs to do the task on its own, in the user's language: the goal, the constraints the user gave, the files that matter, what is out of scope.")
})

/** The tools Guru itself gives an agent. A server serves one process: each start makes its own. */
export function guruServer(createAgents: CreateAgents): Record<string, McpSdkServerConfigWithInstance> {
  return {
    [GURU_SERVER]: createSdkMcpServer({
      name: GURU_SERVER,
      // Behind tool search, the agent would not know it can split the work.
      alwaysLoad: true,
      tools: [
        tool(CREATE_AGENTS, DESCRIPTION, { agents: z.array(taskSchema).min(1).max(MAX_AGENT_TASKS) }, async ({ agents }, extra) => {
          try {
            const text = await createAgents(agents, (extra as { signal?: AbortSignal } | undefined)?.signal)
            return { content: [{ type: 'text', text }] }
          } catch (err) {
            return { content: [{ type: 'text', text: err instanceof Error ? err.message : String(err) }], isError: true }
          }
        })
      ]
    })
  }
}
