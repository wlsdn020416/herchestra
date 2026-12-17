#!/usr/bin/env node
// orch: helper for orchestrating coding agents in the Herdr desktop app (herdr-app + hc).
// No dependencies. Node 18+. Run `orch help` for usage.

import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const VERSION = '0.2.0';
const AGENTS = ['claude', 'codex', 'opencode'];
const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
const ORCH_TAB = 'orch';
const MAX_PANES_HERE = 3;

// ---------- small utilities ----------

function die(msg, code = 1) {
  process.stderr.write(`orch: ${msg}\n`);
  process.exit(code);
}

function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, ...opts });
  if (r.error) {
    if (opts.allowFail) return { ok: false, out: '', err: String(r.error.message) };
    die(`cannot run ${cmd}: ${r.error.message}`);
  }
  const res = { ok: r.status === 0, code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
  if (!res.ok && !opts.allowFail) die(`${cmd} ${args.join(' ')} failed: ${res.err || res.out}`);
  return res;
}

function runJson(cmd, args, opts = {}) {
  const r = run(cmd, args, opts);
  if (!r.ok) return null;
  try { return JSON.parse(r.out); } catch { return null; }
}

function passthrough(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', windowsHide: true });
  if (r.error) die(`cannot run ${cmd}: ${r.error.message}`);
  process.exit(r.status ?? 1);
}

function findOnPath(name) {
  const exts = process.platform === 'win32'
    ? (process.env.PATHEXT || '.EXE;.CMD;.BAT;.PS1').split(';').concat([''])
    : [''];
  for (const dir of (process.env.PATH || '').split(path.delimiter)) {
    if (!dir) continue;
    for (const ext of exts) {
      const p = path.join(dir, name + ext.toLowerCase());
      const P = path.join(dir, name + ext);
      if (fs.existsSync(p)) return p;
      if (fs.existsSync(P)) return P;
    }
  }
  return null;
}

function parseArgs(argv, spec) {
  // spec: { flags: ['worktree'], opts: ['model'], multi: ['agent-arg'] }
  const out = { _: [] };
  for (const m of spec.multi || []) out[m] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--') { out._.push(...argv.slice(i + 1)); break; }
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if ((spec.flags || []).includes(key)) { out[key] = true; continue; }
      if ((spec.opts || []).includes(key) || (spec.multi || []).includes(key)) {
        const v = argv[++i];
        if (v === undefined) die(`--${key} needs a value`);
        if ((spec.multi || []).includes(key)) out[key].push(v); else out[key] = v;
        continue;
      }
      die(`unknown option ${a}`);
    }
    out._.push(a);
  }
  return out;
}

function me() {
  const id = process.env.HC_TERMINAL_ID;
  if (!id) die('HC_TERMINAL_ID is not set: run orch inside a Herdr terminal');
  return id;
}

// ---------- state ----------

function stateRoot(cwd = process.cwd()) {
  const r = run('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { allowFail: true });
  return r.ok && r.out ? path.resolve(r.out) : path.resolve(cwd);
}

function statePath() {
  return path.join(stateRoot(), '.orchestra', 'state.json');
}

function loadState() {
  try { return JSON.parse(fs.readFileSync(statePath(), 'utf8')); }
  catch { return { version: 1, workers: {}, tabs: {} }; }
}

function saveState(s) {
  const p = statePath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, JSON.stringify(s, null, 2) + '\n');
  // keep .orchestra out of git without touching tracked files
  const root = stateRoot();
  const gitDir = run('git', ['-C', root, 'rev-parse', '--git-common-dir'], { allowFail: true });
  if (gitDir.ok && gitDir.out) {
    const exclude = path.resolve(root, gitDir.out, 'info', 'exclude');
    try {
      const cur = fs.existsSync(exclude) ? fs.readFileSync(exclude, 'utf8') : '';
      if (!cur.split(/\r?\n/).includes('.orchestra/')) {
        fs.mkdirSync(path.dirname(exclude), { recursive: true });
        fs.appendFileSync(exclude, (cur && !cur.endsWith('\n') ? '\n' : '') + '.orchestra/\n');
      }
    } catch { /* not fatal */ }
  }
}

