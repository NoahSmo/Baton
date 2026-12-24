# Linear and Sentry

Both are optional and off until you connect them.

## Linear

The app works without Linear, and each project decides whether it is linked. Until you connect an account, the only trace is a **Linear** button in the status bar. Paste a personal API key (Linear → Settings → Security & access → Personal API keys); it is stored encrypted with the system keychain.

- **Link a repository to Linear projects** from the project settings. One repository can serve many Linear projects; repositories you do not link never show any issue.
- **Start an agent from an issue.** It takes the issue's title, description and link as its first prompt, and the branch name Linear suggests, so Linear attaches the pull request to the issue. The issue moves to its team's first started state.
- **Create and read issues** from the new agent dialog and the Issues tab, which lists projects and their open issues grouped by workflow state, with filters, a detail view and a bar to start agents on several issues at once.
- **See them on a board.** The Kanban tab lays the issues out by status or priority, with rows per project or assignee if you like.

## Sentry

Like Linear, Sentry is off until you connect it: the **Sentry** button in the status bar (or *Open Sentry* in the command palette) takes your organisation slug and an auth token (Sentry → Settings → Developer Settings → internal integration, read access to Issues & Events and Projects). The token is stored encrypted with the system keychain. For a self-hosted Sentry, fill in its host too.

- **Browse unresolved issues** in the Issues tab: switch its source from Linear to Sentry at the top of the sidebar. Filter by level, sort by last seen, events or users, and see each issue's last 24 hours at a glance.
- **Start an agent from an issue.** The first prompt carries the issue, its counts, the exception and the stack trace of its latest event (the app's own frames first), and a link back to Sentry.
- **File it in Linear on the way.** With Linear connected, tick *Also create a Linear issue* to create it in one of the Linear projects the chosen repository serves; the agent then starts on that issue like any other.
- **Crash reports about Guru itself** are a separate, opt-in switch in the same dialog. Give it the DSN of your own Sentry project; it takes effect after a restart, and nothing is sent while it is off.
