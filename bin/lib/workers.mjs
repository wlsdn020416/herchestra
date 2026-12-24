import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

import { CLI_PATH, CLI_COMMAND, NAME_RE, QUOTA_PATTERNS, QUOTA_LINES, QUOTA_CHECK_MS, QUOTA_READ_MS } from './constants.mjs';
import { die, me, parseArgs, keepAwake, passthrough, run, runJson, sleep } from './util.mjs';
import { loadState, reportsDir, statePath, stateRoot, updateState } from './state.mjs';
import { readJsonFile, worker } from './config.mjs';
import { checkOpencodeModel, saveModelCheck } from './spawn.mjs';

// Returns the screen line that shows a provider usage limit, or null (also when the read fails).
function quotaLine(terminal, limitMs = QUOTA_READ_MS) {
  return screenQuotaLine(readScreen(terminal, limitMs));
}

function readScreen(terminal, limitMs) {
  if (!terminal || limitMs <= 0) return null;
  const r = run('hc', ['read', terminal, '--lines', String(QUOTA_LINES)],
    { allowFail: true, timeout: Math.max(1, Math.floor(Math.min(QUOTA_READ_MS, limitMs))), killSignal: 'SIGKILL' });
  return r.ok ? r.out : '';
}

function screenQuotaLine(screen) {
  if (!screen) return null;
  const lines = screen.split(/\r?\n/).slice(-QUOTA_LINES);
  for (const line of lines.reverse()) {
    if (QUOTA_PATTERNS.some(re => re.test(line))) return line.trim().replace(/\s+/g, ' ').slice(0, 160);
  }
  return null;
}

function liveStatus(strict = false, previous = null) {
  let ls = runJson('hc', ['ls', '--json', '--all'], { allowFail: true });
  if (!ls && strict) die('hc ls failed: cannot see worker terminals, nothing was changed');
  if (!ls && previous) return previous;
  ls = ls || { terminals: [] };
  const map = {};
  for (const t of ls.terminals || []) map[t.address] = t;
  return map;
}

// A worker is in scope when the caller owns it, when it predates ownership, or when its
// owner terminal is gone (an orchestrator that restarted gets a new terminal ID).
function inScope(w, any, live = null) {
  if (any || !w.owner || w.owner === me()) return true;
  return live ? !(live[w.owner] && live[w.owner].state === 'live') : false;
}

function* reportEntries(dir) {
  let entries;
  try { entries = fs.readdirSync(dir, { withFileTypes: true }); }
  catch (e) { if (e.code === 'ENOENT') return; throw e; }
  for (const entry of entries) {
    const match = /^(.+)-([1-9]\d*)\.md$/.exec(entry.name);
    if (!match || !entry.isFile()) continue;
    const [, name, number] = match;
    const n = Number(number);
    if (Number.isSafeInteger(n)) yield [name, n];
  }
}

export function reportAttempts(dir) {
  const attempts = new Map();
  for (const [name, n] of reportEntries(dir)) {
    if (n > (attempts.get(name) || 0)) attempts.set(name, n);
  }
  return attempts;
}

export function cmdReport(argv) {
  const a = parseArgs(argv, { opts: ['to', 'body-file'], helpBefore: 2 });
  const [name, outcome, ...words] = a._;
  const summary = words.join(' ').trim().replace(/[\r\n]+/g, ' ');
  if (!name || !NAME_RE.test(name) || !['DONE', 'STUCK', 'QUESTION'].includes(outcome) || !summary) {
    die('usage: herchestra report <name> <DONE|STUCK|QUESTION> <summary...> [--to <terminal>] [--body-file <file>]');
  }
  const terminal = me();
  const cwd = process.cwd();
  const to = a.to ?? readJsonFile(path.join(stateRoot(), '.orchestra', 'parent.json'))?.parentTerminal;
  if (!to) die('herchestra report needs --to <terminal> when no parent is recorded');
  const head = run('git', ['rev-parse', 'HEAD'], { allowFail: true });
  const dir = reportsDir(cwd);
  let file;
  try {
    const body = a['body-file'] === undefined ? '' : fs.readFileSync(a['body-file'], 'utf8');
    const text = [
      `name: ${name}`, `outcome: ${outcome}`, `terminal: ${terminal}`, `cwd: ${cwd}`,
      `head: ${head.ok ? head.out : '-'}`, `time: ${new Date().toISOString()}`, `summary: ${summary}`, '', body,
    ].join('\n');
    fs.mkdirSync(dir, { recursive: true });
    // No state lock here: read-only workers can only write in the shared reports directory.
    let n = reportAttempts(dir).get(name) || 0;
    for (;;) {
      if (!Number.isSafeInteger(++n)) die('report attempt number out of range');
      file = path.join(dir, `${name}-${n}.md`);
      try { fs.writeFileSync(file, text, { flag: 'wx' }); break; }
      catch (e) { if (e.code !== 'EEXIST') throw e; }
    }
  } catch (e) { die(`cannot save report: ${e.message}`); }
  console.log(file);
  run('hc', ['send', to, `[${name}] ${outcome}: ${summary} (report: ${file})`]);
}

