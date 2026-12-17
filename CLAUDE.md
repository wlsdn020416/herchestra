# CLAUDE.md

@AGENTS.md

## Claude Code notes

- This repository is itself a Claude Code plugin. Skill names appear namespaced as `herdr-orchestra:herdr-app` and `herdr-orchestra:orchestrate`; slash commands as `/herdr-orchestra:<command>`.
- Changes to `skills/` or `commands/` reach an installed plugin only after a version bump, push, and `claude plugin update herdr-orchestra@herdr-orchestra`. To try local changes first, run `claude --plugin-dir .` from this folder.
- On Windows, Claude Code runs shell commands through its PowerShell tool. Permission rules for workers therefore list both `Bash(...)` and `PowerShell(...)` forms (see `shellRules()` in `bin/lib/spawn.mjs`); keep both when you add one.
- When you orchestrate work on this repo, use `orch` itself: check out the `<type>/<name>` work branch first, then `--worktree` for code changes, `--readonly` for reviews, and `orch merge <name> --check "node --test"`. Open the PR and merge it as `CONTRIBUTING.md` describes.
