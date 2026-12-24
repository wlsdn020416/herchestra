// Small utilities: process helpers, argument parsing.

import { spawn as nodeSpawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

export function die(msg, code = 1) {
  process.stderr.write(`herchestra: ${msg}\n`);
  process.exit(code);
}

export function sleep(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

export function run(cmd, args, opts = {}) {
  const r = spawnSync(cmd, args, { encoding: 'utf8', windowsHide: true, ...opts });
  if (r.error) {
    if (opts.allowFail) return { ok: false, out: '', err: String(r.error.message), timedOut: r.error.code === 'ETIMEDOUT' };
    die(`cannot run ${cmd}: ${r.error.message}`);
  }
  const res = { ok: r.status === 0, code: r.status, out: (r.stdout || '').trim(), err: (r.stderr || '').trim() };
  if (!res.ok && !opts.allowFail) die(`${cmd} ${args.join(' ')} failed: ${res.err || res.out}`);
  return res;
}

export function runJson(cmd, args, opts = {}) {
  const r = run(cmd, args, opts);
  if (!r.ok) return null;
  try { return JSON.parse(r.out); } catch { return null; }
}

export function passthrough(cmd, args) {
  const r = spawnSync(cmd, args, { stdio: 'inherit', windowsHide: true });
  if (r.error) die(`cannot run ${cmd}: ${r.error.message}`);
  process.exit(r.status ?? 1);
}

export function findOnPath(name) {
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

let showHelp;
export function setHelp(fn) {
  showHelp = fn;
}

// Only scan entire argument lists for commands without option values or free text.
export function checkHelp(argv) {
  for (const arg of argv) {
    if (arg === '--') break;
    if (arg === '--help' || arg === '-h') showHelp?.();
  }
}

export function parseArgs(argv, spec) {
  // spec: { flags: ['worktree'], opts: ['model'], multi: ['agent-arg'] }
  // spec.stopAfter: once that many positionals are read, the next positional and everything
  // after it are positional too (so task words like --verbose are not taken as options)
  const hint = `; see herchestra ${process.argv[2]} --help`;
  const out = { _: [] };
  for (const m of spec.multi || []) out[m] = [];
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (spec.stopAfter !== undefined && out._.length > spec.stopAfter) { out._.push(...argv.slice(i)); break; }
    if (a === '--') { out._.push(...argv.slice(i + 1)); break; }
    if (a === '--help' || a === '-h') {
      // Reports still accept trailing options after the summary starts.
      if (spec.helpBefore !== undefined && out._.length >= spec.helpBefore) { out._.push(a); continue; }
      showHelp?.();
    }
    if (a.startsWith('--')) {
      const key = a.slice(2);
      if ((spec.flags || []).includes(key)) { out[key] = true; continue; }
      if ((spec.opts || []).includes(key) || (spec.multi || []).includes(key)) {
        const v = argv[++i];
        if (v === undefined) die(`--${key} needs a value${hint}`);
        if ((spec.multi || []).includes(key)) out[key].push(v); else out[key] = v;
        continue;
      }
      die(`unknown option ${a}${hint}`);
    }
    out._.push(a);
  }
  return out;
}

export function me() {
  const id = process.env.HC_TERMINAL_ID;
  if (!id) die('HC_TERMINAL_ID is not set: run herchestra inside a Herdr terminal');
  return id;
}

export function readText(p) { try { return fs.readFileSync(p, 'utf8'); } catch { return null; } }

export function resolveProgram(name) {
  if (process.platform !== 'win32') return { prefix: [name], batch: false };
  const found = findOnPath(name);
  if (!found || !/\.(cmd|bat)$/i.test(found)) return { prefix: [name], batch: false };
  try {
    const dir = path.dirname(found);
    const text = fs.readFileSync(found, 'utf8');
    const abs = p => path.normalize(p.replace(/%~?dp0%?\\?/i, dir + path.sep));
    const quoted = [...text.matchAll(/"(%~?dp0%?[^"]*?)"/gi)].map(m => m[1]);
    // a native executable; skip node.exe, which npm shims reference as the interpreter
    for (const q of quoted) {
      if (/\.exe$/i.test(q) && path.basename(abs(q)).toLowerCase() !== 'node.exe' && fs.existsSync(abs(q))) {
        return { prefix: [abs(q)], batch: false };
      }
    }
    // a node script shim: run node with the script directly
    for (const q of quoted) {
      if (/\.[cm]?js$/i.test(q) && fs.existsSync(abs(q))) {
        const localNode = path.join(dir, 'node.exe');
        return { prefix: [fs.existsSync(localNode) ? localNode : process.execPath, abs(q)], batch: false };
      }
    }
    // an extensionless script with a node shebang (some npm packages ship their bin like this)
    for (const q of quoted) {
      const f = abs(q);
      if (/\.[a-z0-9]+$/i.test(path.basename(f)) || !fs.existsSync(f) || !fs.statSync(f).isFile()) continue;
      const head = fs.readFileSync(f, 'utf8').slice(0, 200).split(/\r?\n/)[0];
      if (/^#!.*\bnode\b/.test(head)) {
        const localNode = path.join(dir, 'node.exe');
        return { prefix: [fs.existsSync(localNode) ? localNode : process.execPath, f], batch: false };
      }
    }
  } catch { /* fall through */ }
  return { prefix: [name], batch: true };
}

// On macOS, keep the machine awake while this process runs (caffeinate exits with it via -w).
export function keepAwake({ platform = process.platform, env = process.env, spawn = nodeSpawn, pid = process.pid } = {}) {
  if (platform !== 'darwin' || env.HERCHESTRA_NO_KEEP_AWAKE === '1') return;
  try {
    const child = spawn('caffeinate', ['-i', '-w', String(pid)], { detached: true, stdio: 'ignore' });
    if (child && typeof child.on === 'function') child.on('error', () => {});
    if (child && typeof child.unref === 'function') child.unref();
  } catch { /* ignore */ }
}