export function latestReport(dir, name, attempt, w = {}, brief = false) {
  if (!attempt) return null;
  const file = path.join(dir, `${name}-${attempt}.md`);
  // Read only the header, even for a long report.
  // The header holds a cwd: leave room for the longest paths.
  const header = Buffer.alloc(16384);
  let fd, size;
  try {
    fd = fs.openSync(file, 'r');
    size = fs.readSync(fd, header);
  } catch { return null; }
  finally { if (fd !== undefined) fs.closeSync(fd); }
  const text = header.toString('utf8', 0, size);
  const match = /^name: (.+)\r?\noutcome: (DONE|STUCK|QUESTION)\r?\n/.exec(text);
  if (!match || match[1] !== name) return null;
  // Names are reused after cleanup and shared across streams: the report must come from
  // this worker's terminal and be newer than its start.
  const field = k => (new RegExp(`^${k}: (.*)$`, 'm').exec(text) || [])[1];
  if (w.terminal && field('terminal') !== w.terminal) return null;
  const time = Date.parse(field('time')), started = Date.parse(w.started);
  if (!Number.isNaN(started) && !(time >= started)) return null;
  const report = { path: file, outcome: match[2], attempt };
  if (brief) {
    const summary = /^summary: (.*)$/m.exec(text.split(/\r?\n\r?\n/, 1)[0])?.[1] || '';
    const chars = Array.from(summary.replace(/\s+/g, ' ').trim());
    report.summary = chars.length > 100 ? chars.slice(0, 99).join('') + '…' : chars.join('');
  }
  return report;
}

export function cmdStatus(argv) {
  const a = parseArgs(argv, { flags: ['json', 'any', 'brief'] });
  const state = loadState();
  const live = liveStatus();
  const reports = new Map();
  const rows = Object.entries(state.workers).filter(([, w]) => inScope(w, a.any, live)).map(([name, w]) => {
    const root = w.worktree?.repo || w.cwd || process.cwd();
    if (!reports.has(root)) {
      const dir = reportsDir(root);
      reports.set(root, { dir, attempts: reportAttempts(dir) });
    }
    const { dir, attempts } = reports.get(root);
    // The newest attempt can belong to another worker with this name: walk back to ours.
    let report = null;
    for (let n = attempts.get(name) || 0; n > 0 && !report; n--) report = latestReport(dir, name, n, w, a.brief);
    const t = live[w.terminal];
    let st = !t ? 'gone' : t.state === 'finished' ? `finished(${t.exit_code ?? '?'})` : (t.status || 'running(no status)');
    const quota = (st.state ?? st) === 'working' && w.role !== 'orchestrator';
    const pending = w.agent === 'opencode' && ['unconfirmed', 'mismatch'].includes(w.modelCheck) && w.model && w.terminal;
    if (quota || pending) {
      const screen = readScreen(w.terminal, quota ? QUOTA_READ_MS : 750);
      if (quota && screenQuotaLine(screen)) st = 'quota';
      if (pending && screen) {
        const check = checkOpencodeModel(screen, w.model);
        const warning = saveModelCheck(name, w, check, { persist: inScope(w, false, live) });
        if (warning) console.error(`warning: ${warning}`);
      }
    }
    const model = w.model || (w.effort ? `effort=${w.effort}` : '-');
    const details = w.modelCheck ? { model, modelCheck: w.modelCheck, modelShown: w.modelShown } : {};
    const agent = w.role === 'orchestrator' ? `${w.agent} (orch)` : w.agent;
    if (a.brief) {
      const head = w.worktree && run('git', ['-C', root, 'rev-parse', '--short', '--verify',
        `refs/heads/${w.worktree.branch}`], { allowFail: true });
      return { name, agent, ...details, status: st.state ?? st, outcome: report?.outcome ?? null,
        summary: report?.summary || '', head: head?.ok ? head.out : null };
    }
    return { name, owner: w.owner ?? null, agent, role: w.role || 'worker', tier: w.tier || '-', model, ...details, terminal: w.terminal, status: st, branch: w.worktree ? w.worktree.branch : '-', cwd: w.cwd, report };
  });
  if (a.json) { console.log(JSON.stringify(rows, null, 2)); return; }
  if (!rows.length) { console.log(`no workers (${statePath()})`); return; }
  for (const r of rows) {
    if (r.modelCheck !== 'mismatch' || !r.modelShown) continue;
    const label = `${r.model}→${r.modelShown}!`;
    if (a.brief) r.agent += `(${label})`;
    else r.model = label;
  }
  if (a.brief) {
    for (const r of rows) console.log([r.name, r.agent, r.status, r.outcome || '-', r.summary || '-', r.head || '-'].join('  '));
    return;
  }
  for (const r of rows) r.report = r.report ? `${r.report.outcome}#${r.report.attempt}` : '-';
  const cols = ['name', 'agent', 'tier', 'model', 'terminal', 'status', 'branch', 'report'];
  const width = c => Math.max(c.length, ...rows.map(r => String(r[c]).length));
  const line = r => cols.map(c => String(r[c]).padEnd(width(c))).join('  ');
  console.log(line(Object.fromEntries(cols.map(c => [c, c.toUpperCase()]))));
  for (const r of rows) console.log(line(r));
}

// ORCH_TEST_SEND_* are test-only knobs, like ORCH_TEST_POLL_MS: not a user setting.
function msEnv(name, fallback) {
  const raw = process.env[name];
  const n = Number(raw);
  return raw !== undefined && raw !== '' && Number.isFinite(n) && n >= 0 ? n : fallback;
}

