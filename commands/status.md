---
description: Show the status of all orch workers, one line each
argument-hint: (no arguments)
---

Run `node "$HOME/.herdr-orchestra/bin/orch.mjs" status` from the current repository.

Summarize each worker in one line: name, agent, state, branch, and the latest report (DONE/STUCK) if any. If a worker looks blocked or stuck, say so and suggest `orch read <name>`. If there are no workers, say that. Do not change anything.
