#!/usr/bin/env node
// orch: helper for orchestrating coding agents in the Herdr desktop app (herdr-app + hc).
// No dependencies. Node 18+. Run `orch help` for usage.

import { ORCH_TAB, VERSION } from './lib/constants.mjs';
import { die } from './lib/util.mjs';
import { cmdCleanup, cmdDiff, cmdMerge, cmdRead, cmdReport, cmdSend, cmdStatus, cmdWait } from './lib/workers.mjs';
import { cmdTier, cmdModels } from './lib/tier.mjs';
import { cmdDoctor } from './lib/doctor.mjs';
import { cmdSpawn } from './lib/spawn.mjs';
import { cmdReview, REVIEW_LARGE_FROM } from './lib/review.mjs';

const HELP = `orch ${VERSION}: orchestrate coding agents in the Herdr desktop app

usage:
  orch spawn <agent> <name> [options] <task...>
      agent: claude | codex | opencode
      --tier small|medium|large
                         pick the model by task size (see orch models); --model wins
      --model <m>        model for that agent (opencode: provider/model)
      --worktree         new git worktree + branch orch/<name> beside the repo
                         (git push is blocked there unless --allow-push)
      --branch <b>       branch name for --worktree
      --cwd <dir>        working folder (default: current)
      --tab auto|here|new|<tab-id>
                         where the pane goes (auto/here: the caller's tab; new: tab "${ORCH_TAB}")
      --hidden           no pane (background worker)
      --orchestrator     start a sub-orchestrator for a large work stream: own worktree, own tab,
                         may run its own workers and merge them into its branch (one level only)
      --readonly         write only in the main repo's .orchestra/reports/
                         Claude uses tool permissions; Codex and OpenCode are advisory
      --require-enforced refuse advisory --readonly workers before launch
      --task-file <f>    read the task from a file
      --agent-arg <a>    extra argument for the agent (repeatable)
      --no-footer        do not append the report protocol
  orch report <name> <DONE|STUCK|QUESTION> <summary...> [--to <terminal>] [--body-file <file>]
                                  save a numbered report and notify the parent or --to terminal
  orch status [--brief] [--json] [--any]
                                  --brief: one line per worker with summary and short SHA
                                  workers and latest reports for this terminal, legacy and orphaned ones (--any: all)
  orch send <name> <text...>      message a worker (presses Enter again for Codex if needed)
  orch read <name> [--lines N]    screen and history of a worker
  orch wait done [<name>...] [--timeout S] [--json]
                                  recommended: wait for new reports (default: outstanding workers, 540s)
                                  messages still reach chat. Exit 2 on timeout, 3 for blocked/STUCK/QUESTION
  orch wait [any|all] [--timeout S]
                                  any: fresh news about your own workers or a message to you;
                                  all: until no child is working
  orch diff <name> [--full | --brief [--json]] [-- <path>...]
                                  --stat by default. --full or paths after -- show patches
                                  --brief or --json: committed file counts and head SHA
  orch review <range> [--agents a,b] [--tier small|medium|large] [--id <id>] [--focus "<text>"] [--hidden]
                                  independent reviews of A...B or A..B (default: claude,codex;
                                  tier medium under ${REVIEW_LARGE_FROM} changed lines, else large)
  orch review collect <id> [--json]
                                  group findings and write report.md
  orch review list                show reviews and available result files
  orch merge <name> [--check "<cmd>"]
                                  merge a worker's branch (--no-ff), abort on conflict, run a check
  orch cleanup <name...>|--all [--any] [--force] [--keep-worktree]
                                  --all covers this terminal and legacy workers
                                  --any includes workers owned by other terminals
                                  stop workers, remove clean worktrees, close the orch tab
  orch models                     model per agent and tier, and where to configure them
  orch tier                       effective table: agent, tier, model, effort and source (default, user, repo)
  orch tier set <agent> <tier> <model> [--effort low|medium|high|xhigh] [--repo] [--no-check]
                                  save a tier in ~/.herdr-orchestra/config.json (--repo: orch.config.json
                                  at the repo root). model none = the agent default; codex model - keeps
                                  the default model and sets only --effort. OpenCode ids are checked
                                  against opencode models (--no-check skips)
  orch tier unset <agent> <tier> [--repo]
                                  remove the entry from that config file
  orch doctor                     check hc, herdr-app, agents and approval settings
`;

const [cmd, ...argv] = process.argv.slice(2);
switch (cmd) {
  case 'spawn': cmdSpawn(argv); break;
  case 'report': cmdReport(argv); break;
  case 'status': cmdStatus(argv); break;
  case 'send': cmdSend(argv); break;
  case 'read': cmdRead(argv); break;
  case 'wait': cmdWait(argv); break;
  case 'cleanup': cmdCleanup(argv); break;
  case 'diff': cmdDiff(argv); break;
  case 'review': cmdReview(argv); break;
  case 'merge': cmdMerge(argv); break;
  case 'models': cmdModels(); break;
  case 'tier': cmdTier(argv); break;
  case 'doctor': cmdDoctor(); break;
  case 'version': case '--version': console.log(VERSION); break;
  case undefined: case 'help': case '--help': case '-h': process.stdout.write(HELP); break;
  default: die(`unknown command ${cmd}; see orch help`);
}
