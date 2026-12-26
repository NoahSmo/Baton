import { DICTS, type Dict } from '../shared/i18n'
import type { CreateLinearIssueInput, LinearIssue, LinearIssueDetails, LinearLabel, LinearProject, LinearProjectStatus, LinearState, LinearTeam } from '../shared/types'

// Overridable so the app can be exercised against a local stand-in for Linear.
const ENDPOINT = process.env.GURU_LINEAR_URL ?? process.env.BATON_LINEAR_URL ?? 'https://api.linear.app/graphql'

/** Linear's workflow categories, in the order work moves through them. */
const STATE_TYPE_ORDER = ['triage', 'backlog', 'unstarted', 'started', 'completed', 'canceled']

/** The state an issue moves to when work begins: the team's first "started" state. */
export function pickStartedState(states: LinearState[]): LinearState | undefined {
  return states.filter((s) => s.type === 'started').sort((a, b) => a.position - b.position)[0]
}

const ISSUE_FIELDS =
  'id identifier title description url branchName state { id name type } team { id } project { id } assignee { name } priority'

interface RawIssue {
  id: string
  identifier: string
  title: string
  description: string | null
  url: string
  branchName: string
  state: { id: string; name: string; type: string }
  team: { id: string }
  project: { id: string } | null
  assignee: { name: string } | null
  priority: number
}

function toIssue({ state, team, project, assignee, ...issue }: RawIssue): LinearIssue {
  return {
    ...issue,
    stateName: state.name,
    stateType: state.type,
    stateId: state.id,
    teamId: team.id,
    linearProjectId: project?.id ?? null,
    assigneeName: assignee?.name ?? null
  }
}

export class LinearClient {
  constructor(
    private readonly getKey: () => string | null,
    private readonly t: () => Dict = () => DICTS.en,
    private readonly fetchImpl: typeof fetch = fetch
  ) {}

  private async request<T>(query: string, variables: Record<string, unknown> = {}, key = this.getKey()): Promise<T> {
    if (!key) throw new Error(this.t().errors.linearNotConnected)
    const res = await this.fetchImpl(ENDPOINT, {
      method: 'POST',
      // Personal API keys go in the header as is, without a Bearer prefix.
      headers: { 'Content-Type': 'application/json', Authorization: key },
      body: JSON.stringify({ query, variables })
    })
    const body = (await res.json().catch(() => null)) as { data?: T; errors?: { message: string }[] } | null
    if (body?.errors?.length) throw new Error(body.errors.map((e) => e.message).join('; '))
    if (!res.ok || !body?.data) throw new Error(this.t().errors.linearHttp(res.status))
    return body.data
  }

  /** Name of the account behind a key; throws when the key is rejected. */
  async viewerName(key?: string): Promise<string> {
    const data = await this.request<{ viewer: { name: string } }>('query { viewer { name } }', {}, key ?? this.getKey())
    return data.viewer.name
  }

  /** Projects of the workspace, most recently updated first. */
  async projects(): Promise<LinearProject[]> {
    const data = await this.request<{
      projects: {
        nodes: { id: string; name: string; status: LinearProjectStatus | null; labels: { nodes: LinearLabel[] }; teams: { nodes: LinearTeam[] } }[]
      }
    }>(
      // Nested connections default to 50 items; left alone they push the query past Linear's complexity cap.
      'query { projects(first: 100, orderBy: updatedAt) { nodes { id name status { name type } labels(first: 10) { nodes { id name } } teams(first: 5) { nodes { id name } } } } }'
    )
    return data.projects.nodes.map(({ labels, teams, ...project }) => ({
      ...project,
      labels: labels.nodes,
      teams: teams.nodes
    }))
  }

  /** Open issues of one project, whoever they are assigned to, most recently updated first. */
  async projectIssues(projectId: string): Promise<LinearIssue[]> {
    const data = await this.request<{ issues: { nodes: RawIssue[] } }>(
      `query($projectId: ID!) {
        issues(
          first: 100
          orderBy: updatedAt
          filter: { project: { id: { eq: $projectId } }, state: { type: { nin: ["completed", "canceled"] } } }
        ) { nodes { ${ISSUE_FIELDS} } }
      }`,
      { projectId }
    )
    return data.issues.nodes.map(toIssue)
  }