// The draft is pending while its end is still in the input box: the last non-empty lines of
// the screen (Codex draws the composer and its footer at the bottom). Whitespace is dropped so
// a wrapped line still matches. A copy higher up in the transcript does not count.
const INPUT_LINES = 3;
const squash = s => s.replace(/\s+/g, '');
function draftPending(screen, text) {
  const tail = squash(text).slice(-12);
  if (!tail) return false;
  const zone = screen.split(/\r?\n/).filter(line => line.trim()).slice(-INPUT_LINES).join('');
  return squash(zone).includes(tail);
}

// Do not start a new hc call with less time than this left in the retry window.
const SEND_MIN_CALL_MS = 500;

export function cmdSend(argv) {
  const [name, ...rest] = argv;
  if (!name || !rest.length) die('usage: herchestra send <name> <text...>');
  const state = loadState();
  const w = worker(state, name);
  const text = rest.join(' ');
  const timeout = msEnv('ORCH_TEST_SEND_TIMEOUT_MS', 30000);
  const poll = msEnv('ORCH_TEST_SEND_POLL_MS', 500) || 1;
  const settle = msEnv('ORCH_TEST_SEND_SETTLE_MS', 1500);
  // One deadline for the whole send: every hc call gets only the time that is left.
  let deadline = Date.now() + timeout;
  const left = () => deadline - Date.now();
  const hc = args => {
    const ms = left();
    if (ms <= 0) return { ok: false, out: '', err: 'deadline reached', timedOut: true };
    return run('hc', args, { allowFail: true, timeout: ms, killSignal: 'SIGKILL' });
  };
  const hcJson = args => {
    const r = hc(args);
    if (!r.ok) return { ...r, json: null };
    try { return { ...r, json: JSON.parse(r.out) }; } catch { return { ...r, ok: false, json: null }; }
  };

  const begun = Date.now();
  let sent = hcJson(['send', '--json', w.terminal, text]);
  // A worker spawned in the last 60 s may not accept input yet. Retry only when hc returns JSON that
  // says delivery failed: delivered "failed", enter_sent false, "not visible". Anything else is ambiguous: fail with "delivery unknown", never retry.
  const age = begun - Date.parse(w.started);
  const refused = r => {
    if (r.timedOut) return false;
    return !!r.json && r.json.delivered === 'failed' && r.json.enter_sent === false && /not visible/i.test(String(r.json.reason ?? ''));
  };
  const unknown = why => die(`hc send to ${w.terminal} ${why}; delivery unknown: check with ${CLI_COMMAND} read ${name}`);
  if (!sent.json && !sent.timedOut) unknown(sent.code === 0 ? 'returned unreadable output' : `failed${sent.err ? `: ${sent.err}` : ''}`);
  if (refused(sent) && age >= 0 && age <= msEnv('ORCH_TEST_SEND_YOUNG_MS', 60000)) {
    const retryMs = msEnv('ORCH_TEST_SEND_RETRY_MS', 30000);
    const every = msEnv('ORCH_TEST_SEND_RETRY_POLL_MS', 2000);
    const firstFail = Date.now();
    const retryEnd = firstFail + retryMs;
    const remain = () => retryEnd - Date.now();
    console.error(`${name} is still starting; retrying`);
    while (remain() >= SEND_MIN_CALL_MS) {
      sleep(Math.max(0, Math.min(every, remain() - SEND_MIN_CALL_MS)));
      if (remain() < SEND_MIN_CALL_MS) break;
      sent = run('hc', ['send', '--json', w.terminal, text],
        { allowFail: true, timeout: Math.max(1, Math.min(timeout, remain())), killSignal: 'SIGKILL' });
      try { sent.json = sent.ok ? JSON.parse(sent.out) : null; } catch { sent.json = null; }
      if (!refused(sent)) break;
    }
    if (!sent.json && !sent.timedOut) unknown(sent.ok ? 'returned unreadable output' : `failed${sent.err ? `: ${sent.err}` : ''}`);
    deadline = Date.now() + timeout;
    if (refused(sent) || (!sent.json && sent.timedOut)) {
      const waited = Math.round((Date.now() - firstFail) / 1000);
      die(`hc send to ${w.terminal} ${sent.timedOut ? 'timed out' : 'failed'} after ${waited}s of retries${sent.err ? `: ${sent.err}` : ''}; delivery unknown: check with ${CLI_COMMAND} read ${name}`);
    }
  }
  if (!sent.json) {
    const detail = sent.err ? `: ${sent.err}` : '';
    die(sent.timedOut ? `hc send to ${w.terminal} timed out after ${timeout}ms; check with ${CLI_COMMAND} read ${name}` : `hc send to ${w.terminal} failed${detail}`);
  }
  const res = sent.json;
  res.delivered ??= 'delivered';
  if (w.agent === 'codex' && res.started === false) {
    res.enter_sent = false;
    let enters = 0;
    let lastStatus = null;
    const normalize = s => s.trim().replace(/\s+/g, ' ');
    const prefix = normalize(text).slice(0, 30);
    const stop = (delivered, reason) => { res.delivered = delivered; res.reason = reason; };
    // Let Codex draw the pasted text before the first look (it used to get 1.5 s).
    sleep(Math.max(0, Math.min(settle, left())));
    for (;;) {
      const got = hcJson(['get', w.terminal, '--json']);
      if (!got.json) {
        if (got.timedOut && lastStatus === 'working' && !enters) stop('queued', `worker still working after ${timeout}ms; message remains in input`);
        else if (got.timedOut) stop('queued', `worker status not available within ${timeout}ms; message may remain in input`);
        else stop(enters ? 'queued' : 'failed', 'cannot check worker status');
        break;
      }
      const status = got.json.status?.state ?? got.json.status;
      lastStatus = status;
      if (status === 'blocked') { stop('queued', 'worker is blocked'); break; }
      let screen = null;
      if (status !== 'working' || enters) {
        const read = hc(['read', w.terminal, '--lines', '12']);
        if (!read.ok) {
          if (read.timedOut) stop('queued', `worker screen not readable within ${timeout}ms; message may remain in input`);
          else stop(enters ? 'queued' : 'failed', 'cannot read worker screen');
          break;
        }
        screen = read.out;
        if (enters && !draftPending(screen, text)) {
          stop('delivered', 'message left the input box after Enter');
          break;
        }
        if (!enters && status !== 'working' && (!prefix || !normalize(screen).includes(prefix))) {
          stop('failed', 'message not visible');
          break;
        }
      }
      if (status === 'working' || enters >= 3) {
        const remaining = left();
        if (remaining > 0 && status === 'working') { sleep(Math.min(poll, remaining)); continue; }
        stop('queued', enters
          ? `Enter sent ${enters}x but the message is still in the input box`
          : `worker still working after ${timeout}ms; message remains in input`);
        break;
      }
      if (left() <= 0) {
        stop('queued', enters
          ? `Enter sent ${enters}x but the message is still in the input box`
          : `no time left to submit within ${timeout}ms; message remains in input`);
        break;
      }
      // Idle and the draft is in the input box: press Enter, then look again.
      const keys = hc(['keys', w.terminal, 'enter']);
      if (!keys.ok) {
        // A timed-out key write may or may not have landed: do not press again blindly.
        if (keys.timedOut) stop('queued', 'hc keys enter timed out; submission not confirmed');
        else stop(enters ? 'queued' : 'failed', 'failed to send Enter');
        break;
      }
      enters += 1;
      res.enter_sent = true;
      sleep(Math.max(0, Math.min(poll, left())));
    }
    res.enter_count = enters;
    if (res.delivered !== 'delivered') res.hint = `${CLI_COMMAND} read ${name}`;
  }
  console.log(JSON.stringify(res));
}

