---
description: Split a goal across worker agents in Herdr, confirm the plan, then launch
argument-hint: <goal>
---

Goal: $ARGUMENTS

If the goal is empty, ask the user what to orchestrate and stop.

1. Load the `herdr-orchestra:orchestrate` skill (and `herdr-orchestra:herdr-app` for CLI details).
2. Run `node ~/.herdr-orchestra/bin/orch.mjs doctor`. If it reports problems (not inside Herdr, hc missing, orch missing), tell the user and stop.
3. Plan the workers: split the goal into independent pieces with no overlapping files. For each piece give the name, agent (`claude`, `codex`, `opencode`), model tier (`--tier small|medium|large`, judged from the task's size and risk as the skill describes; or an explicit `--model`), whether it gets a `--worktree`, the files it may change, and what "done" means.
4. Show the plan to the user in a few lines and wait for their confirmation. Do not launch before they approve.
5. After approval, launch with `orch spawn`, then follow the skill: `orch wait any`, verify each diff, merge one branch at a time, and offer cleanup.
