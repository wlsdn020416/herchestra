import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { stripVTControlCharacters } from 'node:util';

import { CLI_COMMAND, AGENTS, NAME_RE, OPENCODE_HINT } from './constants.mjs';
import { die, me, parseArgs, readText, resolveProgram, run, runJson, sleep } from './util.mjs';
import { loadState, reportsDir, stateRoot, stripBom, updateState } from './state.mjs';
import { readJsonFile, resolveTier } from './config.mjs';
import { chooseTab } from './herdr.mjs';
import { ROLES, ROLE_AGENTS, readRole, roleLaunch } from './roles.mjs';

// ---------- commands ----------

function reportLines(name, cwd, orchestrator, review, worktree) {
  // Different streams may launch workers with the same name.
  const reports = reportsDir(cwd);
  const body = path.join(reports, `${name}-${process.pid}-body.md`);
  return [
    // statePath() uses the spawning process's checkout, even with --cwd.
    ...(worktree ? [`- Orchestrator checkout: "${stateRoot()}". Read .orchestra/ files referenced by the task there.`] : []),
    '- When done, run once from your working folder:',
    `  ${CLI_COMMAND} report ${name} DONE "<one-line summary>" --to ${orchestrator}`,
    '- Use STUCK with a reason if blocked. Keep single quotes out of the message.',
    review ? '- Report only the finding count in DONE. Keep the findings in your JSON file.'
      : `- For long results, write a file at "${body}" (create the reports folder if needed) and append --body-file "${body}" to the command.`,
    `- Only if the command fails, send the same outcome and summary directly: hc send ${orchestrator} '[${name}] DONE: <one-line summary>'`,
  ];
}

export function footer(name, cwd, orchestrator, review, worktree) {
  return [
    '',
    '---',
    `[orchestra] You are worker ${name}, started by terminal ${orchestrator}.`,
    `- Work only inside ${cwd} except for the report files below.`,
    '- Do not run git push, do not commit on main, do not start other agents or subagents.',
    ...reportLines(name, cwd, orchestrator, review, worktree),
  ].join('\n');
}

// A sub-orchestrator owns one work stream: it runs its own workers inside its worktree and
// merges them into its branch. One level only: it may not start sub-orchestrators.
function orchestratorFooter(name, cwd, branch, orchestrator) {
  return [
    '',
    '---',
    `[orchestra] You are sub-orchestrator ${name}, started by terminal ${orchestrator}. You own the work stream above.`,
    `- Work only inside ${cwd} (your worktree, branch ${branch}) except for the report files below.`,
    `- Use the orchestrate skill and the herchestra CLI from that folder: ${CLI_COMMAND} doctor, spawn, wait, diff, merge, cleanup.`,
    '- Follow its default flow: split your stream by file ownership into 2-4 workers (--worktree, --tier by size),',
    `  use ${CLI_COMMAND} review with two agents that did not build the code, then merge each worker into your branch with ${CLI_COMMAND} merge --check.`,
    '- Do not merge into main, do not run git push, do not spawn --orchestrator workers (one level only).',
    `- You cannot ask the user. For a decision you cannot make, run ${CLI_COMMAND} report ${name} QUESTION "<question>" --to ${orchestrator} and wait for the answer.`,
    `- When the stream is done, commit everything on ${branch} and run ${CLI_COMMAND} cleanup --all. Report workers, merges, checks and open issues.`,
    ...reportLines(name, cwd, orchestrator, false, true),
  ].join('\n');
}

