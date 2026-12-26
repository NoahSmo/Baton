# Contributing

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

## Project layout

The code calls an agent and its branch a *feature*. *Baton*, the app's former name, remains only for installs from that time: their data folder and profile, the `BATON_*` environment variables, the `baton` command and the release assets their updater looks for.

| Path | Role |
|---|---|
| `src/main/agent.ts` | one Claude Code process per agent |
| `src/main/manager.ts` | projects, features, event journal, agent queue |
| `src/main/worktree.ts` | git worktree lifecycle |
| `src/main/git.ts` | git status, history and commits |
| `src/main/pullRequest.ts` | pull and merge requests, through `gh` or `glab` |
| `src/main/splitWork.ts` | the tool agents create other agents with |
| `src/main/tokenSaver.ts` | what keeps agents light on the usage limit |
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

## Releasing

Versions follow [semantic versioning](https://semver.org). A release is published on demand (Actions → Release → Run workflow) through [GitHub Actions](.github/workflows/release.yml): it runs the checks, builds the macOS zip and the Linux packages for x64 and arm64, creates the GitHub release and updates the Homebrew cask.

The version is the latest release plus one patch. For a minor or major release, raise `version` in `package.json` in your commit (`npm version 0.4.0 --no-git-tag-version`): when it is ahead of the latest release, that exact version is published. CI never commits back to `main`.

One-time setup: a `HOMEBREW_TAP_TOKEN` repository secret, a fine-grained token with *Contents: read and write* on `NoahSmo/homebrew-tap`. Without it the release is published but the cask is not updated.

Each Linux package is built on a runner of its own architecture, since node-pty has to be compiled there. `scripts/build-linux.sh` does the same locally, in Docker.