export function cmdRead(argv) {
  const a = parseArgs(argv, { opts: ['lines'] });
  const [name] = a._;
  if (!name) die('usage: herchestra read <name> [--lines N]');
  const w = worker(loadState(), name);
  passthrough('hc', ['read', w.terminal, '--lines', a.lines || '60']);
}

function waitReports(targets) {
  const dirs = new Map();
  for (const target of targets) {
    const { dir, name, w } = target;
    target.report = null;
    if (!w.terminal) continue;
    if (!dirs.has(dir)) {
      const attempts = new Map();
      for (const [workerName, n] of reportEntries(dir)) {
        if (!attempts.has(workerName)) attempts.set(workerName, []);
        attempts.get(workerName).push(n);
      }
      dirs.set(dir, attempts);
    }
    const numbers = dirs.get(dir).get(name) || [];
    for (const n of numbers.sort((a, b) => b - a)) {
      if (n <= target.baseline) break;
      target.report = latestReport(dir, name, n, w);
      if (target.report) break;
    }
  }
}

function waitDone(names, timeout, json) {
  const deadline = Date.now() + timeout * 1000;
  const poll = Number(process.env.ORCH_TEST_POLL_MS) || 3000;
  const grace = Number(process.env.ORCH_TEST_IDLE_GRACE_MS ?? 60000);
  const state = loadState();
  const roots = new Map();
  function makeTarget(name, w) {
    const root = w.worktree?.repo || w.cwd || process.cwd();
    if (!roots.has(root)) roots.set(root, reportsDir(root));
    return { name, w, dir: roots.get(root), baseline: 0 };
  }
  const selected = names.length ? [...new Set(names)] : Object.keys(state.workers);
  let targets = selected.map(name => makeTarget(name, worker(state, name)));
  waitReports(targets);
  let live = liveStatus(true);
  if (!names.length) {
    targets = targets.filter(({ w, report }) => inScope(w, false, live) && !report);
  }
  for (const target of targets) target.baseline = target.report?.attempt || 0;

  const quotaEvery = process.env.ORCH_TEST_QUOTA_MS !== undefined ? Number(process.env.ORCH_TEST_QUOTA_MS) : QUOTA_CHECK_MS;
  let lastQuota = -Infinity;
  let pending = targets;
  for (;;) {
    waitReports(pending);
    const now = Date.now();
    let action = false;
    const checkQuota = now - lastQuota >= quotaEvery;
    if (checkQuota) lastQuota = now;
    for (const target of pending) {
      const { w, report } = target;
      const t = live[w.terminal];
      const status = t?.status?.state ?? t?.status;
      const turn = t?.status?.turn ?? t?.turn;
      let outcome = 'pending';
      let detail = w.terminal || '-';
      if (report) {
        outcome = report.outcome;
        detail = report.path;
      } else if (!t) outcome = w.reserved && !w.terminal ? 'pending' : 'gone';
      else if (['finished', 'exited'].includes(t.state)) {
        outcome = t.state;
        detail = `exit ${t.exit_code ?? '?'}`;
      } else if (['blocked', 'finished', 'exited'].includes(status)) outcome = status;
      else if (status === 'idle' || status === 'done') {
        if (status !== target.status || turn !== target.turn) target.idleSince = now;
        if (!['claude', 'codex', 'opencode'].includes(w.agent) || now - target.idleSince >= grace) {
          outcome = 'idle-no-report';
        }
      }
      target.status = status;
      target.turn = turn;
      target.result = { name: target.name, outcome, detail };
      if (['blocked', 'STUCK', 'QUESTION'].includes(outcome)) action = true;
    }
    // Screen reads come last: an outcome already known from state or reports returns at once.
    if (checkQuota && !action) {
      for (const target of pending) {
        const { w, result } = target;
        if (result.outcome !== 'pending' || target.status !== 'working' || w.role === 'orchestrator') continue;
        const line = quotaLine(w.terminal, deadline - Date.now());
        if (line) {
          target.result = { name: target.name, outcome: 'quota', detail: line };
          action = true;
          break;
        }
      }
    }
    pending = pending.filter(target => target.result.outcome === 'pending');
    const remaining = deadline - Date.now();
    if (action || !pending.length || remaining <= 0) {
      const rows = targets.map(target => target.result);
      if (json) console.log(JSON.stringify(rows));
      else {
        for (const r of rows) console.log(`${r.name}  ${r.outcome}  ${r.detail}`);
        if (pending.length) console.log('pending: ' + pending.map(target => target.name).join(', '));
      }
      process.exitCode = action ? 3 : pending.length ? 2 : 0;
      return;
    }
    sleep(Math.min(poll, remaining));
    // Only use a terminal snapshot taken after the reservation was resolved.
    const reservations = pending.filter(({ w }) => w.reserved && !w.terminal);
    const workers = reservations.length ? loadState().workers : null;
    const next = liveStatus(false, live);
    for (const target of reservations) {
      const w = workers[target.name];
      if (!w) target.w = {};
      else if (next !== live && (w.terminal || !w.reserved)) Object.assign(target, makeTarget(target.name, w));
    }
    live = next;
  }
}

