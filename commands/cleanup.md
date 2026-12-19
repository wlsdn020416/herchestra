---
description: Stop all herchestra workers and remove their clean worktrees (branches with commits are kept; empty ones are deleted)
argument-hint: (no arguments)
---

1. Run `node "$HOME/.herchestra/bin/herchestra.mjs" status` and show the workers to the user.
2. Ask for confirmation before running `node "$HOME/.herchestra/bin/herchestra.mjs" cleanup --all`. It stops the workers, removes worktrees without uncommitted changes, and closes the orch tab. If the user says no, stop.
3. After it runs, report what was removed and which `orch/<name>` branches remain (a branch with no commits of its own is deleted with its worktree) (`git branch --list "orch/*"`). Mention any worktree kept because of uncommitted changes. Do not use `--force` or delete branches unless the user asks.
