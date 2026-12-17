import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { stripVTControlCharacters } from 'node:util';

import { AGENTS, NAME_RE, OPENCODE_HINT } from './constants.mjs';
import { die, me, parseArgs, readText, resolveProgram, run, runJson, sleep } from './util.mjs';
import { reportsDir, stateRoot, stripBom, updateState } from './state.mjs';
import { readJsonFile, resolveTier } from './config.mjs';
import { chooseTab } from './herdr.mjs';

// ---------- commands ----------

// argv[1] may be an npm bin symlink or wrapper instead of the installed entry point.
const orchPath = fileURLToPath(new URL('../orch.mjs', import.meta.url));
function orchCommand() { return `node "${orchPath}"`; }

function reportLines(name, cwd, orchestrator, review, worktree) {
  // Different streams may launch workers with the same name.
  const reports = reportsDir(cwd);
  const body = path.join(reports, `${name}-${process.pid}-body.md`);
  return [
    // statePath() uses the spawning process's checkout, even with --cwd.
    ...(worktree ? [`- Orchestrator checkout: "${stateRoot()}". Read .orchestra/ files referenced by the task there.`] : []),
    '- When done, run once from your working folder:',
    `  ${orchCommand()} report ${name} DONE "<one-line summary>" --to ${orchestrator}`,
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
    `- Use the orchestrate skill and the orch CLI from that folder: ${orchCommand()} doctor, spawn, wait, diff, merge, cleanup.`,
    '- Follow its default flow: split your stream by file ownership into 2-4 workers (--worktree, --tier by size),',
    '  use orch review with two agents that did not build the code, then merge each worker into your branch with orch merge --check.',
    '- Do not merge into main, do not run git push, do not spawn --orchestrator workers (one level only).',
    `- You cannot ask the user. For a decision you cannot make, run ${orchCommand()} report ${name} QUESTION "<question>" --to ${orchestrator} and wait for the answer.`,
    `- When the stream is done, commit everything on ${branch} and run orch cleanup --all. Report workers, merges, checks and open issues.`,
    ...reportLines(name, cwd, orchestrator, false, true),
  ].join('\n');
}