export function cmdWait(argv) {
  keepAwake();
  if (argv[0] === 'done') {
    const a = parseArgs(argv.slice(1), { opts: ['timeout'], flags: ['json'] });
    const timeout = Number(a.timeout ?? 540);
    if (!(timeout > 0 && Number.isFinite(timeout))) die('--timeout must be a positive number of seconds');
    return waitDone(a._, timeout, a.json);
  }
  const a = parseArgs(argv, { opts: ['timeout'] });
  const mode = a._[0] || 'any';
  if (!['any', 'all'].includes(mode)) {
    const hint = mode === 'done' ? '' : `; did you mean: herchestra wait done ${mode}`;
    die(`usage: herchestra wait done [<name>...] | wait [any|all] [--timeout S]${hint}`);
  }
  const timeout = Number(a.timeout || 180);
  if (!(timeout > 0)) die('--timeout must be a positive number of seconds');
  if (mode === 'all') { passthrough('hc', ['wait', '--children', 'all', '--timeout', String(timeout)]); return; }

  // `hc wait --children any` also returns news from finished workers it already reported and
  // from terminals that are not this orchestration's workers. Keep only fresh news about our
  // own workers (and messages to us); otherwise wait again until the timeout.
  const deadline = Date.now() + timeout * 1000;
  const live = liveStatus();
  const state = loadState();
  const mine = new Map();
  for (const [name, w] of Object.entries(state.workers)) {
    if (w.terminal && inScope(w, false, live)) mine.set(w.terminal, name);
  }
  const key = c => [c.status, c.turn, c.exit_code, c.reason].join('|');
  let last = null;
  for (;;) {
    const remaining = Math.ceil((deadline - Date.now()) / 1000);
    if (remaining <= 0) break;
    const r = runJson('hc', ['wait', '--children', 'any', '--timeout', String(remaining), '--json'], { allowFail: true });
    if (!r) die('hc wait failed');
    last = r;
    if (r.reason === 'message' || r.from) { console.log(JSON.stringify(r)); return; }
    const children = r.children || [];
    if (!children.length) break; // timeout or nothing to wait for
    const fresh = children.filter(c => mine.has(c.terminal) && (state.workers[mine.get(c.terminal)].lastNews !== key(c)));
    if (fresh.length) {
      updateState(s => {
        for (const c of fresh) { const w = s.workers[mine.get(c.terminal)]; if (w) w.lastNews = key(c); }
      });
      console.log(JSON.stringify({ ...r, children: fresh.map(c => ({ ...c, name: mine.get(c.terminal) })) }));
      return;
    }
    sleep(2000); // only stale news: do not spin
  }
  console.log(JSON.stringify(last && !(last.children || []).length ? last : { ended: false, reason: 'timeout', children: [] }));
}

function preserveLegacyReport(name, worktree) {
  const source = path.join(worktree.path, '.orchestra', `${name}.md`);
  if (!fs.lstatSync(source, { throwIfNoEntry: false })?.isFile()) return;
  const dir = reportsDir(worktree.repo);
  fs.mkdirSync(dir, { recursive: true });
  const dest = path.join(dir, `${name}-legacy.md`);
  const tmp = `${dest}.${process.pid}.tmp`;
  fs.copyFileSync(source, tmp, fs.constants.COPYFILE_EXCL);
  fs.renameSync(tmp, dest);
}

