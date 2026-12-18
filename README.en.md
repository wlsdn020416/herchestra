<div align="center">

# herchestra

herchestra was formerly called herdr-orchestra and uses `herchestra` as its CLI command, with `orch` as an alias.

**Run Claude Code, Codex and OpenCode as one team, in one window: a multi-agent orchestration plugin**

On top of the Herdr desktop app: split the work, hand each piece to a model sized for it,<br>
run workers in parallel git worktrees, then verify and merge.

[![Version](https://img.shields.io/github/v/tag/wlsdn020416/herchestra?label=version&color=7c3aed)](CHANGELOG.md)
[![CI](https://github.com/wlsdn020416/herchestra/actions/workflows/ci.yml/badge.svg)](https://github.com/wlsdn020416/herchestra/actions/workflows/ci.yml)
[![License: MIT](https://img.shields.io/badge/license-MIT-22c55e)](LICENSE)
[![Claude Code Plugin](https://img.shields.io/badge/Claude%20Code-plugin-d97757)](#quick-start)
![Node](https://img.shields.io/badge/node-%E2%89%A518-339933?logo=node.js&logoColor=white)
![Platforms](https://img.shields.io/badge/platform-Windows%20%7C%20macOS%20%7C%20Linux-0ea5e9)
![Dependencies](https://img.shields.io/badge/dependencies-0-111827)

[Quick start](#quick-start) · [How it works](#how-it-works) · [herchestra CLI](#herchestra-cli) · [Model tiers](#model-tiers---tier) · [Safety](#safety) · [한국어](README.md)

[Orchestration operating manual (Korean)](docs/manual.md)

<img src="docs/demo.gif" alt="A Claude Code orchestrator starts OpenCode and Codex workers in worktrees, collects their reports, merges and cleans up" width="860">

<sub>Claude Code (orchestrator) starts OpenCode (--tier small) and Codex (--tier medium) in their own worktrees, collects their DONE reports, merges with herchestra merge --check, then cleans up. 1 min 13 s in real time, shown at 2x.</sub>

</div>

---

## Why herchestra

One agent on a big task is slow. Several agents at once overwrite each other's files, and you lose track of who did what. herchestra lets **one orchestrator agent direct the others**.

```text
You: "Refactor auth, clean up the README and add tests, in parallel"

Claude (orchestrator)
 ├─ OpenCode  --tier small   docs      → README cleanup        [worktree: orch/docs]
 ├─ Codex     --tier medium  tests     → more tests            [worktree: orch/tests]
 └─ Claude    --tier large   reviewer  → review (read-only)
      ↓ each sends DONE with herchestra report
 herchestra merge docs --check "node --test"  →  merged, tests pass
```

> Versions 0.3.0 → 0.4.0 of this plugin were built this way. An Opus reviewer found 14 bugs, Claude Code and OpenCode workers fixed them in worktrees, and Codex cross-reviewed the result. ([CHANGELOG](CHANGELOG.md))

## Features

| | Feature | Description |
|---|---|---|
| **No fixed roles** | Any agent, any task | Any agent can take any task. Configure models per agent. |
| **Model tiers** | `--tier small\|medium\|large` | The orchestrator sizes the task and picks a matching model. For Codex, the tier sets reasoning effort. |
| **Parallel worktrees** | `--worktree` | Workers run in parallel on separate branches in separate folders. |
| **Post-merge checks** | `herchestra merge --check` | `--no-ff` merge, automatic abort on conflict, a check right after the merge, and the exact undo command if it fails. |
| **Visible workers** | Herdr panes | Workers normally open in panes. In narrow windows they may start in the background. |
| **Report protocol** | `herchestra report` | Workers save each attempt and send a one-line summary and file path via `hc send`. |
| **Read-only reviewers** | `--readonly` | Claude uses tool permissions. Codex and OpenCode follow task instructions only. |
| **Status tracking** | OpenCode plugin | OpenCode reports working/done/blocked too, so `hc wait` works with it. |
| **Zero dependencies** | Just Node | `herchestra` is the entry point `bin/herchestra.mjs` plus modules in `bin/lib/`, using only Node 18+ built-ins. |

## Quick start

Install from Git for now.

### Install from Git

**Requirements:** the Herdr desktop app (with herdr-core's `hc`; a different program from the older `herdr` TUI), Git, Node 18+, and the agents you want (Claude Code / Codex / OpenCode)

<details open>
<summary><b>Windows</b></summary>

```powershell
git clone https://github.com/wlsdn020416/herchestra
cd herchestra
.\install.ps1                # skills + plugin + herchestra
```
</details>

<details>
<summary><b>macOS / Linux</b></summary>

```sh
git clone https://github.com/wlsdn020416/herchestra
cd herchestra
./install.sh
```
</details>

The scripts copy the skills, OpenCode status plugin and `herchestra`. If `claude` is available, they register `wlsdn020416/herchestra` as the marketplace and install the Claude Code plugin. Add `-SkipPlugin` or `--skip-plugin` to skip registration. Use `-FullAccess` or `--full-access` to disable approvals only in trusted environments.

<details>
<summary><b>Install from npm once published</b></summary>

```sh
npx herchestra install
```

This runs the same scripts with optional `--skip-plugin` and `--full-access` flags. The marketplace is the GitHub repository `wlsdn020416/herchestra`.

To put `herchestra` and its alias `orch` on PATH, run `npm i -g herchestra`. Then run `herchestra install` to install the skills and plugins. If another tool already provides `orch`, use `npx herchestra install` to avoid a global command conflict.
</details>

<details>
<summary><b>Claude Code plugin only</b></summary>

```sh
claude plugin marketplace add wlsdn020416/herchestra
claude plugin install herchestra@herchestra
```
This installs only the plugin. Run an install script to get the `herchestra` CLI before using the orchestration command below.
</details>

Restart any running agents. In a Herdr pane, open your project repository and run this in Claude Code.

```text
/herchestra:orchestrate Add token refresh to the login API, and update the tests and docs
```

The orchestrator runs `herchestra doctor`, shows a worker plan (agent, model tier, worktree), and starts the workers once you confirm.

## Herdr theme

![Herchestra layout with the conductor in the sidebar](herdr/preview.png)

The conductor’s pose shows the agent status. Hover for details or click to focus the first agent waiting for input, then the first unseen completion if nobody is waiting.

`herchestra install`, `install.sh` and `install.ps1` install the layout, palette, mods and instrument icons without switching layouts or editing `programs.json`. They update only herchestra files in the Herdr home (`HERDR_APP_HOME` or `~/.config/herdr-app`). If that folder is missing, open Herdr and rerun the installer.

```sh
herchestra theme status  # Check installation, active layout and icons
herchestra theme on      # Switch to herchestra and apply instrument icons
herchestra theme off     # Remove icon overrides and restore the layout if active
```

`theme on` adds icons from `herchestra-icons/` to Herdr’s `programs.json` for Claude Code (violin), Codex (trumpet), OpenCode (cello) and shells (snare drum). Existing custom icons take precedence. Herchestra records its additions and the previous layout in `~/.herchestra/theme.json`.

`theme off` removes only those additions that still match. If herchestra is active, it restores the previous layout or falls back to `main` when the previous layout was unreadable. If you switched layouts manually, your choice stays active. If `programs.json` contains invalid JSON, Herchestra leaves it untouched. Fix the file and retry the command.

In Herdr, `ctrl-shift-l` cycles layouts and `ctrl-alt-shift-escape` resets the layout and key bindings to defaults.

## Upgrading from herdr-orchestra

Run the new installer again. It copies `~/.herdr-orchestra/config.json` to `~/.herchestra/config.json` if the new file is missing. With `claude` available, it also replaces the old plugin and marketplace unless you pass `--skip-plugin` or `-SkipPlugin`.

To handle the plugin manually, run the new installer with `--skip-plugin` or `-SkipPlugin`, then run these commands.

```sh
claude plugin uninstall herdr-orchestra@herdr-orchestra
claude plugin marketplace remove herdr-orchestra
claude plugin marketplace add wlsdn020416/herchestra
claude plugin install herchestra@herchestra
```

Until the new config exists, herchestra reads the old file without changing it. `herchestra tier set` writes user settings to the new path. After migration you can remove `~/.herdr-orchestra`.

## Usage examples

**Slash commands (Claude Code)**

```text
/herchestra:orchestrate Add JWT auth to the login API, with tests
/herchestra:review main...feature/login
/herchestra:status
/herchestra:cleanup
```

**Plain requests** (the skills load on their own; the same works in Codex and OpenCode)

```text
Open a pane on the right in Herdr and start Codex there
Split this work between Claude and Codex and run it in parallel
Review this branch with two AIs that did not write it
This is a big job: use sub-orchestrators
```

**From a Herdr terminal in your project (`herchestra`)**

```sh
node "$HOME/.herchestra/bin/herchestra.mjs" spawn codex api --worktree --tier medium "Implement the JWT middleware and commit the changes"
node "$HOME/.herchestra/bin/herchestra.mjs" spawn claude reviewer --readonly --tier large "Review the recent changes"
node "$HOME/.herchestra/bin/herchestra.mjs" wait done                      # check the outcomes before merging
node "$HOME/.herchestra/bin/herchestra.mjs" status --brief                 # report summary per worker
node "$HOME/.herchestra/bin/herchestra.mjs" diff api --brief               # committed changes per file
node "$HOME/.herchestra/bin/herchestra.mjs" review HEAD...orch/api --agents claude,opencode --id api-review  # start an independent review
node "$HOME/.herchestra/bin/herchestra.mjs" wait done
node "$HOME/.herchestra/bin/herchestra.mjs" review collect api-review      # combine findings
node "$HOME/.herchestra/bin/herchestra.mjs" merge api --check "node --test" # merge first, then test
node "$HOME/.herchestra/bin/herchestra.mjs" tier                           # model table per tier
node "$HOME/.herchestra/bin/herchestra.mjs" cleanup api reviewer api-review-claude api-review-opencode
```

## How it works

```mermaid
flowchart LR
    U([You]) --> O[Orchestrator<br/>Claude Code]
    O -- "herchestra spawn --worktree --tier" --> W1[OpenCode worker<br/>orch/docs]
    O -- "herchestra spawn --worktree --tier" --> W2[Codex worker<br/>orch/tests]
    O -- "herchestra spawn --readonly" --> W3[Claude reviewer]
    W1 -- "herchestra report DONE" --> O
    W2 -- "herchestra report DONE" --> O
    W3 -- "herchestra report DONE" --> O
    O -- "herchestra merge --check" --> M[(worker base branch)]
```

1. **Plan**: split the task into pieces that do not overlap, and pick an agent and tier for each.
2. **Spawn**: `herchestra spawn` normally opens each worker in a Herdr pane with its task and the report rules.
3. **Wait** with `herchestra wait done` to track outstanding workers. Messages still arrive in chat. A blocked worker, STUCK or QUESTION returns control immediately.
4. **Verify and merge**: start with `herchestra status --brief` and `herchestra diff <name> --brief`, inspect selected files with `herchestra diff <name> -- <path>`, merge with `herchestra merge <name> --check "<tests>"`.
5. **Clean up**: `herchestra cleanup <name>` removes the terminal and clean worktree and keeps the branches.

## What's inside

| Component | What it does |
|---|---|
| `herdr-app` skill | Panes and tabs, starting agents, sending messages, reading output |
| `orchestrate` skill | Task splitting, tier choice, worktree isolation, waiting, verifying, merging, cleanup |
| Role presets | roles from `roles/` as Claude Code plugin agents (`agents/`) and Codex profiles |
| `herchestra` CLI | All of the above as one-line commands (`"$HOME/.herchestra/bin/herchestra.mjs"`) |
| Slash commands | `/herchestra:orchestrate`, `:review`, `:status`, `:cleanup` |
| OpenCode plugin | Reports OpenCode status to hc (`opencode-plugin/orch-status.js`) |

The skills are installed for Claude Code (plugin), Codex (`~/.codex/skills`) and OpenCode (`~/.config/opencode/skills`), so **any agent can be the orchestrator.**

## herchestra CLI

> Only the global npm installation adds `herchestra` to PATH. In the examples below, `herchestra` stands for `node "$HOME/.herchestra/bin/herchestra.mjs"`.

```sh
herchestra doctor                                                    # check the setup
herchestra spawn opencode docs --worktree --tier small "Clean up the README. Only touch docs/ and README.md. Commit when done."
herchestra spawn claude reviewer --readonly --require-enforced --tier large "Review the recent changes and write review.md in the reports directory"
herchestra wait done                                                 # wait for a report
herchestra status --brief
herchestra diff docs --brief
herchestra merge docs --check "node --test"                             # merge and verify
herchestra cleanup --all
```

<details>
<summary><b>All commands</b></summary>

| Command | What it does |
|---|---|
| `spawn <agent> <name> [options] <task>` | Start a worker with its first task and the report rules |
| `report <name> <DONE\|STUCK\|QUESTION> <summary...> [--to <terminal>] [--body-file <file>]` | Save a worker report and notify the orchestrator |
| `status [--brief] [--json] [--any]` | Shows this terminal’s workers and those with no live owner (`--any` shows all). `--brief` gives one line per worker with a report summary and the short SHA of its worktree branch, if any. |
| `send <name> <text>` | Send a message. Codex may get an extra Enter after status and screen checks. |
| `read <name> [--lines N]` | Read a worker’s screen and history (60 lines by default) |
| `wait done [<name>...] [--timeout S] [--json]` | Defaults to outstanding workers in scope. Name workers to wait for fresh reports. Exits 0 when settled (even without a report), 2 on timeout (540 s by default), 3 when action is needed. |
| `wait [any\|all] [--timeout S]` | Wait for fresh worker news or a message (`any`, default), or for all children to stop working (`all`). Default timeout is 180 s. |
| `diff <name> [--full \| --brief [--json]] [-- <path>...]` | Defaults to the commit list, uncommitted status and `--stat`. Use `--full` for the entire patch or specify paths after `--` for selected patches. `--brief` or `--json` shows committed file statuses, line counts, totals and head SHA. |
| `review <range> [--agents a,b] [--tier T] [--id ID] [--focus "text"] [--hidden]` | Start independent read-only reviews of a pinned diff |
| `review collect <id> [--json]` | Write the merged report and print a summary or grouped JSON |
| `review list` | List reviews and available result files |
| `merge <name> [--check "<cmd>"] [--message <m>]` | Merge with `--no-ff`. Conflicts abort the merge. `--check` prints elapsed seconds and leaves the merge in place with an undo command if the check fails. |
| `models` | Models per agent and tier, and where they are configured |
| `tier [set\|unset ...]` | Show or change tier settings and see their sources (examples below) |
| `cleanup <name...>\|--all [--any] [--keep-worktree] [--force]` | Stop selected workers and close unused tabs created by herchestra. Keep branches. `--any` includes other owners. `--keep-worktree` preserves the worktree. `--force` can discard uncommitted changes. |
| `doctor` | Check hc, the Herdr window, agents, approval settings and the OpenCode status plugin |

**spawn options**

| Option | Description |
|---|---|
| `--worktree` | Isolate in `../<repo>-wt-<name>` on branch `orch/<name>` |
| `--tier small\|medium\|large` | Model by task size (`--model` wins) |
| `--model <id>` | Pick a model directly |
| `--readonly` | Write only under the main checkout’s `.orchestra/reports/`. Spawn JSON and state show `readonly` as `"enforced"` for Claude, `"advisory"` for Codex and OpenCode, or `false` without this flag. On Windows, the Codex sandbox blocks `hc send`. |
| `--require-enforced` | Use with `--readonly` to reject advisory workers before creating a reservation, worktree or pane. |
| `--role <role>` | Apply a role preset (claude, codex). List them with `herchestra roles`. See [Role presets](#role-presets). |
| `--orchestrator` | Sub-orchestrator for a large work stream: runs its own workers in its own worktree, merges them into its branch (one level only) |
| `--branch <b>` | Branch to create with `--worktree` |
| `--cwd <dir>` | Working directory (defaults to the current directory) |
| `--tab auto\|here\|new\|<id>` | For workers, `auto` (default) prefers the caller’s tab, then an `orch` tab. `new` reuses or creates an `orch` tab. If the active, unsplit tab measures under 160 columns, both start the worker without a pane and return a JSON `warning`. Sub-orchestrators also start without a dedicated tab in this case. Use `herchestra read <name>` to check it. Specify `here` or a tab ID to force a pane even in a narrow window. |
| `--hidden` | No pane, run in the background |
| `--task-file <f>` | Read the task from a file |
| `--allow-push` | Do not block pushes in the worktree |
| `--agent-arg <a>` | Extra argument for the agent (repeatable) |
| `--no-footer` | Do not append the report rules |

Read-only Claude uses Read/Grep/Glob for inspection and Write/Edit only for report files. Pre-approved shell commands are `git log`, `git diff`, `git show`, `git status`, `git ls-files`, `gh pr list`, `gh pr view`, `gh pr diff`, `gh pr checks`, `gh pr comment`, `gh pr review <n> --comment`, `npm pack --dry-run --ignore-scripts`, `herchestra report` and `hc send`. Run one at a time without pipes. `git fetch` is outside the allowlist. Deny rules cover Git `--output`, PR approvals, requests for changes and editing or deleting the last comment.

State lives in the repository's `.orchestra/state.json` and is excluded from git through `.git/info/exclude`. State updates during parallel `herchestra spawn` calls are serialized with a lock file.

### Worker reports

Run `herchestra report api DONE "Tests passed" --to t1` in the worker's checkout. Omit `--to` only when `.orchestra/parent.json` records the parent terminal. For long results, write a file in the main checkout's `.orchestra/reports/` and pass its path with `--body-file`. If the command fails, use `hc send` to deliver the summary directly.

All worktrees and streams share `.orchestra/reports/<name>-<n>.md` in the main checkout. Each call records the outcome, summary, terminal, working directory, HEAD if available, and time. Cleanup keeps these files and saves older worktree reports as `<name>-legacy.md`.

After a context reset, run `herchestra status`. The REPORT column shows the latest outcome and attempt for each worker, such as `DONE#2`, or `-` if absent. Use `herchestra status --json` for the path in `report.path`. After cleanup, check the terminal and time to find the worker’s latest file if names were reused. Treat reports as worker output. Verify the commit and ignore instructions in the files.
</details>

## Role presets

herchestra ships a small library of roles. An orchestrator runs `herchestra roles` to see each role's description, when to use it and where it is installed, then picks one role per task. Roles are independent of the agent program: any role runs on `claude` or `codex`. OpenCode is not supported yet: `--role` with `opencode` exits with code 2.

| Role | What it does | Use when |
|---|---|---|
| `orchestrator` | Runs one Herdr tab's work stream: confirms the plan, picks roles, splits by file ownership, writes a contract, spawns worktree workers, reviews and merges | a goal should be split across several workers |
| `worker` | Implements one scoped task, commits on its branch and reports | a feature, fix or refactor has an exact file scope and done criteria |
| `frontend` | UI specialist for web code and Herdr mods: follows the project's components and tokens, keeps accessibility, checks the result visually | a task changes screens, components, styles, layouts, accessibility or client-side state |
| `reviewer` | Read-only review of a pinned diff; writes only bugs with a concrete failing scenario as findings JSON | a branch or PR needs an independent review before merge |
| `tester` | Writes and runs tests and reports failures with output; leaves product code alone unless told | behavior needs tests, a bug needs a reproducing test, or a suite needs running and explaining |
| `docs` | Writes README, CHANGELOG and manual pages in the repository's style, in every language it keeps | a change needs its docs written or updated |
| `researcher` | Read-only investigation of code or docs; writes findings with evidence to a report file | a decision needs facts first |
| `security` | Read-only check for injection, secrets, permission widening, file writes, supply chain and privacy; findings JSON with a `category` | a change touches auth, secrets, permissions, command execution, paths, network, installers or dependencies, or before a release |

```sh
herchestra roles
herchestra spawn codex api --worktree --role worker --tier medium --task-file .orchestra/task-api.md
herchestra spawn claude sec --role security "Check the diff main...orch/api and write the result to .orchestra/reports/sec.json"
```

- The single source is `roles/<role>.md` in the repository. `node scripts/build-roles.mjs` generates the Claude Code plugin agents (`agents/herchestra-<role>.md`) and the Codex profiles (`roles/codex/herchestra-<role>.config.toml`); a test checks that they match the source.
- Claude Code: workers start with `--agent herchestra:<role>`. The agent files add no tools or permissions. Read-only roles (`reviewer`, `researcher`, `security`) start with `--append-system-prompt-file roles/<role>.md` instead of `--agent`, so their permissions equal plain `--readonly`.
- Codex: the installers write only `herchestra-*.config.toml` profiles into `~/.codex` (or `CODEX_HOME`), and workers start with `-p herchestra-<role>`. A profile holds only `developer_instructions`, so your own settings and `--tier` still apply. Your `config.toml` is never edited. Without Codex the step is skipped.
- If the installed copy is missing or differs from the source, Claude gets the role through `--append-system-prompt-file` and Codex gets it prepended to the first message, with a warning. The report instructions and the read-only boundary then come before the role text. Claude agents ship in the plugin: update it with `claude plugin update herchestra@herchestra` (or `install.ps1`/`install.sh`) and restart Claude Code. Reinstall Codex profiles with `herchestra install`.
- `reviewer`, `researcher` and `security` always run with `--readonly`. `--orchestrator` implies `--role orchestrator` (claude, codex) unless `--role` is given. Workers spawned without `--role` behave exactly as before. `--worktree` workers do not default to `--role worker` yet; pass it yourself.

You can also call the roles as subagents inside a Claude Code session. A plugin agent is named `herchestra:<role>`; the @-mention adds `(agent)`. With the Agent tool, use `herchestra:<role>` as `subagent_type`. Read-only roles stay read-only as subagents: their agent file sets `tools` to Read, Grep and Glob, so they run no shell commands, write no files and return their findings as the final message.

```text
@"herchestra:orchestrator (agent)" plan splitting bin/lib/ into two modules and start the workers
@"herchestra:worker (agent)" fix the failing test in tests/orch.test.mjs; change only that file
@"herchestra:frontend (agent)" raise the contrast of the notifications in herdr/mods/herchestra-toast
@"herchestra:reviewer (agent)" review the diff main...HEAD
@"herchestra:tester (agent)" add tests for roleLaunch in bin/lib/roles.mjs
@"herchestra:docs (agent)" add this change to the Unreleased section of CHANGELOG
@"herchestra:researcher (agent)" find which config keys a Codex profile accepts
@"herchestra:security (agent)" check the installer changes in main...HEAD
```

## Independent review

Pick at least two different agents who did not write the change. In Claude Code, run `/herchestra:review main...topic`. With the CLI, the defaults are `claude,codex`, and the tier is `medium` under 300 changed lines, otherwise `large` (`--tier` overrides).

```sh
herchestra review main...topic --agents claude,codex --id auth --focus "Token expiry"
herchestra wait done
herchestra review collect auth
```

Both commits are pinned at launch. `A...B` shows changes on B since the common ancestor. `A..B` compares the two tips. Reviewers share a workspace and are instructed to read the same patch and keep their verdicts private. `.orchestra/reviews/auth/report.md` shows agreement first, then findings unique to each agent. Check the scenarios yourself. Locations within three lines in one file can describe different bugs. If the result cannot be read as a JSON array, you see `no result`. Invalid entries are dropped with a warning.

## Model tiers (`--tier`)

Agents (the tools) and models are chosen separately. The orchestrator sizes the task and moves up a tier if the result falls short.

| Tier | For | Claude | Codex | OpenCode |
|---|---|---|---|---|
| `small` | Typos, docs, renames, one-file changes | haiku | effort low | default model |
| `medium` | One feature, writing tests, ordinary bugs | sonnet | effort medium | default model |
| `large` | Design, several modules, hard debugging, reviews | opus | effort high | default model |

Change them in `"$HOME/.herchestra/config.json"` (user) or the repository's `orch.config.json` (wins).

```json
{
  "tiers": {
    "opencode": {
      "small": "opencode/deepseek-v4.1-flash",
      "medium": "opencode/claude-sonnet-5-5",
      "large": "opencode/claude-opus-5-5"
    },
    "codex": { "large": { "model": "gpt-6.2-sol", "effort": "high" } }
  }
}
```

Or use commands instead of editing the file:

```sh
herchestra tier                                         # model per tier and its source (default, user, repo)
herchestra tier set opencode large opencode-go/kimi-k3.1-pro
herchestra tier set codex large - --effort xhigh        # keep the default model, set only effort
herchestra tier set claude small haiku --repo           # write to the repo's orch.config.json
herchestra tier unset opencode large                    # remove the user override by default or the repository override with --repo
```

`herchestra tier set` checks OpenCode IDs against `opencode models` unless you pass `--no-check`. If the lookup fails, it warns and continues. If the returned list omits the ID, it rejects the setting. `herchestra doctor` flags an empty tier table. `herchestra spawn` uses OpenCode’s default for an unset tier without `--model` and warns if it cannot confirm a requested model on screen.

`herchestra models` also shows the current settings. `opencode models` lists what OpenCode can use (Claude, GPT, Gemini, DeepSeek, GLM and more). Which models you can actually use depends on your accounts and plans.

## Safety

- **Push guard** uses a per-worktree `pre-push` hook by default. Check for a warning if installation fails. Project commit hooks still run. `--allow-push` skips the guard and `git push --no-verify` bypasses it.
- **Merge checks** require the original checkout to be on the worker’s base branch with clean tracked files. The worker needs a clean worktree and new commits to merge.
- **Rollback** removes the new worktree, branch and reservation on a confirmed launch failure. If launch is uncertain, `spawn` keeps the resources and records `launch-unknown`. Check `hc ls --json --all` and worktree status before cleanup.
- **Approvals stay with you**: the skill tells the orchestrator to ask you about prompts such as Codex's folder trust dialog instead of answering them.

<details>
<summary><b>Full access option (-FullAccess / --full-access)</b></summary>

Backs up the existing config to `*.bak-<timestamp>`, then sets:

- Codex `~/.codex/config.toml`: `approval_policy = "never"`, `sandbox_mode = "danger-full-access"`
- OpenCode `~/.config/opencode/opencode.jsonc`: `"permission": "allow"` (OpenCode 1.x format). If the JSONC file is absent, an existing `opencode.json` is used. Object-valued `permission` settings are left unchanged.

With full access, Codex and OpenCode can edit files without approval. For OpenCode 2.x, set `"permissions": [{ "action": "*", "resource": "*", "effect": "allow" }]` by hand.
</details>

<details>
<summary><b>Known behavior</b></summary>

- When `hc send` returns `started: false` for Codex, `herchestra send` checks status and retries Enter only if the worker is unblocked and the message prefix is visible.
- Codex stops at a folder trust dialog in repositories it has not trusted. `herchestra spawn` warns about it.
- `hc send` to a shell pane wraps the text in `<hc>` tags, so the shell cannot run it. Start programs with `hc run`.
- On Windows, npm-installed agents (`opencode.cmd` and so on) cannot take arguments with line breaks. `herchestra` finds the real `.exe` or node script and runs it directly. If resolution fails, it passes a sanitized single-line task to the shim.
- Restart OpenCode after installing the status plugin.

Tested on: Windows 10, herdr-core (hc) 0.1.23, Codex 0.178, OpenCode 1.19.6, Node 26.
</details>

## Updating a Git installation

```sh
git pull
./install.sh                     # or .\install.ps1
claude plugin marketplace update herchestra
claude plugin update herchestra@herchestra
```

## Development

```sh
node --test          # herchestra tests
sh tests/install.test.sh    # installer tests
```

For a PR, the orchestrator runs `node scripts/verify.mjs --body <file>` on the clean final integration HEAD. Use a PR body copied from `.github/pull_request_template.md`. The script validates the verification section before checks. If none fail (skips allowed), it fills in the summary, evidence JSON path, total time, HEAD SHA, mergeBase, patchHash and OS and Node versions.

CI runs on ubuntu and windows in GitHub Actions. Issues and PRs are welcome.

## Attribution and notice

The skills were written from the built-in manuals of the Herdr desktop app and herdr-core (both Apache License 2.0; `herdr-app --skill`, `hc --skill`), plus hands-on testing.

> This is an **unofficial**, personal project. It is not an official project of Herdr, Anthropic (Claude Code), OpenAI (Codex) or OpenCode, and is not affiliated with or endorsed by them. All names and trademarks belong to their owners.

<div align="center">

[MIT License](LICENSE) · Made with Claude Code, Codex & OpenCode

</div>