function worker(state, name) {
  const w = state.workers[name];
  if (!w) die(`no worker named ${name} in ${statePath()}`);
  return w;
}

// ---------- herdr layout ----------

function layout() {
  const l = runJson('herdr-app', ['ls'], { allowFail: true });
  if (!l) die('herdr-app ls failed: is the Herdr window open?');
  return l;
}

function locate(l, terminal) {
  for (const sp of l.spaces || []) for (const tb of sp.tabs || [])
    for (const t of tb.terminals || []) if (t.terminal === terminal) return { space: sp, tab: tb };
  return null;
}

function chooseTab(tabOpt, cwd, state) {
  const l = layout();
  const here = locate(l, me());
  const space = here ? here.space : (l.spaces || []).find(s => s.active) || (l.spaces || [])[0];
  if (!space) die('no Herdr space found');
  if (tabOpt && tabOpt !== 'auto' && tabOpt !== 'here' && tabOpt !== 'new') {
    return { space: space.id, tab: tabOpt };
  }
  if (here && (tabOpt === 'here' || (tabOpt !== 'new' && (here.tab.terminals || []).length < MAX_PANES_HERE))) {
    return { space: space.id, tab: here.tab.id };
  }
  // reuse or create the orch tab in this space
  const existing = (space.tabs || []).find(t => t.name === ORCH_TAB);
  if (existing) return { space: space.id, tab: existing.id };
  const made = runJson('herdr-app', ['do', 'tab.new', '--name', ORCH_TAB, '--space', space.id, '--folder', cwd, '--focus', 'false']);
  if (!made || !made.tab) die('could not create the orch tab');
  state.tabs[made.tab] = { space: space.id, rootTerminal: made.terminal, createdBy: 'orch' };
  return { space: space.id, tab: made.tab };
}

// ---------- commands ----------

function footer(name, cwd, orchestrator) {
  const report = path.join(cwd, '.orchestra', `${name}.md`);
  return [
    '',
    '---',
    `[orchestra] You are worker ${name}, started by terminal ${orchestrator}.`,
    `- Work only inside ${cwd}. Do not change files outside it.`,
    '- Do not run git push, do not commit on main, do not start other agents or subagents.',
    '- When you are done or stuck, run exactly one shell command:',
    `  hc send ${orchestrator} '[${name}] DONE: <one-line summary>'`,
    `  (or '[${name}] STUCK: <reason>'). Keep single quotes out of the message.`,
    `- Put long results in ${report} and mention that path in the message.`,
  ].join('\n');
}

// On Windows, npm installs agents as .cmd batch shims, and a batch file cannot take an
// argument with a line break. Resolve the shim to the .exe it calls; if that fails,
// the caller flattens the task to one line.
function resolveProgram(name) {
  if (process.platform !== 'win32') return { program: name, batch: false };
  const found = findOnPath(name);
  if (!found || !/\.(cmd|bat)$/i.test(found)) return { program: name, batch: false };
  try {
    const dir = path.dirname(found);
    const text = fs.readFileSync(found, 'utf8');
    const m = text.match(/"(%~?dp0%?[^"]*?\.exe)"/i);
    if (m) {
      const exe = path.normalize(m[1].replace(/%~?dp0%?/i, dir + path.sep));
      if (fs.existsSync(exe)) return { program: exe, batch: false };
    }
  } catch { /* fall through */ }
  return { program: name, batch: true };
}

function agentArgv(agent, model, extra, task) {
  const { program, batch } = resolveProgram(agent);
  if (batch) task = task.split(/\r?\n/).map(s => s.trim()).filter(Boolean).join(' | ');
  switch (agent) {
    case 'claude': return [program, ...(model ? ['--model', model] : []), ...extra, task];
    case 'codex': return [program, '--no-daemon', ...(model ? ['-m', model] : []), ...extra, task];
    case 'opencode': return [program, ...(model ? ['-m', model] : []), ...extra, '--prompt', task];
    default: die(`unknown agent ${agent} (use ${AGENTS.join(', ')})`);
  }
}

