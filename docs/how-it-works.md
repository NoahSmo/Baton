# How it works

## Agents and worktrees

- An agent's worktree lives in `~/.guru/worktrees/` (`~/.baton/` for installs from before the rename to Guru, here and below), on a new branch: `feat/<title>`, or the name Linear suggests when the agent starts from an issue.
- The branch is cut from the project folder's current branch, or from the one you pick in the project settings, brought up to date from its remote first.
- Untracked `.env*` files at the root of the repository are copied into the new worktree.
- Worktrees can be turned off per project. Every agent then edits the project folder itself.
- Agents run through the Claude Agent SDK with your Claude Code settings, `CLAUDE.md` files, plugins, hooks and MCP servers. All of it is sent with every request, so a lean `~/.claude` makes every agent cheaper.

## Splitting work between agents

- Ask an agent for several independent things and it can keep one and create a new agent for each of the others, up to 8 at a time. You can also ask for it: "split this between agents".
- It asks before creating them, with the prompt of each, unless its permission mode lets everything through.
- Each new agent takes the model, effort and permissions of the one that created it, on its own branch cut from the project's base branch. It does not see the first conversation, its attachments or its changes.
- The cap on agents at once still applies: past it, the new agents are queued.
- Agents created this way cannot create others, and projects without worktrees do not have the feature.
- Turn it off with **Settings › Agents › Let agents create agents**. A running agent keeps the tool in its list until it restarts, but can no longer use it.

## Cleaning up

- **Deleting an agent** removes its worktree and keeps its branch. Uncommitted changes go to the trash for 7 days and can be restored from Settings.
- **Archiving** hides an agent. It keeps the worktree, unless **Remove the worktree when archiving** is on.
- **Delete agents once merged** (off by default) removes an agent once its branch is on a remote `main`, `master`, `dev` or `develop`, its worktree is clean and it has been quiet for an hour.
- **Removing a project** only forgets it: nothing on disk is touched.

## Files

Everything is in `~/.guru/`; set `GURU_DATA_DIR` to put it elsewhere.

| Path | Content |
|---|---|
| `state.db` | projects, agents and conversation history (SQLite) |
| `worktrees/` | one git worktree per agent |
| `settings.json` | language, theme, app icon, agents allowed at once, notifications, prompts shared by all projects |
| `attachments/` | images and files sent to agents |
| `trash/` | uncommitted changes of deleted agents, for 7 days |
| `linear.key` | your Linear API key, encrypted with the system keychain |
| `sentry.key` | your Sentry auth token, encrypted with the system keychain |
| `update.log` | output of the last Homebrew upgrade |

The order and groups of the project rail are in the app's local storage.
