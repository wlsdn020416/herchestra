# Changelog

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
