// Orchestra state file (.orchestra/state.json) and its lock.

import fs from 'node:fs';
import path from 'node:path';

import { die, run, sleep } from './util.mjs';

export function stateRoot(cwd = process.cwd()) {
  const r = run('git', ['-C', cwd, 'rev-parse', '--show-toplevel'], { allowFail: true });
  return r.ok && r.out ? path.resolve(r.out) : path.resolve(cwd);
}

export function reportsDir(cwd = process.cwd()) {
  const common = run('git', ['-C', cwd, 'rev-parse', '--git-common-dir'], { allowFail: true });
  const root = common.ok && common.out ? path.dirname(path.resolve(cwd, common.out)) : stateRoot(cwd);
  return path.join(root, '.orchestra', 'reports');
}

export function statePath() {
  return path.join(stateRoot(), '.orchestra', 'state.json');
}

export function stripBom(s) { return s.replace(/^\uFEFF/, ''); }

export function loadState({ bestEffort = false } = {}) {
  let text;
  try { text = fs.readFileSync(statePath(), 'utf8'); }
  catch (e) { if (e.code === 'ENOENT') return { version: 1, workers: {}, tabs: {} }; throw e; }
  try {
    const s = JSON.parse(stripBom(text));
    s.workers = s.workers || {}; s.tabs = s.tabs || {};
    return s;
  } catch (e) {
    if (bestEffort) throw e;
    die(`cannot parse ${statePath()} (${e.message}); fix or remove it`);
  }
}

// Parallel `herchestra spawn` calls are common: serialize read-modify-write with a lock file.
export function withStateLock(fn, lock = statePath() + '.lock', { bestEffort = false } = {}) {
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  const deadline = Date.now() + 15000;
  const token = `${process.pid}-${Date.now()}-${Math.random()}`;
  let fd = null;
  while (fd === null) {
    try { fd = fs.openSync(lock, 'wx'); fs.writeSync(fd, token); }
    catch (e) {
      if (e.code !== 'EEXIST') throw e;
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 300000) fs.unlinkSync(lock); } catch { /* gone */ }
      if (bestEffort) throw new Error(`state is locked (${lock})`);
      if (Date.now() > deadline) die(`state is locked by another herchestra (${lock}); remove it if no herchestra is running`);
      sleep(100);
    }
  }
  let released = false;
  const release = () => {
    if (released) return;
    released = true;
    try { fs.closeSync(fd); } catch { /* ok */ }
    try { if (fs.readFileSync(lock, 'utf8') === token) fs.unlinkSync(lock); } catch { /* ok */ }
  };
  process.once('exit', release); // die() inside fn exits the process
  try { return fn(); } finally { release(); }
}

// read the latest state, apply mutate(state), write it back atomically
// Optional updates can skip lock contention and catch errors instead of exiting.
export function updateState(mutate, options) {
  return withStateLock(() => {
    const s = loadState(options);
    const r = mutate(s);
    saveState(s);
    return r;
  }, undefined, options);
}

export function saveState(s) {
  const p = statePath();
  fs.mkdirSync(path.dirname(p), { recursive: true });
  const tmp = `${p}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(s, null, 2) + '\n');
  fs.renameSync(tmp, p);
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
