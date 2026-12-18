<div align="center">

# <img src="docs/banner.gif" alt="herchestra" width="960">

**Split work across Claude Code, Codex and OpenCode in Herdr, then review and merge the results.**

[![CI](https://github.com/wlsdn020416/herchestra/actions/workflows/ci.yml/badge.svg)](https://github.com/wlsdn020416/herchestra/actions/workflows/ci.yml)
[![Version](https://img.shields.io/github/v/tag/wlsdn020416/herchestra?label=version&color=7c3aed)](CHANGELOG.md)
[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e)](LICENSE)

[Quick start](#quick-start) · [CLI](#herchestra-cli) · [Manual in Korean](docs/manual.md) · [한국어](README.md)

</div>

- Let any of the three agents plan the work and choose an agent and model tier for each task.
- Run workers in parallel on separate Git branches and worktrees.
- Track progress in Herdr, read worker reports and inspect changes by file.
- Ask independent agents to review the changes and run tests after each merge.

## Install from Git

You need the Herdr desktop app (`herdr-app` and `hc`), Git, Node.js 18+ and the agent CLIs you plan to use. Open Herdr before installing.

**Windows (PowerShell)**

```powershell
git clone https://github.com/wlsdn020416/herchestra; if ($LASTEXITCODE -eq 0) { .\herchestra\install.ps1 }
```

**macOS / Linux**

```sh
git clone https://github.com/wlsdn020416/herchestra && sh herchestra/install.sh
```

Already cloned the repository? Run `node bin/herchestra.mjs install` at its root. The installer copies the CLI, skills, OpenCode status plugin and theme. It also registers the Claude Code plugin if `claude` is available.

## Quick start

Restart running agents. In a Herdr terminal, open Claude Code in your project’s Git repository and enter the following request.

```text
/herchestra:orchestrate Add token refresh to the login API and update the tests and docs
```

The orchestrator runs `doctor` and proposes file assignments and checks for each worker. Workers start after you confirm the plan.

## Slash commands and skills

| Claude Code | Action |
|---|---|
| `/herchestra:orchestrate <goal>` | Plan and launch workers after confirmation |
| `/herchestra:review main...HEAD` | Review the current branch independently |
| `/herchestra:status` | Show worker status and latest reports |
| `/herchestra:cleanup` | Confirm before stopping workers and removing clean worktrees |

All three agents accept plain-language requests. The [orchestrate](skills/orchestrate/SKILL.md) skill covers planning through verification and merging. [herdr-app](skills/herdr-app/SKILL.md) manages panes and messages.

## herchestra CLI

Add `$HOME/.herchestra/bin` to `PATH` to use `herchestra` or its alias `orch`. You can also replace `herchestra` with `node "$HOME/.herchestra/bin/herchestra.mjs"`.

| Command | Action |
|---|---|
| `herchestra doctor` | Check Herdr connectivity, agents and approval settings |
| `herchestra tier` | Show models, reasoning effort and source by tier |
| `herchestra spawn <agent> <name> --worktree "<task>"` | Start a worker on its own branch and worktree |
| `herchestra wait done` | Wait for reports, returning early on a blocker or question |
| `herchestra status --brief` | Show one line per worker with a report summary |
| `herchestra diff <name> --brief` | Show committed changes by file and HEAD |
| `herchestra merge <name> --check "node --test"` | Merge, then run tests |
| `herchestra cleanup <name>` | Stop the worker and remove its clean worktree, keeping the branch |

[All commands and options in Korean](docs/manual.md#9-cli-명령과-옵션) · `herchestra help`

## Role presets

Use `--role` with `claude` or `codex`. Run `herchestra roles` to check installation status.

| Role | Task |
|---|---|
| `orchestrator` | Plan, delegate, verify and merge |
| `worker` | Implement and commit a scoped change |
| `frontend` | Improve UI, layout and accessibility |
| `reviewer` | Find reproducible bugs in a diff (read-only) |
| `tester` | Write and run tests and explain failures |
| `docs` | Write and synchronize docs across languages |
| `researcher` | Gather evidence from code and docs (read-only) |
| `security` | Check permissions, secret exposure and command injection (read-only) |

```sh
herchestra spawn codex docs --worktree --role docs --tier small "Fix typos in README.md and commit"
```

You can also mention a role directly in Claude Code.

```text
@"herchestra:tester (agent)" Add a test for an expired token
```

## Independent review

Choose at least two different agents who did not write the change. They review the same patch pinned at launch.

```sh
herchestra review main...HEAD --agents claude,codex --id auth
herchestra wait done
herchestra status --brief
```

Once both reviewers report `DONE`, run `herchestra review collect auth`. Read shared and individual findings in `.orchestra/reviews/auth/report.md`. Treat `no result` as an incomplete review.

## Herdr theme

![Herdr layout with the conductor in the sidebar](herdr/preview.png)

The conductor shows agent status. Installation leaves your current layout in place.

```sh
herchestra theme on
herchestra theme status
herchestra theme off
```

`on` switches layouts and keeps custom icons. `off` removes only unchanged icons added by the theme. If the theme is active, it restores the previous layout or falls back to `main` if none was recorded.

## Safety

- Check the path and requested permissions before answering trust and approval prompts yourself.
- `--readonly` restricts Claude Code tools. Codex and OpenCode follow instructions only. Add `--require-enforced` to reject advisory restrictions.
- Worker worktrees get a push-blocking hook by default. Check for installation warnings. The hook can be bypassed.
- Conflicts abort the merge. A failed check leaves the merge commit in place. Inspect changes before using the printed undo command.

## Development

```sh
node --test
sh tests/install.test.sh
claude plugin validate .
```

The last check requires Claude Code. See [CONTRIBUTING.md](CONTRIBUTING.md) for PR verification.

## Attribution and notice

The skills were written from the built-in manuals of the Herdr desktop app and herdr-core (both Apache License 2.0; `herdr-app --skill`, `hc --skill`), plus hands-on testing.

> This is an **unofficial**, personal project. It is not an official project of Herdr, Anthropic (Claude Code), OpenAI (Codex) or OpenCode, and is not affiliated with or endorsed by them. All names and trademarks belong to their owners.

<div align="center">

[MIT License](LICENSE) · Made with Claude Code, Codex & OpenCode

</div>
