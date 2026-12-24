# Going easy on your usage limit

Every request an agent makes sends its whole conversation again. A conversation of 300k tokens read 30 times adds up fast, several agents at once even faster. Guru keeps that in check:

| Lever | What it does |
|---|---|
| **Sonnet by default** | Pick another model per agent (Haiku, Opus, Opus Plan, Fable) when you need it. Opus uses the limit several times faster. New agents think at medium effort, whatever the effort your Claude settings default to. |
| **A cap on agents at once** | **At once** in the status bar: 1, 2 (default), 3 or ∞. Extra messages are queued, and when the limit is hit the queue waits for the reset. |
| **No full price for picking up a conversation** | After an hour of quiet, a conversation over 60k tokens is summarised (`/compact`) before it is resumed, instead of being re-sent in full. |
| **Summarise before it grows huge** | With a 1M window, Claude Code lets a conversation reach several hundred thousand tokens before summarising it, and each request reads all of it. **Settings › Token saver › Summarise past** (200k by default) summarises it much earlier. |
| **Condensed command output** | With [RTK](https://github.com/rtk-ai/rtk) installed (`brew install rtk`), shell commands go through it and their output reaches the agent condensed. On by default, on every account. |
| **Terse replies** | Optional: Claude answers without filler, after [Caveman](https://github.com/JuliusBrussee/caveman). Code, commits and pull requests stay normal. |
| **Lighter sub-agents** | The sub-agents an Opus or Fable agent starts run on Sonnet. |
| **Long outputs in a file** | Past 12,000 characters for a command or 10,000 tokens for an MCP tool, the output is saved to a file and the agent gets a preview and the path. |
| **A budget per turn** | One message can set off dozens of requests. Past 10M tokens sent in one turn (5M, 25M or never in **Settings › Token saver**), the agent pauses and waits for you to carry on. |
| **The cost of each turn** | Under each turn: its requests, the tokens they sent, the context at both ends and, when Claude reports it, the share of the limit it took. **Usage** lists the costliest turns with their prompt, the sub-agents' part, and what in your Claude settings spends the limit faster. |
| **Smaller screenshots** | Images past 1568 pixels on their long side are scaled down before they go: they are sent again with every request. |
| **Connectors where they are used** | The claude.ai connectors (Figma, Drive…) can be turned off per project in its settings: their tools are listed in every request. |
| **Light helper calls** | Commit messages, suggestions and summaries run on Haiku without the Claude Code system prompt, plugins, hooks or MCP servers. |
| **No cold cache on failover** | When an agent moves to another account, a big conversation is summarised first: the new account's cache has none of it. |
| **The size in sight** | The context gauge in the agent's header reads against the summary threshold (50k of 200k is 25 %, not 5 % of 1M), turns amber past 100k (time to continue in a new agent) and breaks the window down by category. |
| **A warning before the wall** | A notification, and the status bar says when the window resets. |