  /** Open issues assigned to the connected user, most recently updated first. */
  async myIssues(): Promise<LinearIssue[]> {
    const data = await this.request<{
      viewer: { assignedIssues: { nodes: RawIssue[] } }
    }>(
      `query {
        viewer {
          assignedIssues(
            first: 100
            orderBy: updatedAt
            filter: { state: { type: { nin: ["completed", "canceled"] } } }
          ) { nodes { ${ISSUE_FIELDS} } }
        }
      }`
    )
    return data.viewer.assignedIssues.nodes.map(toIssue)
  }

  /**
   * Moves an issue to its team's first "started" state.
   * Returns the new state name, or null when the issue was already started or closed.
   */
  async markStarted(issueId: string): Promise<string | null> {
    const data = await this.request<{
      issue: { state: { type: string }; team: { states: { nodes: LinearState[] } } }
    }>(
      `query($id: String!) {
        issue(id: $id) { state { type } team { states { nodes { id name type position } } } }
      }`,
      { id: issueId }
    )
    if (!['triage', 'backlog', 'unstarted'].includes(data.issue.state.type)) return null
    const target = pickStartedState(data.issue.team.states.nodes)
    if (!target) return null
    await this.setIssueState(issueId, target.id)
    return target.name
  }

  async teamStates(teamId: string): Promise<LinearState[]> {
    const data = await this.request<{ team: { states: { nodes: LinearState[] } } }>(
      'query($id: String!) { team(id: $id) { states { nodes { id name type position } } } }',
      { id: teamId }
    )
    return data.team.states.nodes.sort(
      (a, b) => STATE_TYPE_ORDER.indexOf(a.type) - STATE_TYPE_ORDER.indexOf(b.type) || a.position - b.position
    )
  }

  /** Creates an issue in a team, inside a Linear project, assigned to the connected user. */
  async createIssue(input: CreateLinearIssueInput): Promise<LinearIssue> {
    const { viewer } = await this.request<{ viewer: { id: string } }>('query { viewer { id } }')
    const data = await this.request<{ issueCreate: { success: boolean; issue: RawIssue | null } }>(
      `mutation($input: IssueCreateInput!) {
        issueCreate(input: $input) { success issue { ${ISSUE_FIELDS} } }
      }`,
      { input: { ...input, description: input.description || undefined, assigneeId: viewer.id } }
    )
    if (!data.issueCreate.success || !data.issueCreate.issue) throw new Error(this.t().errors.linearCreateFailed)
    return toIssue(data.issueCreate.issue)
  }

  /** Description, labels, author and comments of an issue, for its detail view. */
  async issueDetails(issueId: string): Promise<LinearIssueDetails> {
    const data = await this.request<{
      issue: {
        description: string | null
        createdAt: string
        creator: { name: string } | null
        labels: { nodes: { name: string; color: string }[] }
        comments: { nodes: { id: string; body: string; createdAt: string; user: { name: string } | null }[] }
      }
    }>(
      `query($id: String!) {
        issue(id: $id) {
          description createdAt creator { name }
          labels(first: 20) { nodes { name color } }
          comments(first: 100) { nodes { id body createdAt user { name } } }
        }
      }`,
      { id: issueId }
    )
    const { creator, labels, comments, ...issue } = data.issue
    return {
      ...issue,
      creatorName: creator?.name ?? null,
      labels: labels.nodes,
      comments: comments.nodes
        .map(({ user, ...c }) => ({ ...c, userName: user?.name ?? null }))
        .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    }
  }

  async setIssueState(issueId: string, stateId: string): Promise<void> {
    await this.request(
      `mutation($id: String!, $stateId: String!) {
        issueUpdate(id: $id, input: { stateId: $stateId }) { success }
      }`,
      { id: issueId, stateId }
    )
  }

  async setIssuePriority(issueId: string, priority: number): Promise<void> {
    await this.request(
      `mutation($id: String!, $priority: Int!) {
        issueUpdate(id: $id, input: { priority: $priority }) { success }
      }`,
      { id: issueId, priority }
    )
  }
}
