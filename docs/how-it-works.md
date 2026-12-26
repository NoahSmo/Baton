# How it works

## Agents and worktrees

- An agent's worktree lives in `~/.guru/worktrees/` (`~/.baton/` for installs from before the rename to Guru, here and below), on a new branch: `feat/<title>`, or the name Linear suggests when the agent starts from an issue.
- The branch is cut from the project folder's current branch, or from the one you pick in the project settings, brought up to date from its remote first.
- Untracked `.env*` files at the root of the repository are copied into the new worktree.
- Worktrees can be turned off per project. Every agent then edits the project folder itself.
- Agents run through the Claude Agent SDK with your Claude Code settings, `CLAUDE.md` files, plugins, hooks and MCP servers. All of it is sent with every request, so a lean `~/.claude` makes every agent cheaper.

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
