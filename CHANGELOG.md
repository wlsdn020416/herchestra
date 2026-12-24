# Changelog

## Unreleased

- `herchestra review collect` marks a reviewer without a result as `no result (running|idle|ended|unknown)` (`--json` adds `missing`), using the worker record, its report files and `hc ls`; an `ended` reviewer gets a re-run hint and an `idle` one a check hint on stderr.
- `herchestra wait` keeps a Mac awake with `caffeinate -i -w` while it waits. Set `HERCHESTRA_NO_KEEP_AWAKE=1` to turn it off.
- `herchestra spawn` starts the worker hidden with a warning when the Herdr window is not reachable and no `--tab` (other than `auto`) or `--orchestrator` is given, instead of failing.
- `herchestra review A..B` stops before launching reviewers if A is not an ancestor of B and suggests `A...B`.
- Reviewers are instructed to run one git command at a time and use Read and Grep for line ranges and searches to avoid approval prompts.
- Reviewers are instructed to run git in the repository without `-C` to avoid approval prompts.
- OpenCode spawn warnings distinguish a missing TUI label from a different model. `status` and `status --brief` recheck unconfirmed and mismatched models once per call and show mismatches as `requested→shown!`.
- Claude reviewers using `--readonly` can run `git ls-tree` to list files at a specific commit without a permission prompt.
- The orchestrate skill tells the orchestrator to check a reviewer's suggested fix against the code's handling of the same state before sending it, to classify a fix that adds a state, output or warning as R2 before sending it, and to run verify on each pushed SHA without sending fixes to that worktree's worker while it runs.
- `herchestra <command> --help` and `-h` show command-specific usage. Option errors point to that help, and `wait <name>` suggests `wait done <name>`.
- The orchestrate skill adds three operating rules: when review rounds trail on, narrow the re-check to the original reviewers' own findings on the fix diff (R2 fixes still go to two independent reviewers); put a fail-closed checklist in tasks that move state; a worker who adds or changes a time-dependent test passes that test file twice in a row, and the orchestrator's `verify` checks the full suite.

## 0.9.5 (2026-12-19)