export function cmdCleanup(argv) {
  const a = parseArgs(argv, { flags: ['all', 'any', 'force', 'keep-worktree'] });
  const state = loadState();
  const live = liveStatus(true);
  const names = a.all ? Object.keys(state.workers).filter(n => inScope(state.workers[n], a.any, live)) : a._;
  if (a.all && !names.length) return;
  if (!names.length) die('usage: herchestra cleanup <name...> | --all [--any] [--force] [--keep-worktree]');
  const unknown = names.filter(n => !state.workers[n]);
  if (unknown.length) die(`no worker named ${unknown.join(', ')} in ${statePath()}; nothing was changed`);
  for (const name of names) {
    const w = state.workers[name];
    if (!inScope(w, a.any, live)) {
      die(`worker ${name} is owned by live terminal ${w.owner}; use --any to override`);
    }
  }
  const removed = [];
  for (const name of names) {
    const w = state.workers[name];
    if (w.takenOverFrom && !w.terminal && w.worktree && w.status !== 'launch-unknown') {
      console.log(`${name}: takeover in progress (reservation holds the worktree of ${w.takenOverFrom}); nothing removed. Retry when spawn finishes`);
      process.exitCode = 1;
      continue;
    }
    const t = w.terminal ? live[w.terminal] : null;
    if (t && t.state === 'live') run('hc', ['kill', w.terminal], { allowFail: true });
    if (t) run('hc', ['rm', w.terminal], { allowFail: true });
    let note = w.terminal ? 'terminal removed' : 'reservation removed';
    // a sub-orchestrator's own workers live in its worktree's state: clean them up first
    const subState = w.role === 'orchestrator' && w.worktree
      ? readJsonFile(path.join(w.worktree.path, '.orchestra', 'state.json')) : null;
    if (subState && Object.keys(subState.workers || {}).length) {
      const sub = spawnSync(process.execPath, [CLI_PATH, 'cleanup', '--all', '--any', ...(a.force ? ['--force'] : [])],
        { cwd: w.worktree.path, encoding: 'utf8', windowsHide: true });
      const lines = `${sub.stdout || ''}${sub.stderr || ''}`.trim();
      if (lines) console.log(lines.split(/\r?\n/).map(s => `  ${name}/${s}`).join('\n'));
      if (sub.status !== 0) {
        console.error(`${name}: recursive cleanup failed (${sub.error?.message || sub.signal || sub.status}); record and worktree kept: ${w.worktree.path}`);
        process.exitCode = 1;
        continue;
      }
      note += '; its workers cleaned up';
    }
    if (w.takenOverFrom && w.worktree) {
      note += `; worktree kept (taken over from ${w.takenOverFrom}): ${w.worktree.path}; remove it yourself after checking`;
    } else if (w.worktree && !a['keep-worktree'] && fs.existsSync(w.worktree.path)) {
      const dirty = run('git', ['-C', w.worktree.path, 'status', '--porcelain'], { allowFail: true });
      if (dirty.ok && dirty.out && !a.force) {
        note += `; worktree kept (uncommitted changes): ${w.worktree.path}`;
      } else {
        try { preserveLegacyReport(name, w.worktree); }
        catch (e) {
          console.error(`${name}: cannot preserve legacy report (${e.message}); record and worktree kept: ${w.worktree.path}`);
          process.exitCode = 1;
          continue;
        }
        const r = run('git', ['-C', w.worktree.repo, 'worktree', 'remove', ...(a.force ? ['--force'] : []), w.worktree.path], { allowFail: true });
        if (!r.ok) {
          note += `; worktree not removed: ${r.err}`;
        } else {
          const b = w.worktree.branch;
          const head = w.worktree.baseSha
            ? run('git', ['-C', w.worktree.repo, 'rev-parse', '--verify', '--quiet', `refs/heads/${b}`], { allowFail: true })
            : null;
          if (head?.ok && head.out === w.worktree.baseSha) {
            // compare-and-delete: a commit that lands after rev-parse keeps the branch
            const del = run('git', ['-C', w.worktree.repo, 'update-ref', '-d', `refs/heads/${b}`, w.worktree.baseSha], { allowFail: true });
            note += del.ok ? `; worktree removed (branch ${b} deleted: no commits)` : `; worktree removed (branch ${b} delete failed: ${del.err})`;
          } else {
            note += `; worktree removed (branch ${b} kept)`;
          }
        }
      }
    }
    if (w.worktree && a['keep-worktree'] && !w.takenOverFrom) note += `; worktree kept: to hand it to another worker, take it over with spawn --cwd ${w.worktree.path} BEFORE cleanup`;
    removed.push(name);
    console.log(`${name}: ${note}`);
  }
  // save before touching the window, so a missing window cannot lose the cleanup
  const after = updateState(s => { for (const n of removed) delete s.workers[n]; return s; });

  // close orch tabs that herchestra created and that now hold only their root shell
  const used = new Set(Object.values(after.workers).map(w => w.tab));
  const l = runJson('herdr-app', ['ls'], { allowFail: true });
  if (!l) { console.log('Herdr window not reachable: orch tabs left open'); return; }
  const closed = [];
  const gone = [];
  for (const [tabId, info] of Object.entries(after.tabs || {})) {
    if (used.has(tabId)) continue;
    let tab = null;
    for (const sp of l.spaces || []) for (const tb of sp.tabs || []) if (tb.id === tabId) tab = tb;
    if (!tab) { gone.push(tabId); continue; }
    const others = (tab.terminals || []).filter(t => t.terminal !== info.rootTerminal);
    if (!others.length) {
      run('herdr-app', ['do', 'tab.close', '--id', tabId, '--confirmed', 'true'], { allowFail: true });
      closed.push(tabId);
      console.log(`closed tab ${tab.name || tabId}`);
    }
  }
  if (closed.length || gone.length) updateState(s => { for (const id of [...closed, ...gone]) delete s.tabs[id]; });
}

