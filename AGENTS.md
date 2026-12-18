# AGENTS.md

Guide for coding agents (Codex, OpenCode, Claude Code and others) working on this repository.

## What this is

herchestra is a multi-agent orchestration plugin for the Herdr desktop app (`herdr-app` + herdr-core's `hc`). One agent (the orchestrator) starts Claude Code, Codex and OpenCode workers in Herdr panes, gives them tasks, waits for their `hc send` reports, then verifies and merges their work.

It ships as:
- a Claude Code plugin and marketplace (`.claude-plugin/`): skills plus slash commands;
- skill folders copied to Codex and OpenCode by the install scripts;
- the `herchestra` CLI: entry point `bin/herchestra.mjs` plus modules in `bin/lib/`, dependency-free (Node built-ins only);
- an OpenCode plugin (`opencode-plugin/orch-status.js`) that reports status to hc.

## Layout

| Path | Contents |
|---|---|
| `bin/herchestra.mjs` | The `herchestra` CLI entry point. `bin/herchestra` and `bin/herchestra.cmd` are thin shims. `bin/orch.mjs`, `bin/orch` and `bin/orch.cmd` provide the `orch` alias. |
| `bin/lib/` | `herchestra` modules (`.mjs`); `VERSION` lives in `bin/lib/constants.mjs`. |
| `skills/herdr-app/SKILL.md` | How to drive Herdr with `herdr-app` and `hc` |
| `skills/orchestrate/SKILL.md` | The orchestration workflow, tier rubric and rules for workers |
| `roles/*.md` | Role presets, the single source. `node scripts/build-roles.mjs` generates `agents/herchestra-*.md` (Claude Code plugin agents) and `roles/codex/herchestra-*.config.toml` (Codex profiles); never edit those by hand. |
| `commands/*.md` | Claude Code slash commands (`/herchestra:orchestrate`, `:review`, `:status`, `:cleanup`) |
| `opencode-plugin/` | OpenCode status plugin and its README |
| `package.json`, `install.mjs` | npm package `herchestra` and the installer used by `herchestra install`. |
| `install.ps1`, `install.sh` | Installers. Keep their behavior identical. |
| `tests/` | `node:test` suites for herchestra and `install.test.sh` for the installers |
| `.claude-plugin/plugin.json` | Plugin manifest. Keep its version in sync with the CLI and npm. |
| `README.md` (Korean), `README.en.md` | User docs; keep both in sync |
| `CHANGELOG.md` | One section per version, newest first |

## Commands

```sh
node --check bin/herchestra.mjs          # syntax check; also check every bin/lib/*.mjs if present
node --check install.mjs
node --test                 # herchestra tests (fake hc / herdr-app stubs, no Herdr needed)
sh tests/install.test.sh           # installer tests in a temporary home
claude plugin validate .           # plugin manifest check (if Claude Code is installed)
```

Workers run assigned counterexamples and related tests before reporting. Full verification is optional for workers. CI (`.github/workflows/ci.yml`) covers Ubuntu and Windows with Node 18, 20 and 24, plus shellcheck on Ubuntu.

## Rules for code

- `bin/herchestra.mjs` and every module in `bin/lib/` have **no dependencies** and must run on Node 18+. Use only Node built-ins.
- It must work on Windows, macOS and Linux. On Windows, npm agents are `.cmd` shims: keep `resolveProgram()` in mind when changing how agents start.
- State changes go through `updateState()` (lock file + atomic write). Do not call `loadState()` then `saveState()` across slow operations.
- In `cmdSpawn`, validate before creating anything, and route every failure after that through `fail()` so the worktree, branch and reservation are rolled back. `die()` exits the process; do not call it after resources exist.
- Never answer agent approval or trust dialogs for the user in code or in skills: warn instead.
- Keep `.orchestra/` out of git (it is added to `.git/info/exclude` at runtime).
- Add or update tests in `tests/` for every behavior change.

## Rules for docs and skills

- Skills are read by other agents: short imperative sentences, exact commands, no marketing.
- Roles are not fixed: any agent can do any task. Do not write "Codex is for design" or similar.
- Change `README.md` and `README.en.md` together. No emoji in docs.
- This is an unofficial project: keep the disclaimer and attribution sections.

## Commits, PRs and merging

Follow `CONTRIBUTING.md` (Korean). In short:

- One large task is one PR from a `<type>/<name>` branch to `main`. Never commit or push to `main`.
- The orchestrator checks out the work branch in the main checkout before `herchestra spawn --worktree`, so worker branches start from it and `herchestra merge` merges into it.
- Commit messages and PR titles: `<type>(<scope>): <Korean summary>`, types `feat|fix|refactor|test|docs|ci|chore`.
- PR bodies use `.github/pull_request_template.md`. Tick only the checks you actually ran.
- Agents talk through PR comments (`gh pr review <n> --comment --body-file <f>`, `gh pr comment <n> --body-file <f>`; avoid `--body "..."`, the shell expands backticks). Start each comment with `[role/agent]`, for example `[reviewer/codex]`. Write one finding per line: `- high|medium|low: <file>:<line> <problem and fix>`.
- Use the highest [review tier](docs/decisions/0001-review-tiers-and-evidence.md) by effect. R0 covers prose spacing only (up to 20 lines), R1 leaves executable code, commands and rules untouched and requires a sentence explaining unchanged behavior, and R2 includes pure refactoring, code moves and changed or unclear behavior. Use the higher tier until the orchestrator resolves a dispute.
- Keep at least two independent non-authors per PR in shadow mode. Exclude every worker who committed to the PR and anyone who resolved conflicts. Never count the orchestrator in shadow mode. After the switch, count the orchestrator only for a single-reviewer R1 under decision 0001 §3. Record five R0/R1 entries in decision 0001 before switching (#6–#8 are R2). Follow `CONTRIBUTING.md` for preselection, tally, exceptions and audits.
- The orchestrator checks each merge, owns the last edit and runs `node scripts/verify.mjs` on clean final HEAD before push. Rerun if SHA or environment changes. Put the integration JSON path and summary in the PR (use `--body <file>` to fill the verification section and summary when no checks fail, including runs with skipped checks). Never substitute worker JSON.
- On check or CI failure, stop. Record `owner | SHA | first failing check | next action | pause reason` on one line in the PR or, before opening it, in `.orchestra/handoff.md`. Use `미상` for an unknown reason.
- Review independently. Compare SHA and checks, share evidence for the same SHA and environment and reproduce suspected issues only. Keep individual verdicts. Skip reposting the full report.
- Authors map every finding as `<PR review ID>/<1-based finding number>` once in one comment. Answer once per defect at the highest severity. Group only identical failing inputs, results and fixes.
- The orchestrator classifies each fix diff under decision 0001 so that both independent reviewers check R2 fix diffs under a new review ID for each new revision and only reviewers who raised `high` or `medium` findings re-check other fix diffs.
- Treat new or changed executable behavior beyond the finding as R2. Use a fresh `herchestra review --id` for the independent review.
- Alongside CI, send each original `high`/`medium` reviewer both SHAs, their findings, the counterexample and new JSON path in their existing session.
- Only the orchestrator posts the merge conditions and runs `gh pr merge <n> --squash`. Match PR HEAD to evidence. Require passing checks and CI, required reviews, confirmed `high` fixes and `medium` fixes or reasons the orchestrator accepts.

## Releasing

Use SemVer. Bump the patch for fixes, the minor for new commands or flags, and the major for breaking CLI or skill changes. Apply the highest bump required.

1. Create `chore/release-X.Y.Z` from `main`.
2. Set `version` in both `package.json` and `.claude-plugin/plugin.json` and `VERSION` in `bin/lib/constants.mjs` to `X.Y.Z`. Move the Unreleased notes in `CHANGELOG.md` under `## X.Y.Z (YYYY-MM-DD)`.
3. Commit, run `node scripts/verify.mjs` on the clean commit and inspect `npm pack --dry-run`. Push the branch and open a PR titled `chore: X.Y.Z 릴리스` (pushing workflow files needs a token with the `workflow` scope).
4. After the orchestrator squash-merges the PR, run `git switch main && git pull`. Tag the merged commit with `git tag vX.Y.Z && git push origin vX.Y.Z`.
5. Check the Release workflow. It runs CI and checks that the tag points to a commit on `main` and matches a stable npm version. If the repository variable `NPM_PUBLISH` is `true`, it publishes to npm through npm trusted publishing (GitHub OIDC, no token; the trusted publisher on npmjs.com is `wlsdn020416/herchestra`, workflow `release.yml`) with provenance before creating the GitHub Release from the changelog. Otherwise it creates only the GitHub Release. The npm package name is `herchestra`.

To update Claude Code, run `claude plugin marketplace update herchestra` and `claude plugin update herchestra@herchestra`, then re-run the installer.

## When you are a herchestra worker in this repo

- Stay inside your worktree and the files your task names.
- Commit on your branch when done; do not push and do not commit on `main`.
- Report once with the `herchestra report` command from your task footer (`DONE`, `STUCK` or `QUESTION`). Use `hc send` only if that command fails.
