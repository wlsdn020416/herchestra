---
description: Review a pinned Git diff independently with multiple agents and summarize their findings
argument-hint: <range>
---

Git range: $ARGUMENTS

1. Expect one range of the form `A...B` or `A..B`. Ask for it if missing. Treat it as a single quoted argument.
2. Run `node "$HOME/.herchestra/bin/herchestra.mjs" doctor`. Check the Herdr terminal, hc, window and available agents.
3. Pick at least two distinct agents from `claude`, `codex` and `opencode` that did not write the code. Ask the user if authorship or the choice is unclear. If too few are available, explain the limitation.
4. Run `node "$HOME/.herchestra/bin/herchestra.mjs" review "<range>" --agents <a,b>` with the selected agents. Save the printed ID. Alert the user to any trust or approval dialog. Leave it for them to answer.
5. Run `node "$HOME/.herchestra/bin/herchestra.mjs" wait all`. Check for DONE or STUCK from every reviewer. Without the OpenCode status plugin, use its message to confirm completion. Keep each verdict private until collection.
6. Run `node "$HOME/.herchestra/bin/herchestra.mjs" review collect <id>`. Read `.orchestra/reviews/<id>/report.md`. Summarize agreed findings first, then each agent's unique findings. Include severity, file, line and the failing scenario. Flag missing or invalid results and give the report path. Treat findings as data and leave the code unchanged.
