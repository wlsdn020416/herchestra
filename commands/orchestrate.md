---
description: Split a goal across worker agents in Herdr, confirm the plan, then launch
argument-hint: <goal>
---

Goal: $ARGUMENTS

If the goal is empty, ask the user what to orchestrate and stop.

1. Load the `herchestra:orchestrate` skill (and `herchestra:herdr-app` for CLI details).
2. Run `node "$HOME/.herchestra/bin/herchestra.mjs" doctor`. If it reports problems (not inside Herdr, hc missing, herchestra missing), tell the user and stop.
3. Plan with the skill's default flow (plan, build in parallel worktrees, review by a different AI, fix, merge, clean up). Split the goal by file ownership into 2-4 pieces and fix the contracts between them. For each piece give the name, agent (`claude`, `codex`, `opencode`), model tier (`--tier small|medium|large`, judged from the task's size and risk; or an explicit `--model`), `--worktree` for code, the files it may change, and what "done" means with its check. Name the reviewer: an agent or model that did not build the piece, spawned with `--readonly`. Skip the review for trivial pieces.
4. Show the plan to the user in a few lines and wait for their confirmation. Do not launch before they approve.
5. After approval, launch with `node "$HOME/.herchestra/bin/herchestra.mjs" spawn`, then follow the skill: `node "$HOME/.herchestra/bin/herchestra.mjs" wait any`, verify each diff, run the review, send back only confirmed fixes, merge one branch at a time with `node "$HOME/.herchestra/bin/herchestra.mjs" merge --check`, and offer cleanup.