// On Windows, npm installs agents as .cmd batch shims. A batch file cannot take an argument
// with a line break, and cmd.exe mangles quotes, %, &, | and friends. Resolve the shim to what
// it runs: a native .exe, or node + a .js entry point. Only if both fail, fall back to the shim
// with a flattened, sanitized task.
export const BATCH_TASK_LIMIT = 7000;
const flattenForBatch = task => task.split(/\r?\n/).map(s => s.trim()).filter(Boolean).join(' / ')
  .replace(/["%^&|<>]/g, ' ');
function sanitizeForBatch(task) {
  return flattenForBatch(task).slice(0, BATCH_TASK_LIMIT);
}

// Claude asks before shell commands. Always pre-allow the report command; --readonly also
// pre-allows reading, searching, git inspection, PR comments and writing reports.
// Claude Code on Windows runs shell commands through its PowerShell tool, elsewhere through Bash:
// allow the same command prefixes for both.
const shellRules = (cmds, suffix = ':*') => cmds.flatMap(c => [`Bash(${c}${suffix})`, `PowerShell(${c}${suffix})`]);
const CLAUDE_READONLY = ['Read', 'Grep', 'Glob',
  ...shellRules(['npm pack --dry-run --ignore-scripts'], ''),
  // Exclude git cat-file because --textconv and --filters can run configured external programs.
  ...shellRules(['git log', 'git diff', 'git show', 'git status', 'git ls-files', 'git ls-tree',
    'gh pr list', 'gh pr view', 'gh pr diff', 'gh pr checks', 'gh pr comment']),
  // A trailing space + wildcard after another wildcard requires an argument.
  ...shellRules(['gh pr review * --comment', 'gh pr review * --comment *'], '')];

// git diff/log/show write anywhere with --output: deny it, deny rules win over allow rules.
const CLAUDE_READONLY_DENY = shellRules(['git * --output *', 'git *--output=*',
  // git grep -O runs any program, also bundled (-nO<cmd>): deny git grep outright so it fails
  // at once instead of stopping at an approval prompt. Reviewers use the Grep tool.
  'git grep*',
  // Wildcards can span flags. Never grant another review action alongside --comment.
  'gh pr review* --approve*', 'gh pr review* -a*', 'gh pr review* --request-changes*', 'gh pr review* -r*',
  'gh pr comment* --delete-last*', 'gh pr comment* --edit-last*'], '');

function claudeReportRule(dir) {
  // Claude anchors / at the project and // at the filesystem root (//c/... on Windows).
  const absolute = dir.replace(/\\/g, '/').replace(/^([a-z]):/i, (_, drive) => '/' + drive.toLowerCase());
  return `Edit(/${absolute}/**)`;
}

// A sub-orchestrator runs herchestra, git, tests and merges unattended: it gets the tools a
// full-access Codex or OpenCode worker has.
const CLAUDE_ORCHESTRATOR = ['Bash', 'PowerShell', 'Read', 'Edit', 'Write', 'Glob', 'Grep', 'Skill'];

// preset: the args that apply a role preset (--agent / -p); they never change permissions.
function agentArgv(agent, model, effort, extra, task, readOnlyReports, role = 'worker', preset = []) {
  const { prefix, batch } = resolveProgram(agent);
  if (batch) task = sanitizeForBatch(task);
  switch (agent) {
    case 'claude': {
      const allowed = role === 'orchestrator' ? CLAUDE_ORCHESTRATOR : shellRules(['hc send', `${CLI_COMMAND} report`]);
      if (readOnlyReports) allowed.push(...CLAUDE_READONLY, claudeReportRule(readOnlyReports));
      return [...prefix, ...(model ? ['--model', model] : []), ...preset,
        ...(readOnlyReports ? ['--tools', 'Read,Grep,Glob,Edit,Write,Bash,PowerShell'] : []),
        '--allowedTools', allowed.join(','),
        ...(readOnlyReports ? ['--disallowedTools', CLAUDE_READONLY_DENY.join(',')] : []),
        // End the variadic allowlist before any extra arguments can become permissions.
        ...(readOnlyReports ? ['--permission-mode', 'default'] : []), ...extra, '--', task];
    }
    case 'codex': return [...prefix, '--no-daemon', ...preset, ...(model ? ['-m', model] : []),
      ...(effort ? ['-c', `model_reasoning_effort="${effort}"`] : []), ...extra, task];
    // One token: a task that starts with '-' (for example a '---' front matter) must not parse as an option.
    case 'opencode': return [...prefix, ...(model ? ['-m', model] : []), ...extra, `--prompt=${task}`];
    default: die(`unknown agent ${agent} (use ${AGENTS.join(', ')})`);
  }
}

// Block `git push` from a worker worktree with a pre-push hook that only that worktree uses
// (per-worktree core.hooksPath, needs extensions.worktreeConfig). The other hook names are
// wrappers that run the project's own hooks (husky, lefthook, .git/hooks), so lint and
// commit-msg checks still run. `git push --no-verify` can still bypass the guard.
// Returns true when the guard is really in place.
const CHAINED_HOOKS = ['applypatch-msg', 'pre-applypatch', 'post-applypatch', 'pre-commit', 'pre-merge-commit',
  'prepare-commit-msg', 'commit-msg', 'post-commit', 'pre-rebase', 'post-checkout', 'post-merge',
  'post-rewrite', 'reference-transaction', 'push-to-checkout'];

function blockPush(repo, wtPath) {
  const hooks = path.join(stateRoot(repo), '.orchestra', 'hooks');
  fs.mkdirSync(hooks, { recursive: true });
  const configured = run('git', ['-C', repo, 'config', '--get', 'core.hooksPath'], { allowFail: true }).out;
  const common = run('git', ['-C', repo, 'rev-parse', '--git-common-dir'], { allowFail: true }).out;
  const original = (configured || path.resolve(repo, common || '.git', 'hooks')).replace(/\\/g, '/');
  const write = (n, body) => {
    const p = path.join(hooks, n);
    fs.writeFileSync(p, body);
    try { fs.chmodSync(p, 0o755); } catch { /* windows */ }
  };
  write('pre-push', '#!/bin/sh\necho "herchestra: git push is blocked in worker worktrees (spawn with --allow-push to permit)" >&2\nexit 1\n');
  for (const n of CHAINED_HOOKS) {
    write(n, `#!/bin/sh\n# herchestra: run the project's own ${n} hook\nh='${(original + '/' + n).replace(/'/g, "'\\''")}'\nif [ -x "$h" ]; then exec "$h" "$@"; fi\nexit 0\n`);
  }
  run('git', ['-C', repo, 'config', 'extensions.worktreeConfig', 'true'], { allowFail: true });
  run('git', ['-C', wtPath, 'config', '--worktree', 'core.hooksPath', hooks.replace(/\\/g, '/')], { allowFail: true });
  const got = run('git', ['-C', wtPath, 'config', '--get', 'core.hooksPath'], { allowFail: true }).out;
  return got.replace(/\\/g, '/') === hooks.replace(/\\/g, '/');
}

function codexTrusted(repo) {
  const cfg = (readText(path.join(os.homedir(), '.codex', 'config.toml')) || '').toLowerCase().replace(/\\\\/g, '\\');
  const variants = [repo, repo.replace(/\//g, '\\'), repo.replace(/\\/g, '/')].map(p => p.toLowerCase());
  return variants.some(p => cfg.includes(`'${p}'`) || cfg.includes(`"${p}"`));
}

// OpenCode renders "Build · <model name> <provider name> · <variant>" below the
// input. Only inspect that row: the prompt itself can quote the requested id.
function opencodeModelLabel(screen) {
  const lines = stripVTControlCharacters(screen).split(/\r?\n/).slice(-8).reverse();
  for (const line of lines) {
    const row = line.match(/^[\s┃│▌]*(?:Build|Plan)(?: auto)?\s+·\s+([^·┃│]+)/i);
    if (!row) continue;
    const label = row[1].trim().split(/\s{2,}/)[0];
    if (label && !label.startsWith('No provider selected')) return label;
  }
}

export function checkOpencodeModel(screen, requested) {
  const label = opencodeModelLabel(screen);
  if (!label) return { modelCheck: 'unconfirmed' };
  const compact = s => s.toLowerCase().replace(/[\s._-]/g, '');
  const slash = requested.indexOf('/');
  const id = requested.slice(slash + 1);
  const provider = slash < 0 ? '' : requested.slice(0, slash);
  const expected = [requested, id, id + ' ' + provider].map(compact);
  return expected.includes(compact(label)) ? { modelCheck: 'match' }
    : { modelCheck: 'mismatch', modelShown: label };
}

// A worker can be cleaned up or replaced while hc reads the screen.
export function saveModelCheck(name, worker, check, { persist = true } = {}) {
  const unchanged = result => worker.modelCheck === result.modelCheck && worker.modelShown === result.modelShown;
  if (check.modelCheck === 'unconfirmed' || unchanged(check)) return;
  function apply(target, result) {
    target.modelCheck = result.modelCheck;
    if (result.modelCheck === 'mismatch') target.modelShown = result.modelShown;
    else delete target.modelShown;
  }
  if (!persist) return apply(worker, check);
  try {
    updateState(s => {
      const current = s.workers[name];
      if (!current || current.terminal !== worker.terminal || current.started !== worker.started || current.owner !== worker.owner || current.model !== worker.model) return;
      // Preserve a newer observation made while this screen was being read.
      if (unchanged(current) || check.modelCheck === 'match') apply(current, check);
      apply(worker, current);
    }, { bestEffort: true });
  } catch (e) {
    // Show the observation even if the optional state write fails.
    apply(worker, check);
    return `could not save opencode model check for ${name}: ${e.message}`;
  }
}

function pollOpencodeModel(terminal, requested) {
  const deadline = performance.now() + 3000;
  const poll = Math.min(Number(process.env.ORCH_TEST_POLL_MS) || 400, 400);
  let result = { modelCheck: 'unconfirmed' };
  for (let attempt = 0; attempt < 6; attempt++) {
    sleep(poll);
    const timeout = Math.ceil(deadline - performance.now());
    if (timeout <= 0) break;
    const screen = run('hc', ['read', terminal], { allowFail: true, timeout, killSignal: 'SIGKILL' });
    if (!screen.ok) return result.modelCheck === 'mismatch' ? result : null;
    const check = checkOpencodeModel(screen.out, requested);
    if (check.modelCheck === 'unconfirmed') continue;
    if (check.modelCheck === 'match') return check;
    // Give the TUI a second frame to replace its startup default.
    if (check.modelShown === result.modelShown) break;
    result = check;
  }
  return result;
}

export function cmdSpawn(argv) {
  const a = parseArgs(argv, {
    flags: ['worktree', 'takeover', 'hidden', 'no-footer', 'allow-push', 'readonly', 'require-enforced', 'orchestrator'],
    opts: ['model', 'tier', 'cwd', 'tab', 'task-file', 'branch', 'role'],
    multi: ['agent-arg'],
    stopAfter: 2,
  });
  const plan = prepareSpawn(a);
  try { console.log(JSON.stringify(spawnWorker(plan), null, 2)); }
  catch (e) { die(e.message); }
}

// Exact comparison of resolved real paths (no case folding: case-sensitive volumes exist).
const realPath = x => { try { return fs.realpathSync.native(x); } catch { return path.resolve(x); } };
const samePathAs = (x, y) => !!x && !!y && realPath(x) === realPath(y);
export const isFinishedStatus = t => t.state !== 'live' || ['done', 'idle'].includes(t.status);

// --cwd points into another worker's worktree: validate the takeover, fail closed. Nothing is
// changed here; spawnWorker moves the record under the state lock.
function planTakeover(a, name, cwd) {
  if (!a.cwd) return null;
  const state = loadState();
  const from = Object.keys(state.workers).find(n => n !== name && state.workers[n].worktree
    && samePathAs(state.workers[n].worktree.path, cwd));
  if (!from) {
    if (a.takeover) die(`--takeover: no worker has the worktree ${cwd}`);
    return null;
  }
  if (a.worktree) die('--cwd into another worker\'s worktree cannot be combined with --worktree');
  const old = state.workers[from];
  if (old.role === 'orchestrator') die(`${from} is a sub-orchestrator: its worktree cannot be taken over`);
  const ls = runJson('hc', ['ls', '--json', '--all'], { allowFail: true });
  if (!Array.isArray(ls?.terminals)) die(`cannot take over ${from}: hc ls failed, so its terminal state is unknown`);
  const ownerT = old.owner ? ls.terminals.find(x => x.address === old.owner) : null;
  if (old.owner && old.owner !== me() && ownerT && ownerT.state === 'live') {
    die(`${from} is owned by live terminal ${old.owner}: only its owner can take over its worktree`);
  }
  if (!old.terminal) die(`cannot take over ${from}: it has no terminal (still starting or launch-unknown); check hc ls and run cleanup ${from} first`);
  const t = ls.terminals.find(x => x.address === old.terminal);
  if (t && !isFinishedStatus(t) && !a.takeover) {
    die(`${from} is still running in ${cwd}: pass --takeover to stop ${from} and take over its worktree`);
  }
  const head = run('git', ['-C', old.worktree.path, 'symbolic-ref', '-q', 'HEAD'], { allowFail: true });
  if (!head.ok || head.out !== `refs/heads/${old.worktree.branch}`) {
    die(`${old.worktree.path} is on ${head.ok ? head.out.replace(/^refs\/heads\//, '') : 'a detached or unreadable HEAD'}, but ${from} recorded ${old.worktree.branch}: switch back to ${old.worktree.branch}, or merge it yourself`);
  }
  const ref = run('git', ['-C', old.worktree.path, 'rev-parse', '--verify', '--quiet', `refs/heads/${old.worktree.branch}^{commit}`], { allowFail: true });
  if (!ref.ok) die(`branch ${old.worktree.branch} recorded by ${from} does not resolve to a commit: nothing was changed`);
  return { from, worktree: old.worktree, terminal: old.terminal, close: t ? old.terminal : null };
}

export function prepareSpawn(a, review) {
  const [agent, name, ...rest] = a._;
  if (!agent || !name) die('usage: herchestra spawn <agent> <name> [options] <task...>');
  if (!AGENTS.includes(agent)) die(`unknown agent ${agent} (use ${AGENTS.join(', ')})`);
  // Role preset: explicit --role, or implied by --orchestrator for the agents that support presets.
  if (a.role !== undefined) {
    if (!ROLES.includes(a.role)) die(`unknown role ${a.role} (use ${ROLES.join(', ')}; see ${CLI_COMMAND} roles)`);
    if (!ROLE_AGENTS.includes(agent)) die(`role presets support ${ROLE_AGENTS.join(' and ')} for now; ${agent} cannot take --role`, 2);
  }
  const preset = a.role ?? (a.orchestrator && ROLE_AGENTS.includes(agent) ? 'orchestrator' : null);
  // Read-only roles (reviewer, researcher, security) always run with --readonly.
  if (preset && readRole(preset).readonly) {
    if (a.orchestrator) die(`--role ${preset} is read-only and cannot be used with --orchestrator`);
    a.readonly = true;
  }
  if (preset && a['agent-arg']?.some(arg => agent === 'claude'
    ? /^--(agent|append-system-prompt(-file)?|system-prompt(-file)?)(=|$)/.test(arg)
    : /^(-p|--profile)(=|$)/.test(arg))) {
    die(`--role sets the ${agent} ${agent === 'claude' ? 'agent and system prompt' : 'profile'}; drop that --agent-arg`);
  }
  // Codex workspace-write with -C reports blocks hc's Windows named pipe.
  // Keep reporting available until the sandbox can reliably reach hc.
  const readonly = !a.readonly ? false : agent === 'claude' ? 'enforced' : 'advisory';
  if (a['require-enforced'] && !readonly) die('--require-enforced needs --readonly');
  if (a['require-enforced'] && readonly === 'advisory') die(`${agent} --readonly is advisory; cannot satisfy --require-enforced`);
  if (readonly === 'enforced' && a['agent-arg']?.some(arg =>
    /^--(tools|allowed-?tools|permission-mode|dangerously-skip-permissions|settings)(=|$)/i.test(arg))) {
    die('--agent-arg cannot override Claude permissions with --readonly');
  }
  if (!NAME_RE.test(name)) die('name must be 1-32 of a-z 0-9 - _ and start with a letter or digit');
  const orchestrator = me();

  let task = a['task-file'] ? stripBom(fs.readFileSync(a['task-file'], 'utf8')) : rest.join(' ');
  if (!task.trim()) die('give a task: herchestra spawn <agent> <name> <task...> or --task-file <file>');
  const launch = preset ? roleLaunch(agent, preset) : null;

  // everything that can fail cheaply happens before anything is created
  let model = a.model || null; // explicit --model wins over --tier
  let effort = null;
  let tierWarning = null;
  if (a.tier !== undefined) {
    const t = resolveTier(agent, a.tier);
    if (!model) model = t.model;
    effort = t.effort;
    if (agent === 'opencode' && !model) tierWarning = OPENCODE_HINT;
  }
  const cwd = path.resolve(a.cwd || process.cwd());
  // set when this checkout belongs to a sub-orchestrator (written by its parent)
  const parentInfo = readJsonFile(path.join(stateRoot(cwd), '.orchestra', 'parent.json'));
  const role = a.orchestrator ? 'orchestrator' : 'worker';
  if (a.orchestrator) {
    if (parentInfo) die('this is a sub-orchestrator\'s worktree: sub-orchestrators cannot start sub-orchestrators (one level only)');
    if (a.readonly) die('--orchestrator and --readonly do not go together');
    a.worktree = true; // a work stream always gets its own branch
  }
  let plan = null;
  if (a.worktree) {
    const root = run('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { allowFail: true });
    if (!root.ok) die(`--worktree needs a git repository: ${cwd}`);
    const repo = path.resolve(root.out);
    const branch = a.branch || `orch/${name}`;
    const wtPath = path.join(path.dirname(repo), `${path.basename(repo)}-wt-${name}`);
    if (fs.existsSync(wtPath)) die(`worktree path already exists: ${wtPath}`);
    if (run('git', ['-C', repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${branch}`], { allowFail: true }).ok) {
      die(`branch ${branch} already exists (kept from an earlier worker?): delete it if merged (git branch -d ${branch}), or pass --branch <other>`);
    }
    const base = run('git', ['-C', repo, 'rev-parse', '--abbrev-ref', 'HEAD'], { allowFail: true }).out || 'HEAD';
    const baseSha = run('git', ['-C', repo, 'rev-parse', '--verify', 'HEAD']).out;
    plan = { path: wtPath, branch, repo, base, baseSha };
  }

  const takeover = a.orchestrator ? null : planTakeover(a, name, cwd);
  return { a, agent, name, task, orchestrator, model, effort, cwd, parentInfo, role, plan, takeover, review, readonly, tierWarning,
    preset, presetArgs: launch?.args || [], presetWarning: launch?.warning || null, presetPrepend: launch?.prepend || null,
    reports: reportsDir(cwd) };
}

// A lost hc run reply is not proof that the terminal never started.
function checkLaunch(name, wt, cwd) {
  const ls = runJson('hc', ['ls', '--json', '--all'], { allowFail: true });
  if (!Array.isArray(ls?.terminals)) return { unknown: 'could not list terminals' };
  const named = ls.terminals.filter(t => t?.name === name);
  // A name alone can belong to another stream's worker: also require our terminal as the
  // parent and the planned cwd. A name-only match stays unknown, never adopted.
  const fold = s => (process.platform === 'win32' || process.platform === 'darwin' ? s.toLowerCase() : s);
  const samePath = (x, y) => !!x && !!y && fold(path.resolve(x)) === fold(path.resolve(y));
  const matches = named.filter(t => t.parent === process.env.HC_TERMINAL_ID && samePath(t.cwd, cwd));
  if (named.length && !matches.length) return { unknown: 'a terminal with this name exists but was not started by this launch' };
  const terminal = matches.find(t => t.state === 'live') || matches.find(t => t.state === 'finished');
  if (terminal?.address) return { address: terminal.address };
  if (matches.length) return { unknown: 'could not identify the terminal' };
  if (wt) {
    const git = (...args) => run('git', ['-C', wt.path, ...args], { allowFail: true });
    const tips = git('rev-parse', 'HEAD', `refs/heads/${wt.branch}`);
    const status = git('status', '--porcelain', '--untracked-files=all');
    if (!tips.ok || !status.ok) return { unknown: 'could not inspect the worktree' };
    if (tips.out.split(/\r?\n/).some(sha => sha !== wt.baseSha) || status.out) {
      return { unknown: 'worktree has commits or uncommitted changes' };
    }
  }
  return {};
}

export function spawnWorker({ a, agent, name, task, orchestrator, model, effort, cwd, parentInfo, role, plan, takeover = null, review, readonly, tierWarning,
  preset = null, presetArgs = [], presetWarning = null, presetPrepend = null, reports }) {
  // reserve the name under the state lock (parallel spawns)
  // A takeover moves the worktree record here, in the same lock that reserves the name:
  // re-check that the old worker still owns it and that nobody else got there first.
  const taken = updateState(s => {
    if (s.workers[name]) return 'exists';
    let moved = null;
    if (takeover) {
      const old = s.workers[takeover.from];
      const same = x => x && x.worktree && samePathAs(x.worktree.path, takeover.worktree.path);
      const owners = Object.keys(s.workers).filter(n => same(s.workers[n]));
      if (!old || owners.length !== 1 || owners[0] !== takeover.from || old.terminal !== takeover.terminal) return 'moved';
      moved = old.worktree;
      old.worktree = null;
    }
    s.workers[name] = { agent, owner: orchestrator, reserved: true, worktree: moved || plan, ...(takeover && { takenOverFrom: takeover.from }), readonly, started: new Date().toISOString() };
    return false;
  });
  if (taken === 'exists') throw new Error(`worker ${name} already exists; pick another name or run ${CLI_COMMAND} cleanup ${name}`);
  if (taken === 'moved') throw new Error(`cannot take over ${takeover.from}: its worktree changed hands or its record changed since the check; nothing was changed`);

  let wt = takeover?.worktree ? { ...takeover.worktree } : null; // owned by the earlier worker: never created or removed here
  let createdTab = null;
  let worktreeTried = false;
  const saveWorker = record => updateState(s => {
    if (record) s.workers[name] = record;
    else {
      delete s.workers[name];
      // give the worktree back to the worker it was taken from
      const old = takeover && s.workers[takeover.from];
      if (old && !old.worktree) old.worktree = takeover.worktree;
    }
    if (createdTab) s.tabs[createdTab.tab] = createdTab.info;
  });
  const fail = (msg, uncertainRecord = null) => {
    if (uncertainRecord) {
      saveWorker({ ...uncertainRecord, status: 'launch-unknown' });
      const check = wt ? ` and git -C "${wt.path}" status (branch ${wt.branch})` : '';
      const error = new Error(`${msg}. Kept ${name} as launch-unknown. Check hc ls --json --all${check} before cleanup.`);
      error.launchUnknown = true;
      throw error;
    }
    if (plan && worktreeTried) { // the branch did not exist before (checked above), so it is ours
      if (fs.existsSync(plan.path)) run('git', ['-C', plan.repo, 'worktree', 'remove', '--force', plan.path], { allowFail: true });
      run('git', ['-C', plan.repo, 'worktree', 'prune'], { allowFail: true });
      run('git', ['-C', plan.repo, 'branch', '-D', plan.branch], { allowFail: true });
    }
    saveWorker(null);
    throw new Error(msg);
  };

  let place = { tab: null };
  if (!a.hidden) {
    const l = runJson('herdr-app', ['ls'], { allowFail: true });
    if (!l && !a.orchestrator && (!a.tab || a.tab === 'auto')) {
      place = { tab: null, warning: 'Herdr window not reachable; started hidden' };
    } else {
      if (!l) fail('herdr-app ls failed: is the Herdr window open? (or use --hidden)');
      const tabs = {};
      const tabOpts = a.orchestrator ? { tabName: name, forceNew: !a.tab || a.tab === 'auto' || a.tab === 'new' }
        : {};
      try { place = chooseTab(a.tab || 'auto', cwd, { tabs }, l, tabOpts); }
      catch (e) { fail(String(e.message || e)); }
      const id = Object.keys(tabs)[0];
      if (id) createdTab = { tab: id, info: tabs[id] };
    }
  }

  if (plan) {
    worktreeTried = true;
    const r = run('git', ['-C', plan.repo, 'worktree', 'add', '-b', plan.branch, plan.path, plan.baseSha], { allowFail: true });
    if (!r.ok) fail(`git worktree add failed: ${r.err || r.out}`);
    wt = { ...plan, pushBlocked: false };
    cwd = wt.path;
    if (!a['allow-push']) {
      try { wt.pushBlocked = blockPush(wt.repo, wt.path); }
      catch (e) { fail(`could not install the push guard: ${e.message}`); }
    }
    if (a.orchestrator) {
      try {
        fs.mkdirSync(path.join(wt.path, '.orchestra'), { recursive: true });
        fs.writeFileSync(path.join(wt.path, '.orchestra', 'parent.json'),
          JSON.stringify({ name, parentTerminal: orchestrator, parentRepo: wt.repo, branch: wt.branch }, null, 2) + '\n');
      } catch (e) { fail(`could not mark the sub-orchestrator worktree: ${e.message}`); }
    }
  }

  try { fs.mkdirSync(reports, { recursive: true }); }
  catch (e) { fail(`could not prepare reports directory: ${e.message}`); }
  let tail = '';
  if (!a['no-footer']) {
    tail += '\n' + (a.orchestrator ? orchestratorFooter(name, cwd, wt.branch, orchestrator) : footer(name, cwd, orchestrator, review, a.worktree || !!takeover?.worktree));
  }
  if (readonly) tail += `\n- Read-only task: write only under ${reports}. This overrides any other output location in this task.`;
  if (readonly === 'enforced' && agent === 'claude') {
    tail += '\n- Search and read with Read, Grep and Glob (git grep is denied; use the Grep tool). Create and update files with the Write/Edit tools only, never the shell (including heredocs and redirection).';
    tail += '\n- Run only these pre-approved shell commands, one at a time without pipes: git log/diff/show/status/ls-files/ls-tree, npm pack --dry-run --ignore-scripts, gh pr list/view/diff/checks/comment, gh pr review <n> --comment and the reporting commands.';
  }
  // A role text prepended to the task (Codex without its profile) is long: put the read-only
  // boundary and the report instructions first so a shortened task still carries them.
  if (presetPrepend) {
    const head = tail.replace(/^\s*(---\n)?/, '').trim();
    task = `${head ? `${head}\n---\n\n` : ''}${presetPrepend}\n---\n\n${task}`;
  } else {
    task += tail;
  }

  // Codex stops at a "Trust this folder?" dialog for repositories it has not trusted yet.
  // Do not answer it for the user: warn so the orchestrator can ask.
  const warnings = [];
  if (place.warning) warnings.push(`${place.warning}, view it with ${CLI_COMMAND} read ${name}`);
  if (tierWarning) warnings.push(tierWarning);
  if (presetWarning) warnings.push(presetWarning);
  if (resolveProgram(agent).batch) {
    const length = flattenForBatch(task).length;
    if (length > BATCH_TASK_LIMIT) {
      warnings.push(`${agent} runs through a batch shim herchestra cannot unwrap: the task is ${length} characters on one line and only the first ${BATCH_TASK_LIMIT} reach the agent. Shorten the task or point it at a file.`);
    }
  }
  const trustRoot = wt ? wt.repo : stateRoot(cwd);
  if (agent === 'codex' && !codexTrusted(trustRoot)) {
    warnings.push(`codex has not trusted ${trustRoot}: it will stop at a trust dialog. Ask the user, then answer in its pane (${CLI_COMMAND} read ${name}).`);
  }
  if (plan && wt && !a['allow-push'] && !wt.pushBlocked) {
    warnings.push('could not install the push guard (needs git 2.20+ with extensions.worktreeConfig): pushes are NOT blocked in this worktree');
  }

  // Launch preparation passed: now stop the old worker, and confirm it is gone before B starts.
  if (takeover?.close) {
    let after;
    try {
      run('hc', ['kill', takeover.close], { allowFail: true });
      run('hc', ['rm', takeover.close], { allowFail: true });
      after = runJson('hc', ['ls', '--json', '--all'], { allowFail: true });
    } catch (e) { fail(`could not stop ${takeover.from}: ${e.message}; ${name} was not started`); }
    if (!Array.isArray(after?.terminals)) fail(`could not confirm that ${takeover.from} stopped (hc ls failed); ${name} was not started`);
    const still = after.terminals.find(x => x.address === takeover.close);
    if (still && still.state === 'live') fail(`${takeover.from} (${takeover.close}) is still live after hc kill; ${name} was not started`);
  }

  const args = ['run', '--bg', '--json', '--name', name, '--cwd', cwd];
  if (place.tab !== null) args.push('--label', `herdr.space=${place.space}`, '--label', `herdr.tab=${place.tab}`);
  try { args.push(...agentArgv(agent, model, effort, a['agent-arg'] || [], task, readonly && reports, role, presetArgs)); }
  catch (e) { fail(`could not build the ${agent} command: ${e.message}`); }

  const record = {
    owner: orchestrator,
    agent, role, ...(preset && { preset }), model, tier: a.tier || null, effort, readonly, terminal: null, cwd,
    worktree: wt, ...(takeover?.from && { takenOverFrom: takeover.from }), tab: place.tab, started: new Date().toISOString(),
    ...(review && { review }),
  };
  let raw;
  try { raw = run('hc', args, { allowFail: true }); }
  catch (e) { fail(`hc run could not be called: ${e.message}`); }
  let res = null;
  try { res = JSON.parse(raw.out); } catch { /* check the terminal list below */ }
  if (raw.ok && typeof res?.address === 'string' && res.address.trim()) {
    record.terminal = res.address;
  } else {
    const msg = `hc run failed: ${raw.err || raw.out || 'missing terminal address'}`;
    const notStarted = /^(?:hc: )?(?:not started|nothing was started|failed to start|could not start)(?:[.:]|$)/i;
    if (raw.code && !raw.out && notStarted.test(raw.err)) fail(msg);
    const launch = checkLaunch(name, wt, cwd);
    if (launch.unknown) fail(`${msg}. ${launch.unknown}`, record);
    if (!launch.address) {
      // Guard against writes racing the inspection. Never force-remove a possibly running worker.
      if (wt && plan) {
        const remove = run('git', ['-C', wt.repo, 'worktree', 'remove', wt.path], { allowFail: true });
        if (!remove.ok) fail(`${msg}. ${remove.err}`, record);
        worktreeTried = false;
        const drop = run('git', ['-C', wt.repo, 'update-ref', '-d', `refs/heads/${wt.branch}`, wt.baseSha], { allowFail: true });
        if (!drop.ok) fail(`${msg}. ${drop.err}`, record);
      }
      fail(msg);
    }
    record.terminal = launch.address;
    warnings.push(`${msg}. Recovered ${name} from hc ls as ${launch.address}`);
  }
  if (agent === 'opencode' && model) record.modelCheck = 'unconfirmed';
  saveWorker(record);
  if (record.modelCheck === 'unconfirmed') {
    let check;
    try { check = pollOpencodeModel(record.terminal, model); }
    catch { /* Treat a thrown read error like a failed hc read. */ }
    if (check) {
      const warning = saveModelCheck(name, record, check);
      if (warning) warnings.push(warning);
    }
    if (record.modelCheck === 'mismatch') warnings.push(`opencode shows model ${record.modelShown}, requested ${model}`);
    else if (!check) warnings.push(`could not read opencode screen to check model, requested ${model}; check with herchestra status`);
    else if (record.modelCheck === 'unconfirmed') warnings.push(`opencode model not confirmed yet (TUI label not shown in 3s), requested ${model}; check with herchestra status`);
  }
  return { name, ...record, ...(takeover?.from ? { takeover: takeover.from } : {}), ...(warnings.length ? { warning: warnings.join(' | ') } : {}) };
}