- `herchestra send` retries every 2 s, for at most 30 s from the first failure (one `<name> is still starting; retrying` line on stderr), when `hc send` exits non-zero with empty stdout and the worker was spawned less than 60 s before the send began, so a send right after `spawn` no longer fails while the agent is not yet reading input. Before each retry it reads the screen; if the first 40 characters of the message are already visible it reports `delivered` (`seen on screen`) without resending, and if the read fails it stops with `delivery unknown`. An `hc send` that exits 0 with unreadable output is never retried (`delivery unknown`, exit 1). Older workers still fail at once, and the failure message includes hc's stderr. The orchestrate skill and manual tell the orchestrator to merge `main` into the branch before opening a PR, and to check `mergeable`/`mergeStateStatus` when `gh pr checks` lists no test run (a conflicting PR gets no CI).
- `scripts/verify.mjs` gives every step a time limit (syntax 60 s, tests 900 s, installer 600 s, shellcheck 60 s, plugin 120 s; change with repeatable `--timeout <step>=<seconds>`). A step that runs over is recorded as `timeout` (`timedOut: true`, counted as a failure) and its whole process tree is killed (process group on POSIX, `taskkill /T /F` on Windows). Repeatable `--skip <step>` records `skipped` with `skipReason: "user"`; skipping a required step keeps exit code 1 and the summary says `skipped by user`. Progress lines `[verify] <step> ...` and `[verify] <step> pass|fail|timeout <s>s` go to stderr. `--timeout` accepts at most 2147483 seconds, the `--version` lookups are limited to 10 s (`unknown` on timeout), an explicit `--skip` wins over a platform skip, and interrupting verify (SIGINT/SIGTERM or its death) terminates the running check group. Process tree termination is best effort: grandchildren that create their own process group and Windows children whose parent already exited can survive.
- `herchestra spawn <agent> <name> --cwd <worktree>` takes over another worker's worktree. It fails closed: a running worker needs `--takeover`, and `hc ls` failure, a terminal-less record, another live owner, a sub-orchestrator, a branch that differs from the record or a worktree another worker already holds are refused. The record moves under one state lock, the old terminal is closed only after launch preparation passes and is re-checked, and a failed spawn gives the worktree back. Paths compare by exact real path. `cleanup` of the old worker keeps the worktree; `merge` works on the new worker; the output has `takeover`.
- `herchestra merge --check` runs with `bash -o pipefail -c` on POSIX (without bash it warns and falls back to `sh` with a guarded `set -o pipefail` prefix, which dash may not honor), so `cmd | tail` no longer hides a failing `cmd`; the Windows PowerShell path is unchanged. A refusal for uncommitted changes now lists up to 10 paths (the worker worktree's `git status --porcelain`; for the main checkout only the entries that block, never untracked files), then `... and N more`.
- `herchestra wait done` and `status` read the last 15 screen lines of working workers (right at the start, then at most every 30 s for `wait done`; each read has a 5 s limit and orchestrator rows are skipped) and report `quota` (exit 3 for `wait done`) when a provider limit-exhausted message such as `weekly usage limit reached` or `You've hit your session limit` shows, instead of waiting until the timeout.
- `herchestra merge` allows a main checkout whose only unstaged tracked changes are under `.orchestra/`, as long as the merged branch does not touch those paths (staged changes still block), and its check-failure recovery suggests `git reset --keep` with a `git reset --hard` fallback.
- `herchestra cleanup` deletes a worker branch that has no commits of its own (still at its recorded `baseSha`), so the same worker name can be spawned again without `git branch -d`.
- OpenCode workers get the task as one `--prompt=<task>` argument, so a task that starts with `-` (for example `---` role front matter pasted into a task file) no longer parses as an option and exits with the help text.

## 0.9.4 (2026-12-18)

- New `product` role: drafts and critically reviews planning documents (problem, hypotheses, users, requirements, MVP scope, PRD), separates facts from assumptions, leaves decisions to the person and never writes code (#36).

## 0.9.3 (2026-12-18)

- README and the manual install with `npx herchestra@latest install` only; the version badge shows the npm version (#34).
- The release workflow drops the verbose `npm publish` logging that was added to diagnose the 0.9.2 release (#33, #34).

## 0.9.2 (2026-12-18)

- Release workflow publishes to npm through npm trusted publishing (GitHub OIDC) instead of an `NPM_TOKEN` secret; the repository variable `NPM_PUBLISH=true` turns publishing on (#30).
- The publish job no longer sets `registry-url`, so npm uses the trusted-publishing OIDC exchange instead of a placeholder token from setup-node (#32).

## 0.9.1 (2026-12-18)

- Installers update an already installed Claude Code plugin (`claude plugin update herchestra@herchestra`) and print the resulting version; `install.sh` and `install.ps1` use the same legacy-cleanup condition (#28).
- `herchestra send` to a busy Codex waits until it settles before pressing Enter, confirms the draft left the input box and retries within a deadline, bounds every `hc` call with a timeout, and reports `delivered`, `queued` or `failed` (#28).
- Roles treat files the task names explicitly as in scope (read-only roles stay read-only); the orchestrator role says to name such files (#28).
- Herdr layout keeps rounded panes and drops the ineffective header `program_background`; art generators work when run through a symlinked path; CLI test helpers allow 30 s per spawn (#28).

## 0.9.0 (2026-12-18)

- Herdr theme: the `herchestra` layout ships with the installers (copy only, never switched on by itself). A pixel-art conductor in the sidebar follows the agents' state (blocked, working, done, idle; pane-less sub-agents included) and jumps to the agent that needs you; toasts use conductor phrases only for agent notifications; stage background and framed panes; instrument icons per session (Claude violin, Codex trumpet, OpenCode cello, shell snare drum) merged into Herdr's `programs.json` without touching the person's own entries. `herchestra theme on|off|status` switches the layout and icons and restores the previous layout (#24).
- Role presets: `herchestra spawn <claude|codex> <name> --role <role>` with `orchestrator`, `worker`, `frontend`, `reviewer`, `tester`, `docs`, `researcher` and `security`. `herchestra roles` lists each role's description, when to use it and whether the installed Claude agent and Codex profile match the source. The single source is `roles/<role>.md`; Claude Code gets plugin agents (`--agent herchestra:<role>`, also `@"herchestra:<role> (agent)"` as subagents) and the installers write `herchestra-*.config.toml` Codex profiles (`-p herchestra-<role>`). `reviewer`, `researcher` and `security` imply `--readonly`, start with their role file instead of `--agent` so spawn keeps the plain `--readonly` permissions, and stay read-only as Claude subagents (their agents allow only Read, Grep and Glob); when the Codex profile is missing, the report instructions and read-only boundary come before the prepended role text, and spawn warns when a batch shim would cut the task; `--orchestrator` implies `--role orchestrator`. OpenCode `--role` exits with code 2. Workers without `--role` are unchanged. (#25)
- README (ko/en) rewritten around the essentials with a generated pixel-art banner (`herdr/art/make-banner.mjs`); long CLI option detail moved to `docs/manual.md` (#26).
- Read-only Claude reviewers may run `gh pr list`. The allowlist still excludes `git fetch` (#16).
- `herchestra merge --check` reports the check's elapsed time in seconds on success or failure (#16).
- `node scripts/verify.mjs --body <file>` fills the PR body's verification section with the summary, evidence path, total time and the template's HEAD SHA, mergeBase, patchHash and OS / Node fields when no checks fail (#18).
- `--body` validates the verification section before running checks and preserves other code blocks and quoted paths when updating it (#20).

## 0.8.0 (2026-12-18)

- Renamed herdr-orchestra to herchestra. The repository, Claude Code marketplace and plugin now use `herchestra`, slash commands use `/herchestra:`, and the CLI is `herchestra` with `orch` as an alias. The installer migrates the user config to `~/.herchestra` and replaces the old Claude Code plugin and marketplace.
- Documented commit, PR and squash merge conventions in `CONTRIBUTING.md` and added a PR template (#1).
- Split `orch` into a CLI entry point and dependency-free modules under `bin/lib/` (#2).
- Defined review tiers and when reviewers can reuse verification results (#3).
- Added `node scripts/verify.mjs` to record checks, logs and the exact commit tested (#4).
- Added the [Korean orchestration manual](https://github.com/wlsdn020416/herdr-orchestra/blob/main/docs/manual.md) (#5).
- Allowed limited GitHub PR commands for read-only Claude reviewers, clarified worktree paths, avoided narrow panes and added warnings when the selected OpenCode model cannot be confirmed (#6).
- Added the `herchestra` npm package (#7) with the `herchestra install` installer and global `orch` command.
- Added SemVer release instructions and a tag workflow that runs CI, optionally publishes to npm with provenance and creates GitHub Releases from these notes (#7).
- `orch spawn` starts the worker hidden with a warning instead of failing when the Herdr window is too narrow for a visible pane; read-only Claude workers are told to write files with the Write tool and may run `npm pack --dry-run --ignore-scripts`; worker footers locate `orch.mjs` from the module itself (#8).
- `orch diff --brief` and `orch status --brief` (both with `--json`) print one line per file or worker, respectively. `orch diff <name>` keeps the default `--stat` summary. Use `--full` for the whole patch or `-- <path>...` for selected paths (#8).
- `orch send` now checks Codex status with `hc get <terminal> --json` before retrying Enter (#8).
- Updated the Korean manual to cover worker launch warnings, npm installation and brief output (#9).
- Removed duplicate CI runs on branch pushes and added an installation test for the npm tarball (#10).
- Clarified how authors group replies to findings, who reviews fixes and who runs final verification (#11).

## 0.7.0 (2026-12-17)

- `orch wait done [<name>...]` blocks until the workers report (a new report file), block, or exit, without consuming the `hc send` messages that already reach the orchestrator's chat. It returns early on blocked, STUCK or QUESTION (exit 3), lists pending workers on timeout (exit 2), and is now the recommended way to wait. Each wake-up costs the orchestrator a full re-read of its context, so fewer wake-ups save tokens.
- `orch review` sizes reviewers by the diff when `--tier` is not given: `medium` under 300 changed lines, otherwise `large`. The chosen tier is in the output and `meta.json`.
- README: usage examples for the slash commands, plain requests and `orch`.

## 0.6.0 (2026-12-17)

- `orch report <name> <DONE|STUCK|QUESTION> <summary>`: workers save each result as a numbered file in the main checkout's `.orchestra/reports/` (shared by all worktrees and streams, kept by cleanup) and send its path through `hc send`. `orch status` shows the latest outcome per worker (`DONE#2`), matched to the worker's terminal and start time.
- Enforced read-only Claude workers: `--readonly` limits Claude's built-in tools, lets it write only in the reports folder and denies `git ... --output`. The level (`enforced` or `advisory`) is recorded; `--require-enforced` refuses advisory agents. Codex and OpenCode stay advisory: the Windows Codex sandbox blocks `hc send`.
- Launch recovery: when `hc run` fails ambiguously, orch adopts the worker's terminal only if this orchestrator started it in the planned folder, keeps a worktree with work in it as `launch-unknown`, and rolls back only when nothing was started or changed.
- `orch wait any` returns only fresh news about your own workers or a message to you, no longer repeated status events from finished workers.
- `orch cleanup` keeps a sub-orchestrator and its worktree when the cleanup of its workers fails.
- `orch tier` shows the effective model table with where each value comes from; `orch tier set <agent> <tier> <model> [--effort ...] [--repo]` and `orch tier unset` edit the user or repo config. OpenCode ids are checked against `opencode models`. `orch doctor` and `orch spawn opencode --tier` now warn when OpenCode tiers are unset.

## 0.5.0 (2026-12-17)

- `orch review` and `/herdr-orchestra:review` start independent reviews of a pinned Git diff. `orch review list` shows available results, and `orch review collect` groups findings by file and line with agreement first.
- `orch spawn --orchestrator`: a sub-orchestrator for a large work stream, with its own worktree, branch and Herdr tab. It runs and merges its own workers (one level only), asks questions through `hc send`, and `orch cleanup` removes it together with its workers. `orch status` marks it as `(orch)`.
- One orchestrator, one tab: workers now join the tab their orchestrator runs in (no more overflow into a shared `orch` tab after 3 panes; `--tab new` still does that).
- Worker ownership: `orch status` and `orch cleanup --all` cover only the calling terminal's workers (plus legacy ones and those whose owner terminal is gone); `--any` covers all. Cleaning up another live orchestrator's worker needs `--any`.
- `orch send` presses Enter for Codex only when the message is still visible on its screen and the worker is not blocked; otherwise it reports the delivery as uncertain.
- Fixes: Claude workers end options with `--`, since the current Claude Code CLI read the task as another `--allowedTools` value; the read-only rule uses `Edit(.orchestra/**)` (Claude ignores `Write(...)` rules); docs and slash commands use `node "$HOME/.herdr-orchestra/bin/orch.mjs"`, which works in Windows PowerShell 5.1; tier names in the skill are `small|medium|large`.

## 0.4.2 (2026-12-17)

- `orchestrate` skill: a default flow (plan, parallel build in worktrees, review by a different AI, fix confirmed bugs, merge one by one, clean up), a guide to orchestration structures (fan-out, pipeline, builder + reviewer, best-of-N; avoid nested orchestrators) and planning rules (2-4 workers, split by file ownership, fix contracts first, explicit done checks).
- `/herdr-orchestra:orchestrate` plans with that flow and names a reviewer.

## 0.4.1 (2026-12-17)

Docs and CI only; `orch`, the skills and the plugin behave as in 0.4.0.

- `AGENTS.md` and `CLAUDE.md` for agents working on this repository.
- README: demo GIF of a Claude Code orchestrator running OpenCode and Codex workers, and a one-line install.
- CI: `actions/checkout` and `actions/setup-node` v7; tests run on Node 20 and 24 (`node --test` without a path, which Node 24 needs).

## 0.4.0 (2026-12-17)

A Claude Opus worker (`--tier large`, read-only) reviewed 0.3.0 and found 14 issues; Claude Code and an OpenCode worker fixed them in parallel worktrees.

- `--readonly` workers for reviews and research; Claude workers get report, read and git-inspection tools pre-approved for both its Bash and PowerShell tools.
- Windows: npm shims resolve to the native `.exe` or to node + script (never to `node.exe` alone); the batch fallback sanitizes the task.
- Parallel `orch spawn` is safe: state updates take a lock file and are written atomically; a corrupt state file stops orch instead of being reset.
- `orch spawn` validates everything before creating a worktree and rolls back on any failure; refuses a branch kept from an earlier worker with a clear hint; option parsing stops at the task text.
- The push guard chains the project's own git hooks and reports when it could not be installed.
- `orch merge` refuses an empty merge and prints an undo command with the exact pre-merge commit.
- `orch cleanup` checks all names first and saves state before touching the window.
- Config and task files with a UTF-8 BOM parse; the Codex trust check matches the whole path.
- OpenCode plugin exports only its plugin; install.sh keeps symlinked configs and survives an already registered Claude plugin.
- A second review by a Codex worker (`--readonly`): spawn rolls back a half-created worktree and thrown errors, the state lock is token-owned, cleanup stops when hc cannot list terminals, hook wrappers quote paths, a literal `--` in the task is kept.

## 0.3.0 (2026-12-17)

Built with the plugin itself: an orchestrating Claude Code session split the work across OpenCode, Codex and Claude workers in separate git worktrees, then reviewed and merged their branches with `orch merge`.

- Model tiers: `orch spawn --tier small|medium|large` maps task size to a model per agent; `orch models`; configurable in `~/.herdr-orchestra/config.json` and `orch.config.json` (repo wins). Codex tiers set reasoning effort.
- Push guard: `--worktree` blocks `git push` in the worker worktree with a worktree-only pre-push hook (`--allow-push` to opt out).
- `orch diff` and `orch merge --check` (aborts on conflicts, refuses uncommitted worker changes).
- OpenCode status plugin (`opencode-plugin/orch-status.js`): reports working/done/blocked/error to hc through OSC 7501, so `hc wait` works for OpenCode. Installed by the install scripts.
- Claude workers get `hc send` pre-approved for their report.
- Slash commands: `/herdr-orchestra:orchestrate`, `/herdr-orchestra:status`, `/herdr-orchestra:cleanup`.
- English README.
- Tests (`node --test tests/`, `sh tests/install.test.sh`) and GitHub Actions CI on Ubuntu and Windows.

## 0.2.0

- `orch` helper: spawn, status, send, read, wait, cleanup, doctor.
- Windows: npm `.cmd` shims resolved to their `.exe` so multi-line tasks work.
- Warning when Codex has not trusted the repository.
- Roles and models are no longer fixed to agents.

## 0.1.0

- `herdr-app` and `orchestrate` skills, Claude Code plugin marketplace, install scripts.
