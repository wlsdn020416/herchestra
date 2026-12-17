[한국어](README.md)

# herdr-orchestra

A set of skills that launches Claude Code, Codex and OpenCode inside the Herdr desktop app (herdr-app + herdr-core's `hc`) and splits work between them.

- `herdr-app` skill: control panes and tabs, start agents, send messages, read screens
- `orchestrate` skill: split a task, isolate it in worktrees, launch workers, wait for reports, verify, merge, clean up
- `orch` helper: launch workers, check status, send messages and clean up in one line (Node, no dependencies)
- Slash commands (Claude Code plugin): `/herdr-orchestra:orchestrate <goal>`, `/herdr-orchestra:status`, `/herdr-orchestra:cleanup`

No role or model is fixed. Any agent can take any task, and you can pick a model per agent.

> This is an unofficial personal project. It is not an official project of Herdr, Anthropic (Claude Code), OpenAI (Codex) or OpenCode, and is not affiliated with or endorsed by them. All names and trademarks belong to their owners.

## Requirements

- The Herdr desktop app (including herdr-core). This is not the older Herdr TUI (`herdr` CLI).
- The agents you want: any of Claude Code, Codex, OpenCode
- Each agent must run in a pane inside Herdr (with `HC_TERMINAL_ID` set)
- Node 18 or later for `orch`

## Install

Clone the repository and run the install script.

```powershell
# Windows
git clone https://github.com/wlsdn020416/herdr-orchestra
cd herdr-orchestra
.\install.ps1                # skills only
.\install.ps1 -FullAccess    # skills + run Codex/OpenCode without approval prompts
```

```sh
# macOS / Linux
git clone https://github.com/wlsdn020416/herdr-orchestra
cd herdr-orchestra
./install.sh
./install.sh --full-access
```

What the script does:

| Target | Location | Method |
|---|---|---|
| Claude Code | plugin `herdr-orchestra` | `claude plugin marketplace add` + `claude plugin install` |
| Codex | `~/.codex/skills/` | copies the skill folders |
| OpenCode | `~/.config/opencode/skills/` | copies the skill folders |
| OpenCode status plugin | `~/.config/opencode/plugin/` | copies `opencode-plugin/orch-status.js` |
| orch | `~/.herdr-orchestra/bin/` | copies files (PATH is not changed) |

If you only use Claude Code, you can skip the clone:

```sh
claude plugin marketplace add wlsdn020416/herdr-orchestra
claude plugin install herdr-orchestra@herdr-orchestra
```

The plugin skills appear as `herdr-orchestra:herdr-app` and `herdr-orchestra:orchestrate`. This route does not install `orch`; run the install script if you need it.

## Using orch

The orchestrator agent uses these commands, but you can also run them yourself in a Herdr terminal. Run them from the repository you are working on.

```sh
node ~/.herdr-orchestra/bin/orch.mjs doctor      # check the environment
node ~/.herdr-orchestra/bin/orch.mjs spawn opencode api-auth --worktree --model opencode/claude-sonnet-5-5 "Add token refresh to src/auth. Only change src/auth and tests/auth. Done when npm test passes."
node ~/.herdr-orchestra/bin/orch.mjs status
node ~/.herdr-orchestra/bin/orch.mjs wait any
node ~/.herdr-orchestra/bin/orch.mjs cleanup --all
```

| Command | What it does |
|---|---|
| `spawn <agent> <name> [options] <task>` | Starts a visible worker and gives it the first task plus the report rules. Options: `--worktree`, `--tier`, `--model`, `--branch`, `--tab`, `--hidden`, `--task-file`, `--allow-push`, `--readonly` |
| `status` | Workers, terminals, state, branches |
| `send <name> <text>` | Sends a message (presses Enter again if Codex misses it) |
| `read <name>` | Reads the worker's screen |
| `wait any\|all` | Waits for news or reports from child workers |
| `diff <name> [--full]` | Commits and changes on a worker's branch |
| `merge <name> [--check "<cmd>"]` | Merges a worker's branch (`--no-ff`), aborts on conflict, then runs the check |
| `models` | The model per agent and tier, and where to configure them |
| `cleanup <name...>\|--all` | Stops workers, removes worktrees without changes (branches are kept), closes the orch tab |
| `doctor` | Checks hc, the Herdr window, installed agents and approval settings |

State is stored in `.orchestra/state.json` in the repository. The folder is excluded from git automatically (`.git/info/exclude`).

In a worker worktree created with `--worktree`, `git push` is blocked by a `pre-push` hook used only by that worktree (needs git's `extensions.worktreeConfig`). Pass `--allow-push` to disable it; `git push --no-verify` can still bypass it. The project's other hooks (husky, lefthook, `.git/hooks`) still run.

Spawn review and research workers with `--readonly`: the task says not to modify files, and Claude workers get reading, searching, git inspection and `.orchestra/` writes pre-approved, so they do not stop at every command.

## Slash commands

Available when the plugin is installed in Claude Code:

| Command | What it does |
|---|---|
| `/herdr-orchestra:orchestrate <goal>` | Runs `orch doctor`, plans workers (agent, model, worktree), confirms the plan with you, then launches |
| `/herdr-orchestra:status` | Runs `orch status` and summarizes each worker in one line |
| `/herdr-orchestra:cleanup` | Shows `orch status`, asks before `orch cleanup --all`, then reports what was removed and which branches remain |

## Choosing models

The agent (the tool doing the work) and the model are chosen separately.

| Agent | Models available | `--model` example |
|---|---|---|
| OpenCode | Many providers: Claude, GPT, Gemini, DeepSeek, GLM and more (check with `opencode models`) | `opencode/claude-sonnet-5-5` |
| Codex | OpenAI models (other providers only if configured in Codex) | `gpt-6.2-sol` |
| Claude Code | Claude models | `sonnet` |

Which models you can actually use depends on your accounts and plans.

### Model tiers by task size (`--tier`)

Pick the model by task size with `orch spawn ... --tier small|medium|large`. An explicit `--model` wins over the tier. Run `orch models` to see the current mapping per agent and tier.

Config files are `~/.herdr-orchestra/config.json` (user) and `orch.config.json` at the repository root (repo); the repo setting wins.

```json
{ "tiers": { "opencode": { "small": "opencode/deepseek-v4.1-flash", "medium": "opencode/claude-sonnet-5-5", "large": "opencode/claude-opus-5-5" },
             "codex": { "large": { "model": "gpt-6.2-sol", "effort": "high" } } } }
```

Defaults: Claude uses haiku/sonnet/opus for small/medium/large, Codex uses reasoning effort low/medium/high, and OpenCode uses its own default until you configure it.

## Full access option (-FullAccess / --full-access)

Existing config files are backed up as `*.bak-<timestamp>`, then:

- Codex `~/.codex/config.toml`: `approval_policy = "never"`, `sandbox_mode = "danger-full-access"`
- OpenCode `~/.config/opencode/opencode.jsonc`: `"permission": "allow"` (OpenCode 1.x format)

Workers in this mode never ask before acting: they can edit any file and run `git push`. The scope you write in the task is the only limit. OpenCode 2.x uses a different format; change it by hand to `"permissions": [{ "action": "*", "resource": "*", "effect": "allow" }]`.

## Update

```sh
git pull
./install.sh                              # or .\install.ps1
claude plugin update herdr-orchestra@herdr-orchestra
```

Bump `version` in `plugin.json` so Claude Code recognizes the new version.

## Known behavior

- Codex: the first task passed at launch is submitted immediately, but messages sent later with `hc send` sometimes need a separate Enter (`hc keys <t> enter`).
- OpenCode: the install script copies `opencode-plugin/orch-status.js` to `~/.config/opencode/plugin/`. With the plugin, hc sees OpenCode as working/done/blocked, so `hc wait` and `orch wait all` work for OpenCode too. Restart OpenCode after installing.
- Sending a command to a shell pane with `hc send` adds an `<hc>` tag and it will not run. Start programs with `hc run`.
- On Windows, agents installed via npm (such as `opencode.cmd`) cannot take arguments containing newlines. `orch` finds the `.exe` the batch file runs and launches it directly.
- In a repository Codex does not trust yet, it stops at a folder-trust prompt. `orch spawn` prints a warning in that case.

Tested on: Windows 10, herdr-core (hc) 0.1.23, Codex 0.178, OpenCode 1.19.6, Node 26.

## Tests

```sh
node --test tests/
sh tests/install.test.sh
```

CI runs on GitHub Actions (ubuntu and windows).

## Sources

The skill content was written from scratch, based on the built-in manuals of the Herdr desktop app and herdr-core (both Apache License 2.0; `herdr-app --skill`, `hc --skill`) plus our own testing. For exact usage of your installed version, run those two commands.

## License

[MIT](LICENSE)