// On Windows, npm installs agents as .cmd batch shims. A batch file cannot take an argument
// with a line break, and cmd.exe mangles quotes, %, &, | and friends. Resolve the shim to what
// it runs: a native .exe, or node + a .js entry point. Only if both fail, fall back to the shim
// with a flattened, sanitized task.
function sanitizeForBatch(task) {
  return task.split(/\r?\n/).map(s => s.trim()).filter(Boolean).join(' / ')
    .replace(/["%^&|<>]/g, ' ').slice(0, 7000);
}

// Claude asks before shell commands. Always pre-allow the report command; --readonly also
// pre-allows reading, searching, git inspection, PR comments and writing reports.
// Claude Code on Windows runs shell commands through its PowerShell tool, elsewhere through Bash:
// allow the same command prefixes for both.
const shellRules = (cmds, suffix = ':*') => cmds.flatMap(c => [`Bash(${c}${suffix})`, `PowerShell(${c}${suffix})`]);
const CLAUDE_READONLY = ['Read', 'Grep', 'Glob',
  ...shellRules(['npm pack --dry-run --ignore-scripts'], ''),
  ...shellRules(['git log', 'git diff', 'git show', 'git status', 'git ls-files',
    'gh pr list', 'gh pr view', 'gh pr diff', 'gh pr checks', 'gh pr comment']),
  // A trailing space + wildcard after another wildcard requires an argument.
  ...shellRules(['gh pr review * --comment', 'gh pr review * --comment *'], '')];

// git diff/log/show write anywhere with --output: deny it, deny rules win over allow rules.
const CLAUDE_READONLY_DENY = shellRules(['git * --output *', 'git *--output=*',
  // Wildcards can span flags. Never grant another review action alongside --comment.
  'gh pr review* --approve*', 'gh pr review* -a*', 'gh pr review* --request-changes*', 'gh pr review* -r*',
  'gh pr comment* --delete-last*', 'gh pr comment* --edit-last*'], '');

// Explicit refspecs can rewrite local branches, as can configured ones even on bare git fetch.
function canFetch(cwd) {
  const config = run('git', ['config', '--null', '--get-regexp', '^remote[.].*[.]fetch$'], { cwd, allowFail: true });
  if (!config.ok) return config.code === 1 && !config.err; // No matching settings.
  return config.out.split('\0').every(entry => {
    const spec = entry.slice(entry.indexOf('\n') + 1);
    return !spec.includes(':') || /^[^:]*:refs\/remotes\//.test(spec);
  });
}

function claudeReportRule(dir) {
  // Claude anchors / at the project and // at the filesystem root (//c/... on Windows).
  const absolute = dir.replace(/\\/g, '/').replace(/^([a-z]):/i, (_, drive) => '/' + drive.toLowerCase());
  return `Edit(/${absolute}/**)`;
}

// A sub-orchestrator runs orch, git, tests and merges unattended: it gets the tools a
// full-access Codex or OpenCode worker has.
const CLAUDE_ORCHESTRATOR = ['Bash', 'PowerShell', 'Read', 'Edit', 'Write', 'Glob', 'Grep', 'Skill'];

function agentArgv(agent, model, effort, extra, task, readOnlyReports, role = 'worker', allowFetch = false) {
  const { prefix, batch } = resolveProgram(agent);
  if (batch) task = sanitizeForBatch(task);
  switch (agent) {
    case 'claude': {
      const allowed = role === 'orchestrator' ? CLAUDE_ORCHESTRATOR : shellRules(['hc send', `${orchCommand()} report`]);
      if (readOnlyReports) allowed.push(...CLAUDE_READONLY, claudeReportRule(readOnlyReports));
      if (allowFetch) allowed.push(...shellRules(['git fetch'], ''));
      return [...prefix, ...(model ? ['--model', model] : []),
        ...(readOnlyReports ? ['--tools', 'Read,Grep,Glob,Edit,Write,Bash,PowerShell'] : []),
        '--allowedTools', allowed.join(','),
        ...(readOnlyReports ? ['--disallowedTools', CLAUDE_READONLY_DENY.join(',')] : []),
        // End the variadic allowlist before any extra arguments can become permissions.
        ...(readOnlyReports ? ['--permission-mode', 'default'] : []), ...extra, '--', task];
    }
    case 'codex': return [...prefix, '--no-daemon', ...(model ? ['-m', model] : []),
      ...(effort ? ['-c', `model_reasoning_effort="${effort}"`] : []), ...extra, task];
    case 'opencode': return [...prefix, ...(model ? ['-m', model] : []), ...extra, '--prompt', task];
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
  write('pre-push', '#!/bin/sh\necho "orch: git push is blocked in worker worktrees (spawn with --allow-push to permit)" >&2\nexit 1\n');
  for (const n of CHAINED_HOOKS) {
    write(n, `#!/bin/sh\n# orch: run the project's own ${n} hook\nh='${(original + '/' + n).replace(/'/g, "'\\''")}'\nif [ -x "$h" ]; then exec "$h" "$@"; fi\nexit 0\n`);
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

function opencodeModelWarning(terminal, requested) {
  const deadline = performance.now() + 3000;
  const poll = Math.min(Number(process.env.ORCH_TEST_POLL_MS) || 400, 400);
  const compact = s => s.toLowerCase().replace(/[\s._-]/g, '');
  const slash = requested.indexOf('/');
  const id = requested.slice(slash + 1);
  const provider = slash < 0 ? '' : requested.slice(0, slash);
  const expected = [requested, id, id + ' ' + provider].map(compact);
  let shown;
  for (let attempt = 0; attempt < 6; attempt++) {
    sleep(poll);
    const timeout = Math.ceil(deadline - performance.now());
    if (timeout <= 0) break;
    const screen = run('hc', ['read', terminal], { allowFail: true, timeout, killSignal: 'SIGKILL' });
    if (!screen.ok) break;
    const label = opencodeModelLabel(screen.out);
    if (!label) continue;
    if (expected.includes(compact(label))) return;
    // Give the TUI a second frame to replace its startup default.
    if (label === shown) break;
    shown = label;
  }
  return shown ? `opencode shows model ${shown}, requested ${requested}`
    : `opencode model not visible, requested ${requested}`;
}

export function cmdSpawn(argv) {
  const a = parseArgs(argv, {
    flags: ['worktree', 'hidden', 'no-footer', 'allow-push', 'readonly', 'require-enforced', 'orchestrator'],
    opts: ['model', 'tier', 'cwd', 'tab', 'task-file', 'branch'],
    multi: ['agent-arg'],
    stopAfter: 2,
  });
  const plan = prepareSpawn(a);
  try { console.log(JSON.stringify(spawnWorker(plan), null, 2)); }
  catch (e) { die(e.message); }
}

export function prepareSpawn(a, review) {
  const [agent, name, ...rest] = a._;
  if (!agent || !name) die('usage: orch spawn <agent> <name> [options] <task...>');
  if (!AGENTS.includes(agent)) die(`unknown agent ${agent} (use ${AGENTS.join(', ')})`);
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

  const task = a['task-file'] ? stripBom(fs.readFileSync(a['task-file'], 'utf8')) : rest.join(' ');
  if (!task.trim()) die('give a task: orch spawn <agent> <name> <task...> or --task-file <file>');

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

  return { a, agent, name, task, orchestrator, model, effort, cwd, parentInfo, role, plan, review, readonly, tierWarning, reports: reportsDir(cwd) };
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

export function spawnWorker({ a, agent, name, task, orchestrator, model, effort, cwd, parentInfo, role, plan, review, readonly, tierWarning, reports }) {
  // reserve the name under the state lock (parallel spawns)
  const taken = updateState(s => {
    if (s.workers[name]) return true;
    s.workers[name] = { agent, owner: orchestrator, reserved: true, worktree: plan, readonly, started: new Date().toISOString() };
    return false;
  });
  if (taken) throw new Error(`worker ${name} already exists; pick another name or run orch cleanup ${name}`);

  let wt = null;
  let createdTab = null;
  let worktreeTried = false;
  const saveWorker = record => updateState(s => {
    if (record) s.workers[name] = record;
    else delete s.workers[name];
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
    if (!l) fail('herdr-app ls failed: is the Herdr window open? (or use --hidden)');
    const tabs = {};
    const tabOpts = a.orchestrator ? { tabName: name, forceNew: !a.tab || a.tab === 'auto' || a.tab === 'new' }
      : {};
    try { place = chooseTab(a.tab || 'auto', cwd, { tabs }, l, tabOpts); }
    catch (e) { fail(String(e.message || e)); }
    const id = Object.keys(tabs)[0];
    if (id) createdTab = { tab: id, info: tabs[id] };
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
  if (!a['no-footer']) {
    task += '\n' + (a.orchestrator ? orchestratorFooter(name, cwd, wt.branch, orchestrator) : footer(name, cwd, orchestrator, review, a.worktree));
  }
  if (readonly) task += `\n- Read-only task: write only under ${reports}. This overrides any other output location above.`;
  const allowFetch = readonly === 'enforced' && canFetch(cwd);
  if (readonly === 'enforced' && agent === 'claude') {
    task += '\n- Search and read with Read, Grep and Glob. Create and update files with the Write/Edit tools only, never the shell (including heredocs and redirection).';
    task += `\n- Run only these pre-approved shell commands, one at a time without pipes: git log/diff/show/status/ls-files,${allowFetch ? ' git fetch (no arguments),' : ''} npm pack --dry-run --ignore-scripts, gh pr list/view/diff/checks/comment, gh pr review <n> --comment and the reporting commands.`;
  }

  // Codex stops at a "Trust this folder?" dialog for repositories it has not trusted yet.
  // Do not answer it for the user: warn so the orchestrator can ask.
  const warnings = [];
  if (place.warning) warnings.push(`${place.warning}, view it with orch read ${name}`);
  if (tierWarning) warnings.push(tierWarning);
  const trustRoot = wt ? wt.repo : stateRoot(cwd);
  if (agent === 'codex' && !codexTrusted(trustRoot)) {
    warnings.push(`codex has not trusted ${trustRoot}: it will stop at a trust dialog. Ask the user, then answer in its pane (orch read ${name}).`);
  }
  if (wt && !a['allow-push'] && !wt.pushBlocked) {
    warnings.push('could not install the push guard (needs git 2.20+ with extensions.worktreeConfig): pushes are NOT blocked in this worktree');
  }

  const args = ['run', '--bg', '--json', '--name', name, '--cwd', cwd];
  if (place.tab !== null) args.push('--label', `herdr.space=${place.space}`, '--label', `herdr.tab=${place.tab}`);
  args.push(...agentArgv(agent, model, effort, a['agent-arg'] || [], task, readonly && reports, role, allowFetch));

  const record = {
    owner: orchestrator,
    agent, role, model, tier: a.tier || null, effort, readonly, terminal: null, cwd,
    worktree: wt, tab: place.tab, started: new Date().toISOString(),
    ...(review && { review }),
  };
  const raw = run('hc', args, { allowFail: true });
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
      if (wt) {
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
  saveWorker(record);
  if (agent === 'opencode' && model) {
    try {
      const warning = opencodeModelWarning(record.terminal, model);
      if (warning) warnings.push(warning);
    } catch { warnings.push(`could not check opencode model, requested ${model}`); }
  }
  return { name, ...record, ...(warnings.length ? { warning: warnings.join(' | ') } : {}) };
}

