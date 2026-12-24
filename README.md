<div align="center">

<img src="build/icon.png" width="96" alt="Guru logo: a hooded figure in the dark, pulling glowing strings with both hands">

# Guru

**Run several Claude Code agents at once, without losing track of any of them.**

[![CI](https://github.com/NoahSmo/Baton/actions/workflows/ci.yml/badge.svg)](https://github.com/NoahSmo/Baton/actions/workflows/ci.yml)
[![Release](https://img.shields.io/github/v/release/NoahSmo/Baton?sort=semver)](https://github.com/NoahSmo/Baton/releases/latest)
[![License: MIT](https://img.shields.io/badge/license-MIT-blue.svg)](LICENSE)
![Platforms](https://img.shields.io/badge/platforms-macOS%20%7C%20Linux-lightgrey)

[Install](#install) · [Quick start](#quick-start) · [Features](#features) · [Docs](#documentation) · [Contributing](CONTRIBUTING.md)

![Guru with four agents in a project: one asks to run the tests, and its changes are open next to the conversation](docs/screenshot.png)

</div>

Guru is a desktop app for working with several [Claude Code](https://claude.com/claude-code) agents in parallel. Describe a task and it gets its own agent, branch and git worktree, so agents never step on each other. You see who is working, who is done and who is waiting for you, then review and ship from the same window.

Guru was called Baton until recently, and the repository, package and data folder still use that name. It is an independent project, not affiliated with Anthropic.

## Install

You need [Git](https://git-scm.com), and [Claude Code](https://claude.com/claude-code) installed and logged in (run `claude` once). Guru uses that login and never asks for an API key.

**macOS** 13 or later, Apple Silicon:

```sh
brew install --cask noahsmo/tap/baton
```

**Linux**, x64 or arm64:

```sh
curl -fsSL https://raw.githubusercontent.com/NoahSmo/Baton/main/install.sh | sh
```

<details>
<summary>Manual install and options</summary>

**macOS.** The app is not notarized by Apple. Homebrew takes care of it; if you download the zip from the [releases page](https://github.com/NoahSmo/Baton/releases) instead, clear the quarantine flag yourself:

```sh
xattr -dr com.apple.quarantine /Applications/Guru.app
```

**Linux.** [The script](install.sh) installs the `.deb` on Debian and Ubuntu and the `.rpm` on Fedora and openSUSE, both through `sudo`. Elsewhere it unpacks the app in `~/.local/share/baton`, with a `baton` command and a menu entry.

- `BATON_INSTALL=user` forces the install in your home folder; `BATON_VERSION=x.y.z` picks a version. Put them before `sh`: `curl … | BATON_INSTALL=user sh`.
- Packages are also on the [releases page](https://github.com/NoahSmo/Baton/releases).
- Linear and Sentry keys are stored with the Secret Service (GNOME Keyring, KWallet…), so connecting them needs one running.

</details>

Guru checks for new versions and offers them in the status bar.

## Quick start

1. Click **+** in the rail on the left and choose the folder of a git repository.
2. Click **New agent** (`⌘N`) and say what it should do.
3. Choose how much it may do on its own. You can change this at any time, even mid-turn.

   | Mode | The agent |
   |---|---|
   | **Ask** | asks before edits and commands |
   | **Accept edits** | edits files freely, asks before commands |
   | **Plan** | proposes a plan before changing anything |
   | **Bypass** | never asks; only for work you can throw away |

4. Start another one. When a dot turns amber, that agent needs you: `⌘J` takes you there.
5. Review the changes, then click **Ship** to commit, push and open the pull request.

On Linux, use `Ctrl` instead of `⌘`. Settings lists every shortcut.

## Features

### Run agents side by side

- **Status at a glance**: working, needs answer, done, error or usage limit, across all your projects, with notifications you choose.
- **Answer in place**: permission requests and questions appear as cards in the conversation.
- **Your models, your presets**: set the model, effort and permissions per agent, and save combinations you reuse.
- **Several Claude accounts**: assign projects to accounts, and let agents switch when one reaches its limit.
- **Your Claude Code setup**: settings, `CLAUDE.md`, plugins, hooks, MCP servers and slash commands all work. Any conversation can move to the Claude Code CLI and back.
- **Find anything**: `⌘K` for agents and actions, `⌘⇧K` to search every conversation (`Ctrl` on Linux).

### Review and ship

- **Diffs and an editor** next to the conversation, for everything uncommitted or just the last turn. File names in the conversation open at the right line.
- **Pull requests** on GitHub and GitLab, worded by Claude: see the checks next to each agent, hand a failing CI to the agent, and merge from the app. Needs [`gh`](https://cli.github.com) or [`glab`](https://gitlab.com/gitlab-org/cli).
- **Conflicts caught before you push**: Claude resolves them, and nothing is committed until you accept.
- **Terminals, launch commands and automatic tests** that run in the agent's worktree.

### Spend less of your usage limit

Agents send their whole conversation with every request, which adds up fast when several run at once. Guru limits how many run together, summarises long conversations early, pauses runaway turns and shows what each turn cost. [All the levers](docs/usage-limit.md)

### Start from an issue

Connect [Linear or Sentry](docs/integrations.md) and launch an agent straight from an issue, with its description or stack trace as the first prompt.

### Make it yours

Twelve themes, a color editor for your own, four app icons, ready-made prompts for one project or all of them, and an interface in English and French.

## Privacy

Your projects and conversations are stored on your machine, in `~/.baton/`. Agents talk to Anthropic through Claude Code, under your own account. Guru contacts GitHub to check for updates, your git host when you use it, and Linear or Sentry only if you connect them.

**There is no telemetry.** Crash reports are off by default and, if you turn them on, go to a Sentry project of your own.

## Limitations

- No build for Windows or Intel Macs.
- The download is about 230 MB, because it bundles the Claude Code runtime.
- Linux gets less testing than macOS.
- Unsaved edits and open terminals do not survive quitting the app.

## Documentation

- [How it works](docs/how-it-works.md): worktrees, branches, cleanup and files on disk
- [Usage limit](docs/usage-limit.md): everything that keeps agents economical
- [Linear and Sentry](docs/integrations.md): connecting them and starting from issues
- [Contributing](CONTRIBUTING.md): development, project layout and releases

## License

[MIT](LICENSE)