function cmdSpawn(argv) {
  const a = parseArgs(argv, {
    flags: ['worktree', 'hidden', 'no-footer'],
    opts: ['model', 'cwd', 'tab', 'task-file', 'branch'],
    multi: ['agent-arg'],
  });
  const [agent, name, ...rest] = a._;
  if (!agent || !name) die('usage: orch spawn <agent> <name> [options] <task...>');
  if (!AGENTS.includes(agent)) die(`unknown agent ${agent} (use ${AGENTS.join(', ')})`);
  if (!NAME_RE.test(name)) die('name must be 1-32 of a-z 0-9 - _ and start with a letter or digit');
  const orchestrator = me();

  let task = a['task-file'] ? fs.readFileSync(a['task-file'], 'utf8') : rest.join(' ');
  if (!task.trim()) die('give a task: orch spawn <agent> <name> <task...> or --task-file <file>');

  const state = loadState();
  if (state.workers[name]) die(`worker ${name} already exists; pick another name or run orch cleanup ${name}`);

  let cwd = path.resolve(a.cwd || process.cwd());
  const baseCwd = cwd; // the orch tab's shell starts here, never inside a worktree
  let wt = null;
  if (a.worktree) {
    const root = run('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { allowFail: true });
    if (!root.ok) die(`--worktree needs a git repository: ${cwd}`);
    const repo = path.resolve(root.out);
    const branch = a.branch || `orch/${name}`;
    const wtPath = path.join(path.dirname(repo), `${path.basename(repo)}-wt-${name}`);
    if (fs.existsSync(wtPath)) die(`worktree path already exists: ${wtPath}`);
    run('git', ['-C', repo, 'worktree', 'add', wtPath, '-b', branch]);
    wt = { path: wtPath, branch, repo };
    cwd = wtPath;
  }

  if (!a['no-footer']) task += '\n' + footer(name, cwd, orchestrator);

  // Codex stops at a "Trust this folder?" dialog for repositories it has not trusted yet.
  // Do not answer it for the user: warn so the orchestrator can ask.
  let warning = null;
  if (agent === 'codex') {
    const repo = (wt ? wt.repo : stateRoot(cwd)).toLowerCase().replace(/\//g, '\\');
    const cfg = (readText(path.join(os.homedir(), '.codex', 'config.toml')) || '').toLowerCase().replace(/\\\\/g, '\\');
    const norm = process.platform === 'win32' ? repo : repo.replace(/\\/g, '/');
    if (!cfg.includes(norm)) {
      warning = `codex has not trusted ${wt ? wt.repo : stateRoot(cwd)}: it will stop at a trust dialog. Ask the user, then answer in its pane (orch read ${name}).`;
    }
  }

  const args = ['run', '--bg', '--json', '--name', name, '--cwd', cwd];
  let place = null;
  if (!a.hidden) {
    place = chooseTab(a.tab || 'auto', baseCwd, state);
    args.push('--label', `herdr.space=${place.space}`, '--label', `herdr.tab=${place.tab}`);
  }
  args.push(...agentArgv(agent, a.model, a['agent-arg'], task));

  const raw = run('hc', args, { allowFail: true });
  let res = null;
  try { res = JSON.parse(raw.out); } catch { /* handled below */ }
  if (!raw.ok || !res || !res.address) {
    if (wt) {
      run('git', ['-C', wt.repo, 'worktree', 'remove', '--force', wt.path], { allowFail: true });
      run('git', ['-C', wt.repo, 'branch', '-D', wt.branch], { allowFail: true });
    }
    saveState(state);
    die(`hc run failed; nothing was started: ${raw.err || raw.out}`);
  }

  state.workers[name] = {
    agent, model: a.model || null, terminal: res.address, cwd,
    worktree: wt, tab: place ? place.tab : null,
    started: new Date().toISOString(),
  };
  saveState(state);
  console.log(JSON.stringify({ name, agent, model: a.model || null, terminal: res.address, cwd, worktree: wt, tab: place && place.tab, ...(warning ? { warning } : {}) }, null, 2));
}

function liveStatus() {
  const ls = runJson('hc', ['ls', '--json', '--all'], { allowFail: true }) || { terminals: [] };
  const map = {};
  for (const t of ls.terminals || []) map[t.address] = t;
  return map;
}

function cmdStatus(argv) {
  const a = parseArgs(argv, { flags: ['json'] });
  const state = loadState();
  const live = liveStatus();
  const rows = Object.entries(state.workers).map(([name, w]) => {
    const t = live[w.terminal];
    const st = !t ? 'gone' : t.state === 'finished' ? `finished(${t.exit_code ?? '?'})` : (t.status || (w.agent === 'opencode' ? 'running(no status)' : 'running'));
    return { name, agent: w.agent, model: w.model || '-', terminal: w.terminal, status: st, branch: w.worktree ? w.worktree.branch : '-', cwd: w.cwd };
  });
  if (a.json) { console.log(JSON.stringify(rows, null, 2)); return; }
  if (!rows.length) { console.log(`no workers (${statePath()})`); return; }
  const cols = ['name', 'agent', 'model', 'terminal', 'status', 'branch'];
  const width = c => Math.max(c.length, ...rows.map(r => String(r[c]).length));
  const line = r => cols.map(c => String(r[c]).padEnd(width(c))).join('  ');
  console.log(line(Object.fromEntries(cols.map(c => [c, c.toUpperCase()]))));
  for (const r of rows) console.log(line(r));
}

function cmdSend(argv) {
  const [name, ...rest] = argv;
  if (!name || !rest.length) die('usage: orch send <name> <text...>');
  const state = loadState();
  const w = worker(state, name);
  const res = runJson('hc', ['send', '--json', w.terminal, rest.join(' ')], { allowFail: true });
  if (!res) die(`hc send to ${w.terminal} failed`);
  // Codex often leaves later messages in its input box: press Enter once
  if (w.agent === 'codex' && res.started === false) {
    sleep(1500);
    run('hc', ['keys', w.terminal, 'enter'], { allowFail: true });
    res.enter_sent = true;
  }
  console.log(JSON.stringify(res));
}

function cmdRead(argv) {
  const a = parseArgs(argv, { opts: ['lines'] });
  const [name] = a._;
  if (!name) die('usage: orch read <name> [--lines N]');
  const w = worker(loadState(), name);
  passthrough('hc', ['read', w.terminal, '--lines', a.lines || '60']);
}

function cmdWait(argv) {
  const a = parseArgs(argv, { opts: ['timeout'] });
  const mode = a._[0] || 'any';
  if (!['any', 'all'].includes(mode)) die('usage: orch wait [any|all] [--timeout S]');
  passthrough('hc', ['wait', '--children', mode, '--timeout', a.timeout || '180']);
}

function cmdCleanup(argv) {
  const a = parseArgs(argv, { flags: ['all', 'force', 'keep-worktree'] });
  const state = loadState();
  const names = a.all ? Object.keys(state.workers) : a._;
  if (!names.length) die('usage: orch cleanup <name...> | --all [--force] [--keep-worktree]');
  const live = liveStatus();
  for (const name of names) {
    const w = worker(state, name);
    const t = live[w.terminal];
    if (t && t.state === 'live') run('hc', ['kill', w.terminal], { allowFail: true });
    if (t) run('hc', ['rm', w.terminal], { allowFail: true });
    let note = 'terminal removed';
    if (w.worktree && !a['keep-worktree'] && fs.existsSync(w.worktree.path)) {
      const dirty = run('git', ['-C', w.worktree.path, 'status', '--porcelain'], { allowFail: true });
      if (dirty.ok && dirty.out && !a.force) {
        note += `; worktree kept (uncommitted changes): ${w.worktree.path}`;
      } else {
        const r = run('git', ['-C', w.worktree.repo, 'worktree', 'remove', ...(a.force ? ['--force'] : []), w.worktree.path], { allowFail: true });
        note += r.ok ? `; worktree removed (branch ${w.worktree.branch} kept)` : `; worktree not removed: ${r.err}`;
      }
    }
    delete state.workers[name];
    console.log(`${name}: ${note}`);
  }
  // close orch tabs that orch created and that now hold only their root shell
  const used = new Set(Object.values(state.workers).map(w => w.tab));
  const l = layout();
  for (const [tabId, info] of Object.entries(state.tabs || {})) {
    if (used.has(tabId)) continue;
    let tab = null;
    for (const sp of l.spaces || []) for (const tb of sp.tabs || []) if (tb.id === tabId) tab = tb;
    if (!tab) { delete state.tabs[tabId]; continue; }
    const others = (tab.terminals || []).filter(t => t.terminal !== info.rootTerminal);
    if (!others.length) {
      run('herdr-app', ['do', 'tab.close', '--id', tabId, '--confirmed', 'true'], { allowFail: true });
      delete state.tabs[tabId];
      console.log(`closed tab ${ORCH_TAB}`);
    }
  }
  saveState(state);
}

function readText(p) { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } }

function cmdDoctor() {
  const check = (label, ok, detail) => console.log(`${ok ? 'ok  ' : 'warn'}  ${label}${detail ? ': ' + detail : ''}`);
  check('node', true, process.version);
  check('inside Herdr (HC_TERMINAL_ID)', !!process.env.HC_TERMINAL_ID, process.env.HC_TERMINAL_ID || 'not set');
  const hcv = run('hc', ['--version'], { allowFail: true });
  check('hc', hcv.ok, hcv.ok ? hcv.out : 'not found');
  const st = run('herdr-app', ['status'], { allowFail: true });
  check('herdr-app window', st.ok, st.ok ? 'reachable' : 'not reachable');
  for (const ag of AGENTS) {
    const p = findOnPath(ag);
    check(`agent ${ag}`, !!p, p || 'not on PATH');
  }
  const codexCfg = readText(path.join(os.homedir(), '.codex', 'config.toml')) || '';
  const ap = (codexCfg.match(/^\s*approval_policy\s*=\s*"([^"]+)"/m) || [])[1] || 'default';
  const sb = (codexCfg.match(/^\s*sandbox_mode\s*=\s*"([^"]+)"/m) || [])[1] || 'default';
  check('codex approvals', true, `approval_policy=${ap}, sandbox_mode=${sb}`);
  const oc = readText(path.join(os.homedir(), '.config', 'opencode', 'opencode.jsonc'))
    || readText(path.join(os.homedir(), '.config', 'opencode', 'opencode.json')) || '';
  const perm = (oc.match(/"permission"\s*:\s*"([a-z]+)"/) || [])[1] || (oc.includes('"permission"') ? 'custom' : 'default');
  check('opencode permission', true, perm);
  console.log(`state: ${statePath()}`);
}

const HELP = `orch ${VERSION}: orchestrate coding agents in the Herdr desktop app

usage:
  orch spawn <agent> <name> [options] <task...>
      agent: claude | codex | opencode
      --model <m>        model for that agent (opencode: provider/model)
      --worktree         new git worktree + branch orch/<name> beside the repo
      --branch <b>       branch name for --worktree
      --cwd <dir>        working folder (default: current)
      --tab auto|here|new|<tab-id>
                         where the pane goes (auto: here if < ${MAX_PANES_HERE} panes, else tab "${ORCH_TAB}")
      --hidden           no pane (background worker)
      --task-file <f>    read the task from a file
      --agent-arg <a>    extra argument for the agent (repeatable)
      --no-footer        do not append the report protocol
  orch status [--json]            workers and their hc status
  orch send <name> <text...>      message a worker (presses Enter again for Codex if needed)
  orch read <name> [--lines N]    screen and history of a worker
  orch wait [any|all] [--timeout S]
                                  wait for children (OpenCode reports only via messages)
  orch cleanup <name...>|--all [--force] [--keep-worktree]
                                  stop workers, remove clean worktrees, close the orch tab
  orch doctor                     check hc, herdr-app, agents and approval settings
`;

const [cmd, ...argv] = process.argv.slice(2);
switch (cmd) {
  case 'spawn': cmdSpawn(argv); break;
  case 'status': cmdStatus(argv); break;
  case 'send': cmdSend(argv); break;
  case 'read': cmdRead(argv); break;
  case 'wait': cmdWait(argv); break;
  case 'cleanup': cmdCleanup(argv); break;
  case 'doctor': cmdDoctor(); break;
  case 'version': case '--version': console.log(VERSION); break;
  case undefined: case 'help': case '--help': case '-h': process.stdout.write(HELP); break;
  default: die(`unknown command ${cmd}; see orch help`);
}
