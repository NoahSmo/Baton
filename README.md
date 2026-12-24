<div align="center">

<img src="build/icon.png" width="96" alt="Guru logo: a hooded figure in the dark, pulling glowing strings with both hands">

# Guru

**Run several Claude Code agents at once, one per feature, without losing track of any of them.**

[![CI](https://github.com/NoahSmo/Baton/actions/workflows/ci.yml/badge.svg)](https://github.com/NoahSmo/Baton/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/NoahSmo/Baton?sort=semver)](https://github.com/NoahSmo/Baton/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Linux-lightgrey)

[Install](#install) · [Quick start](#quick-start) · [Features](#features) · [Docs](#how-it-works) · [Contributing](#contributing)

![A feature waiting for a permission, next to two finished ones](docs/screenshot.png)

</div>

Guru (formerly Baton) is a desktop app for people who work with several [Claude Code](https://claude.com/claude-code) agents in parallel. You do not manage terminals or worktrees: you create a **feature**, and it gets its own agent, its own branch and its own git worktree. The app shows which agents are working, which are done and which are waiting for you.

> [!NOTE]
> Independent project, not affiliated with Anthropic.

## Contents

- [Features](#features)
- [Install](#install)
- [Quick start](#quick-start)
- [Going easy on your usage limit](#going-easy-on-your-usage-limit)
- [How it works](#how-it-works)
- [Linear (optional)](#linear-optional)
- [Sentry (optional)](#sentry-optional)
- [Themes](#themes)
- [Updates](#updates)
- [Data and privacy](#data-and-privacy)
- [Contributing](#contributing)
- [Limitations](#limitations)
- [License](#license)

## Features

### Orchestrate

- **One agent per feature.** Each runs in its own git worktree, on its own branch, so agents never step on each other.
- **Projects in a rail, in your order.** Drag projects to reorder them, gather them in **groups** that fold away, and see at a glance which ones have an agent waiting. Everything is also reachable from the right-click menu.
- **A status you can read at a glance.** Working, needs answer, done, error, usage limit. Filter by status, sort by activity or date, pin, archive. Agents finished for a week are offered for archiving in one click.
- **Answer from the app.** Permission requests and the agent's questions appear as cards: allow, always allow, deny, or pick an option. `⌘⏎` allows the first one.
- **Several Claude accounts.** Log in to more than one, pin projects to accounts, and fail over between them. When a login expires, the agent it stopped offers to log in again.
- **Presets and permissions on the fly.** Pick a model, effort and permission mode (Ask, Accept edits, Plan, Bypass) per agent, or save the combination as a preset. Change it in the middle of a turn.

### Review and ship

- **Readable conversations.** Markdown, live streaming, tool calls folded into one line per run with a spinner, tick or cross, a **Latest** button when you scroll up, cost per turn and per feature. Sessions survive restarts.
- **A built-in editor.** The feature's worktree next to the conversation: file tree, tabs, syntax highlighting, `⌘S`. Create, rename and delete files and folders from the tree (deleted ones go to the system trash). Files follow what the agent writes, and you are asked before anything is overwritten.
- **Git at a glance.** Branch, commits to push or pull, changed files. The **Changes** tab switches between "since the last commit" and "last turn".
- **Pull requests.** **Create PR** next to Commit and Push: Claude drafts the title and description from the branch, you edit them and pick the target branch (the project's own by default), `gh` opens it. One an agent opened itself is picked up too. The **PR & CI** tab then shows the state, checks and review, and merges it (squash, merge commit or rebase) once it is ready. **Fix the CI** hands the logs of the failing checks to the agent. Open pull requests are followed in the background: number and checks next to each agent, and a notification when the CI fails or the merge is possible.
- **Continue in a new agent.** On a heavy conversation, Claude sums up the work and a new agent carries on from a branch cut from the old one.
- **Terminals and launch commands.** Shells at the bottom of the window (`` ⌃` ``), plus one-click project commands (dev server, tests…) run in the worktree on screen.
- **Automatic tests.** Give a project a test command and it runs when an agent finishes, with a recap of the output.

### Stay in control

- **Notifications you choose.** Per event (an agent waiting, done or failed, a failing CI, a pull request ready to merge…), with or without sound, and a count on the Dock icon on macOS.
- **Context at a glance.** The gauge in the feature's header shows how full the agent's context window is; click it for what fills it (messages, tools, MCP servers, memory files, skills), as `/context` reports it.
- **Usage overview.** Click the total in the status bar for the cost per day, project and agent. See [below](#going-easy-on-your-usage-limit) for how Guru spares your limit.
- **Search and shortcuts.** `⌘N` new agent, `⌘J` next agent waiting, `⌘[` `⌘]` previous or next, `⌘1…9` project (in rail order), `⌘E` editor, `⌘F` search the conversation, `⌘⇧K` search every conversation, `⌘⇧F` search the agents, `⌘⇧⏎` ship the branch. `Ctrl` outside macOS; all listed in Settings. `⌘K` goes to anything, and renames, archives or stops the agent on screen.
- **File names that open.** A file an agent mentions opens in the editor with a click, at the line it gives.
- **A message box that remembers.** Drafts per agent, `↑` / `↓` for earlier messages, **Prompts** for one project or for all of them, and Claude Code slash commands (`/compact`, `/model`, `/context`…).
- **A trash for deleted agents.** Uncommitted changes are kept 7 days and can be restored from Settings, with the agent's model, mode and Linear issue.
- **English and French**, and a [handful of themes](#themes).

## Install

On every system you need [Git](https://git-scm.com) and [Claude Code](https://claude.com/claude-code) installed and logged in (run `claude` once). The app uses that login and never asks for an Anthropic key.

### macOS

Apple Silicon, macOS 13 or later.

```sh
brew install --cask noahsmo/tap/baton
```

> [!IMPORTANT]
> The build is not notarized by Apple. The cask clears the quarantine flag so macOS lets the app open. If you download the zip from the [releases page](https://github.com/NoahSmo/Baton/releases) instead, run this yourself:
>
> ```sh
> xattr -dr com.apple.quarantine /Applications/Guru.app
> ```

### Linux

x64 or arm64.

```sh
curl -fsSL https://raw.githubusercontent.com/NoahSmo/Baton/main/install.sh | sh
```

The script installs the `.deb` on Debian and Ubuntu, the `.rpm` on Fedora and openSUSE (both through `sudo`), and otherwise unpacks the app in `~/.local/share/baton` with a `baton` command and a menu entry. Read [the script](install.sh) first if you prefer.

<details>
<summary>Options and manual install</summary>

- Force the rootless install with `BATON_INSTALL=user`; pin a version with `BATON_VERSION=0.3.0`.
- Or take a package from the [releases page](https://github.com/NoahSmo/Baton/releases):

  ```sh
  sudo apt install ./Guru-<version>-linux-amd64.deb     # Debian, Ubuntu
  sudo dnf install ./Guru-<version>-linux-x86_64.rpm    # Fedora
  ```

- Homebrew on Linux does not install desktop apps, hence the script.
- The Linear key is stored with the Secret Service (GNOME Keyring, KWallet…). Without one running, Linear cannot be connected.

</details>

## Quick start

1. Click **New project** and choose the root folder of a git repository. Pick a name, a color, an image if you like.
2. Click **New agent**. Give it a title and say what it should do.
3. Choose how much it may do on its own:

   | Mode | The agent |
   |---|---|
   | Ask | asks before every edit and command |
   | Accept edits | edits files freely, asks before commands |
   | Plan | explores and proposes a plan before changing anything |
   | Bypass | never asks. Use it only on work you can throw away |

4. Watch it in the sidebar. When its dot turns amber, the agent is waiting for you.
5. When it is done, review in the editor, or open the worktree (right-click → **Open folder** / **Open in Terminal**), test and push the branch.

**Organise the rail.** Drag a project to move it. Right-click one and choose **Move to a new group**, then drag others onto the group's label. Click the label to fold or unfold the group; a folded group still shows how many agents wait inside.

## Going easy on your usage limit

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
| **The size in sight** | The context gauge in the feature's header reads against the summary threshold (50k of 200k is 25 %, not 5 % of 1M), turns amber past 100k (time to continue in a new agent) and breaks the window down by category. |
| **A warning before the wall** | A notification, and the status bar says when the window resets. |

## How it works

- A feature's worktree lives in `~/.baton/worktrees/`, on a new branch cut from the repository's current `HEAD`: `feat/<title>`, or the branch name Linear suggests when the feature comes from an issue.
- Untracked `.env*` files at the repository root are copied into the new worktree.
- Agents run through the Claude Agent SDK with your Claude Code settings, `CLAUDE.md` files, plugins, hooks and MCP servers. Everything they load is sent with every request, so a lean `~/.claude` makes every agent cheaper.
- Deleting a feature removes its worktree, uncommitted changes included (kept in the trash), and keeps the branch. The app asks first.
- **A merged feature can remove itself.** With **Delete agents once merged** on in Settings (off by default), an agent goes when its branch is on a remote default branch (`main`, `master`, `dev`, `develop`), its worktree is clean and it has been quiet for an hour. Checked at startup and every 15 minutes.
- Removing a project only forgets it: nothing on disk is touched.

## Linear (optional)

The app works without Linear, and each project decides whether it is linked. Until you connect an account, the only trace is a **Connect Linear** button in the status bar. Paste a personal API key (Linear → Settings → Security & access → Personal API keys); it is stored encrypted with the system keychain.

![The Linear tab](docs/linear.png)

- **Link a repository to Linear projects** from the project settings. One repository can serve many Linear projects; repositories you do not link never show any issue.
- **Start a feature from an issue.** It takes the issue's title, description and link as its first prompt, and the branch name Linear suggests, so Linear attaches the pull request to the issue. The issue moves to its team's first started state.
- **Create and read issues** from the new agent dialog and the Issues tab, which lists projects and their open issues grouped by workflow state, with filters, a detail view and a bar to start agents on several issues at once.

## Sentry (optional)

Like Linear, Sentry is off until you connect it: the **Connect Sentry** button in the status bar (or *Open Sentry* in the command palette) takes your organisation slug and an auth token (Sentry → Settings → Developer Settings → internal integration, read access to Issues & Events and Projects). The token is stored encrypted with the system keychain. For a self-hosted Sentry, fill in its host too.

- **Browse unresolved issues** in the Issues tab: switch its source from Linear to Sentry at the top of the sidebar. Filter by level, sort by last seen, events or users, and see each issue's last 24 hours at a glance.
- **Start an agent from an issue.** The first prompt carries the issue, its counts, the exception and the stack trace of its latest event (the app's own frames first), and a link back to Sentry.
- **File it in Linear on the way.** With Linear connected, tick *Also create a Linear issue* to create it in one of the Linear projects the chosen repository serves; the agent then starts on that issue like any other.
- **Crash reports about Guru itself** are a separate, opt-in switch in the same dialog. Give it the DSN of your own Sentry project; it takes effect after a restart, and nothing is sent while it is off.

## Themes

Studio (default), Baton, Graphite, Fjord, Rosy Dark, Wesur Dark, light themes (Latte, Snow, Rosy, Wesur), **Teenage Engineering** in light and dark, and your own: Settings has a color editor for custom themes, and lets you pick the app icon: the guru in 32-bit (default), 16-bit or 8-bit, or the classic Baton stick.

## Updates

The app checks GitHub for a release at startup and every six hours. **Update to x.y.z** then appears in the status bar. With Homebrew, **Update and restart** runs `brew upgrade` and reopens the app (running agents stop; their conversations resume when you message them). Otherwise the dialog gives you the command. From a terminal:

```sh
brew upgrade --cask noahsmo/tap/baton                                             # macOS
curl -fsSL https://raw.githubusercontent.com/NoahSmo/Baton/main/install.sh | sh  # Linux
```

## Data and privacy

Everything stays on your machine, in `~/.baton/` (override with `BATON_DATA_DIR`).

| Path | Content |
|---|---|
| `state.db` | projects, features and conversation history (SQLite) |
| `worktrees/` | one git worktree per feature |
| `settings.json` | language, theme, app icon, agents allowed at once, notifications, prompts shared by all projects |
| `trash/` | uncommitted changes of deleted agents, for 7 days |
| `linear.key` | your Linear API key, encrypted with the system keychain |
| `sentry.key` | your Sentry auth token, encrypted with the system keychain |
| `update.log` | output of the last Homebrew upgrade |

The rail's layout (order and groups) is kept in the app's local storage. Guru talks to four services: Anthropic through Claude Code, Linear and Sentry only if you connect them, and GitHub to check for updates. **There is no telemetry** unless you turn on crash reports in the Sentry dialog, which sends Guru's own errors to the Sentry project you name.

## Contributing

Requires Node 22 or later.

```sh
npm install
npm run dev         # run the app with hot reload
npm test            # unit tests (vitest)
npm run typecheck
npm run dist        # build Guru-<version>.zip in dist/ (on a Mac)
npm run dist:linux  # build .deb, .rpm and .tar.gz in dist/ (on Linux)
npm run icon        # regenerate the icons from build/guru-*/source.png and build/classic/icon.svg
```

The renderer reloads on save; restart `npm run dev` after changing anything under `src/main`. Pull requests are welcome: run `npm test` and `npm run typecheck` first.

<details>
<summary>Project layout</summary>

| Path | Role |
|---|---|
| `src/main/agent.ts` | one Claude Code process per feature |
| `src/main/manager.ts` | projects, features, event journal, agent queue |
| `src/main/worktree.ts` | git worktree lifecycle |
| `src/main/linear.ts` | Linear GraphQL client |
| `src/main/sentry.ts` | Sentry REST client |
| `src/main/crashReporting.ts` | opt-in crash reports about Guru |
| `src/main/updater.ts` | release check and Homebrew upgrade |
| `src/main/menus.ts` | context menu contents |
| `src/main/files.ts` | editor file access, confined to a worktree, and change watching |
| `src/main/terminals.ts` | terminal panel shells (node-pty) |
| `src/shared/status.ts` | feature status as a pure function of its events |
| `src/shared/railLayout.ts` | rail order and groups, as pure functions |
| `src/shared/themes.ts` | built-in themes and custom-theme validation |
| `src/shared/i18n.ts` | every user-facing string, in both languages |
| `src/renderer/` | React interface |

</details>

<details>
<summary>Releasing</summary>

Versions follow [semantic versioning](https://semver.org). A release is published on demand (Actions → Release → Run workflow) through [GitHub Actions](.github/workflows/release.yml): it runs the checks, builds the macOS zip and the Linux packages for x64 and arm64, creates the GitHub release and updates the Homebrew cask.

The version is the latest release plus one patch. For a minor or major release, raise `version` in `package.json` in your commit (`npm version 0.4.0 --no-git-tag-version`): when it is ahead of the latest release, that exact version is published. CI never commits back to `main`.

One-time setup: a `HOMEBREW_TAP_TOKEN` repository secret, a fine-grained token with *Contents: read and write* on `NoahSmo/homebrew-tap`. Without it the release is published but the cask is not updated.

Each Linux package is built on a runner of its own architecture, since node-pty has to be compiled there. `scripts/build-linux.sh` does the same locally, in Docker.

</details>

## Limitations

- macOS on Apple Silicon only; no Windows build.
- Not notarized: install through Homebrew, or clear the quarantine flag yourself.
- The download is about 230 MB, because it bundles the Claude Code runtime.
- Linux packages are tried less than the macOS app.
- Unsaved editor changes and open terminals do not survive quitting the app.
- A feature stopped by the usage limit continues in a new agent after the reset only if automatic continuation is on in Settings.

## License

[MIT](LICENSE)