function briefDiff(repo, range, paths, head, json) {
  // Git emits all raw records first, then numstat records in the same order.
  // NUL separators preserve tabs, newlines and both sides of a rename.
  const fields = run('git', ['-C', repo, 'diff', '--raw', '--numstat', '-z', range, '--', ...paths],
    { maxBuffer: 64 * 1024 * 1024 }).out.split('\0');
  const files = [];
  let i = 0;
  while (fields[i].startsWith(':')) {
    const status = fields[i++].split(' ').at(-1);
    const oldPath = /^[RC]/.test(status) ? fields[i++] : undefined;
    files.push({ status, oldPath, path: fields[i++] });
  }
  const total = { files: files.length, added: 0, removed: 0 };
  for (const file of files) {
    const [added, removed] = fields[i++].split('\t', 2);
    if (file.oldPath !== undefined) i += 2;
    file.added = added === '-' ? null : Number(added);
    file.removed = removed === '-' ? null : Number(removed);
    total.added += file.added ?? 0;
    total.removed += file.removed ?? 0;
  }
  if (json) return console.log(JSON.stringify({ head, files, total }));
  const display = p => /[\x00-\x1f]/.test(p) ? JSON.stringify(p) : p;
  for (const file of files) {
    const from = file.oldPath === undefined ? '' : display(file.oldPath) + ' -> ';
    const counts = file.added === null ? 'binary' : `+${file.added}/-${file.removed}`;
    console.log(`${file.status}  ${from}${display(file.path)}  ${counts}`);
  }
  console.log(`total ${total.files} files  +${total.added}/-${total.removed}  HEAD ${head}`);
}

export function cmdDiff(argv) {
  const a = parseArgs(argv, { flags: ['full', 'brief', 'json'] });
  const [name, ...paths] = a._;
  const summary = a.brief || a.json;
  const pathCount = argv.includes('--') ? argv.length - argv.indexOf('--') - 1 : 0;
  if (!name || (a.full && summary) || (!summary && paths.length !== pathCount)) {
    die('usage: herchestra diff <name> [--full | --brief [--json]] [-- <path>...]');
  }
  const { worktree } = worker(loadState(), name);
  if (!worktree) die(`${name} has no worktree`);
  const { repo, branch } = worktree;
  const base = worktree.base || 'main';
  if (summary) {
    const head = run('git', ['-C', repo, 'rev-parse', '--verify', `refs/heads/${branch}`]).out;
    return briefDiff(repo, `${base}...${head}`, paths, head, a.json);
  }
  console.log(run('git', ['-C', repo, 'log', '--oneline', `${base}..${branch}`, '--', ...paths], { allowFail: true }).out || '(no commits yet)');
  const uncommitted = run('git', ['-C', worktree.path, 'status', '--porcelain', '--', ...paths], { allowFail: true }).out;
  if (uncommitted) console.log(`uncommitted in worktree:\n${uncommitted}`);
  const format = a.full || paths.length ? [] : ['--stat'];
  passthrough('git', ['-C', repo, 'diff', ...format, `${base}...${branch}`, '--', ...paths]);
}

// Tracked paths that differ from HEAD (staged, unstaged, renamed). `-z` keeps spaces and
// non-ASCII paths verbatim and NUL-separated, so nothing is quoted or split by line breaks.
// `staged` is true when the index differs from HEAD; `git merge` refuses any such index.
function porcelainTrackedPaths(repo) {
  const r = spawnSync('git', ['-C', repo, 'status', '--porcelain', '-z', '--untracked-files=no'],
    { encoding: 'utf8', windowsHide: true });
  if (r.error || r.status !== 0) return null;
  const fields = (r.stdout || '').split('\0');
  const entries = [];
  for (let i = 0; i < fields.length; i++) {
    const field = fields[i];
    if (!field) continue; // trailing NUL
    const status = field.slice(0, 2);
    const staged = status[0] !== ' ';
    entries.push({ path: field.slice(3), staged });
    if (status[0] === 'R' || status[0] === 'C' || status[1] === 'R' || status[1] === 'C') {
      const oldPath = fields[++i];
      if (oldPath) entries.push({ path: oldPath, staged });
    }
  }
  return entries;
}

function diffNameOnly(repo, range) {
  // --no-renames: report a rename as delete+add so the source path is not missed by the
  // overlap check. Git already emits forward slashes on every platform, so no normalization.
  const r = spawnSync('git', ['-C', repo, 'diff', '--name-only', '--no-renames', '-z', range],
    { encoding: 'utf8', windowsHide: true });
  if (r.error || r.status !== 0) return null;
  return (r.stdout || '').split('\0').filter(Boolean);
}

// Up to 10 lines for a refusal message, then "... and N more".
function dirtyPaths(lines) {
  lines = Array.isArray(lines) ? lines : String(lines || '').split('\n').filter(Boolean);
  const more = lines.length > 10 ? `\n... and ${lines.length - 10} more` : '';
  return lines.slice(0, 10).map(l => `  ${l}`).join('\n') + more;
}

export function cmdMerge(argv) {
  const a = parseArgs(argv, { opts: ['check', 'message'] });
  const [name] = a._;
  if (!name) die('usage: herchestra merge <name> [--check "<command>"] [--message <m>]');
  const w = worker(loadState(), name);
  if (!w.worktree) die(`${name} has no worktree`);
  const repo = w.worktree.repo;
  const dirtyWt = run('git', ['-C', w.worktree.path, 'status', '--porcelain'], { allowFail: true }).out;
  if (dirtyWt) die(`${name} has uncommitted changes in ${w.worktree.path}: ask the worker to commit, or commit them yourself\n${dirtyPaths(dirtyWt)}`);
  const dirty = porcelainTrackedPaths(repo);
  if (dirty === null) die('cannot read the main checkout status: merge refused');
  // Allow unstaged tracked changes confined to .orchestra/ (the orchestrator keeps its run
  // log there), as long as the merge does not touch the same paths. A staged change would
  // make `git merge` refuse the index, so keep rejecting it.
  const underOrchestra = p => p === '.orchestra' || p.startsWith('.orchestra/');
  // Only the entries that actually block are listed.
  const dirtyCheckout = (blockers) => die(`the main checkout has uncommitted changes: commit or stash them first\n${dirtyPaths(blockers.map(e => `${e.staged ? 'staged' : 'modified'}: ${e.path}`))}`);
  const blocking = dirty.filter(e => e.staged || !underOrchestra(e.path));
  if (blocking.length) dirtyCheckout(blocking);
  const cur = run('git', ['-C', repo, 'rev-parse', '--abbrev-ref', 'HEAD']).out;
  const base = w.worktree.base || 'main';
  if (cur !== base) die(`main checkout is on ${cur}, but ${name} branched from ${base}: switch first`);
  const ahead = run('git', ['-C', repo, 'rev-list', '--count', `${cur}..${w.worktree.branch}`], { allowFail: true }).out;
  if (ahead === '0') die(`${w.worktree.branch} has no commits that ${cur} lacks: nothing to merge`);
  if (dirty.length) {
    const changed = diffNameOnly(repo, `${cur}...${w.worktree.branch}`);
    if (changed === null) die('cannot read the branch diff: merge refused');
    const branchPaths = new Set(changed);
    const overlap = dirty.filter(e => branchPaths.has(e.path));
    if (overlap.length) dirtyCheckout(overlap);
  }
  const before = run('git', ['-C', repo, 'rev-parse', 'HEAD']).out;
  const msg = a.message || `Merge ${w.worktree.branch}`;
  const m = run('git', ['-C', repo, 'merge', '--no-ff', '-m', msg, w.worktree.branch], { allowFail: true });
  if (!m.ok) {
    run('git', ['-C', repo, 'merge', '--abort'], { allowFail: true });
    die(`merge of ${w.worktree.branch} failed and was aborted:\n${m.out}\n${m.err}`);
  }
  console.log(`merged ${w.worktree.branch} into ${cur}`);
  if (a.check) {
    let shell;
    if (process.platform === 'win32') shell = ['powershell', ['-NoProfile', '-Command', a.check]];
    else if (spawnSync('bash', ['-c', 'true'], { stdio: 'ignore' }).status === 0) shell = ['bash', ['--noprofile', '--norc', '-o', 'pipefail', '-c', `set -o pipefail\n${a.check}`]];
    else {
      console.error('herchestra: bash not found; sh may not support pipefail, so a pipeline\'s exit status is its last command\'s');
      shell = ['sh', ['-c', `if (set -o pipefail) 2>/dev/null; then set -o pipefail; fi\n${a.check}`]];
    }
    const start = performance.now();
    const checkEnv = { ...process.env };
    if (shell[0] === 'bash') { delete checkEnv.BASH_ENV; delete checkEnv.ENV; } // a startup file could undo pipefail
    const r = spawnSync(shell[0], shell[1], { cwd: repo, stdio: 'inherit', windowsHide: true, env: checkEnv });
    const seconds = ((performance.now() - start) / 1000).toFixed(1);
    if (r.status !== 0) {
      // single quotes keep $ and backticks literal in sh and PowerShell
      // PowerShell also ends single-quoted strings at curly quotes (U+2018..U+201B): double each one
      const q = process.platform === 'win32' ? `'${repo.replace(/['\u2018\u2019\u201A\u201B]/g, c => c + c)}'` : `'${repo.replaceAll("'", "'\\''")}'`;
      die(`check failed in ${seconds}s after merge (exit ${r.status}). Undo with: git -C ${q} reset --keep ${before}\nIf that refuses, read its error. Do not use reset --hard until you have copied every local file you want to keep (.orchestra/ included, even if ignored) outside the checkout: it discards all tracked changes and overwrites untracked and ignored files in the way.`);
    }
    console.log(`check passed in ${seconds}s`);
  }
}
