import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function checks(git, os) {
  const modules = git('ls-tree', '-r', '--name-only', '-z', 'HEAD', 'bin/lib')
    .toString().split('\0').filter(f => f.endsWith('.mjs')).sort();
  return [
    ...['bin/herchestra.mjs', 'bin/orch.mjs', ...modules, 'install.mjs'].map(file => ({
      name: 'syntax', step: 'syntax', argv: ['node', '--check', file],
    })),
    { name: 'tests', step: 'tests', argv: ['node', '--test'] },
    { name: 'installer', step: 'installer', argv: ['sh', 'tests/install.test.sh'], skip: os === 'win32' && 'POSIX only' },
    { name: 'shellcheck-install', step: 'shellcheck', argv: ['shellcheck', '--exclude=SC2016', 'install.sh'], optional: true },
    { name: 'shellcheck-orch', step: 'shellcheck', argv: ['shellcheck', 'bin/orch'], optional: true },
    { name: 'plugin', step: 'plugin', argv: ['claude', 'plugin', 'validate', '.'], optional: true },
  ];
}

// Default time limit in seconds per step.
export const DEFAULT_TIMEOUTS = { syntax: 60, tests: 900, installer: 600, shellcheck: 60, plugin: 120 };
export const MAX_TIMEOUT = 2147483; // Node timer limit in seconds
export const STEPS = Object.keys(DEFAULT_TIMEOUTS);

// Runs one command in its own process group and kills the whole tree on timeout.
// spawnSync cannot do this: grandchildren keep the output pipes open after the child is killed.
const RUNNER = `
const { spawn, spawnSync } = require('node:child_process');
let input = '';
process.stdin.setEncoding('utf8');
process.stdin.on('data', d => { input += d; });
process.stdin.on('end', () => {
  const { tool, args, options, timeout, parentPid } = JSON.parse(input);
  const out = [], err = [];
  const result = { status: null, signal: null, timedOut: false };
  let finished = false;
  const finish = () => {
    if (finished) return;
    finished = true;
    clearTimeout(timer);
    result.stdout = Buffer.concat(out).toString('utf8');
    result.stderr = Buffer.concat(err).toString('utf8');
    process.stdout.write(JSON.stringify(result), () => process.exit(0));
  };
  const win = process.platform === 'win32';
  const child = spawn(tool, args, { ...options, detached: !win, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.on('data', d => out.push(d));
  child.stderr.on('data', d => err.push(d));
  child.on('error', e => { result.error = { code: e.code, message: e.message }; finish(); });
  child.on('close', (status, signal) => { result.status = status; result.signal = signal; finish(); });
  const killTree = () => {
    try {
      if (win) spawnSync('taskkill', ['/T', '/F', '/PID', String(child.pid)], { windowsHide: true });
      else process.kill(-child.pid, 'SIGKILL');
    } catch {}
  };
  const timer = setTimeout(() => {
    result.timedOut = true;
    killTree();
    setTimeout(finish, 2000);
  }, timeout);
  // Stop the check when verify is interrupted: kill its group, then die by the same signal.
  for (const signal of ['SIGINT', 'SIGTERM']) {
    process.on(signal, () => { killTree(); process.removeAllListeners(signal); process.kill(process.pid, signal); });
  }
  // verify blocks in spawnSync and cannot run handlers, so also watch for it disappearing.
  const ppid = process.ppid;
  setInterval(() => {
    let gone = process.ppid !== ppid;
    try { process.kill(parentPid, 0); } catch (e) { if (e.code !== 'EPERM') gone = true; }
    if (gone) { killTree(); process.exit(1); }
  }, 250).unref();
});
`;

function spawnTimed(tool, args, options) {
  if (!options.timeout) return spawnSync(tool, args, options);
  const { timeout, cwd, windowsHide, windowsVerbatimArguments } = options;
  const run = spawnSync(process.execPath, ['-e', RUNNER], {
    encoding: 'utf8', maxBuffer: Infinity, windowsHide: true,
    input: JSON.stringify({ tool, args, timeout, parentPid: process.pid, options: { cwd, windowsHide, windowsVerbatimArguments } }),
  });
  if (run.error) return run;
  if (run.signal === 'SIGINT' || run.signal === 'SIGTERM') process.kill(process.pid, run.signal);
  try {
    return JSON.parse(run.stdout);
  } catch {
    return { status: null, stdout: run.stdout, stderr: run.stderr, error: { code: 'ERUNNER', message: 'verify runner failed' } };
  }
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function execute([tool, ...args], cwd, os = process.platform, spawn = spawnTimed, timeoutMs) {
  const options = { cwd, windowsHide: true, encoding: 'utf8', maxBuffer: Infinity };
  const timed = timeoutMs ? { timeout: timeoutMs } : {};
  // Resolve Windows tools before launching them so a local executable cannot shadow PATH.
  if (os === 'win32' && (tool === 'claude' || tool === 'shellcheck')) {
    const win = path.win32;
    const system = win.join(process.env.SystemRoot || 'C:\\Windows', 'System32');
    const found = spawn(win.join(system, 'where.exe'), [tool], options);
    if (found.error) return found;
    const excluded = [cwd, process.cwd(), fileURLToPath(new URL('../', import.meta.url))];
    const program = found.status === 0 && found.stdout.split(/\r?\n/).find(file =>
      win.isAbsolute(file) && !excluded.some(dir => win.relative(dir, win.dirname(file)) === ''));
    if (!program) return { status: null, error: { code: 'ENOENT' } };
    if (/\.(cmd|bat)$/i.test(program)) {
      // /s strips the outer quotes. Keep the shim path quoted inside the command.
      return spawn(win.join(system, 'cmd.exe'), ['/d', '/s', '/c', `""${program}" ${args.join(' ')}"`],
        { ...options, ...timed, windowsVerbatimArguments: true });
    }
    return spawn(program, args, { ...options, ...timed });
  }
  return spawn(tool === 'node' ? process.execPath : tool, args, { ...options, ...timed });
}

function versionOf(tool, exec, cwd) {
  if (tool === 'node') return process.version;
  const result = exec([tool, '--version'], cwd, 10000);
  if (result.timedOut) return 'unknown';
  if (result.status !== 0) return null;
  const output = result.stdout.trim();
  return output.match(/^version:\s*(.+)$/im)?.[1] ?? output.split(/\r?\n/)[0];
}

function detail(c) {
  if (c.status === 'timeout') return ` (limit ${c.timeoutSeconds}s, elapsed ${c.durationMs / 1000}s)`;
  if (c.skipReason === 'user') return ' by user';
  return c.skipReason ? ' (' + c.skipReason + ')' : '';
}

function summary({ head, base, mergeBase, checks }) {
  const syntax = checks.filter(c => c.name === 'syntax');
  const bad = syntax.filter(c => c.status === 'fail' || c.status === 'timeout').map(c => c.argv[2]);
  const syntaxStatus = syntax.some(c => c.status === 'timeout') ? 'timeout' : 'fail';
  const syntaxSkipped = syntax.length && syntax.every(c => c.skipReason === 'user');
  return [
    `# Verification ${head}`,
    `Base: ${base} (merge base ${mergeBase})`,
    `- node --check (${syntax.length} files): ${syntaxSkipped ? 'skipped by user' : bad.length ? syntaxStatus + ' ' + bad.join(', ') : 'pass'}`,
    ...checks.filter(c => c.name !== 'syntax').map(c => `- ${c.argv.join(' ')}: ${c.status}${detail(c)}`),
    `Total: ${checks.reduce((ms, check) => ms + check.durationMs, 0) / 1000}s`,
  ].join('\n') + '\n';
}

function parseBody(file) {
  const body = readFileSync(file, 'utf8');
  const eol = body.match(/\r?\n/)?.[0] ?? '\n';
  const lines = body.split(/\r?\n/);
  const section = [];
  let heading = -1;
  let block;
  let end = lines.length;
  for (let i = 0; i < lines.length; i++) {
    const fence = lines[i].match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
    if (fence) {
      const close = new RegExp(`^ {0,3}${fence[0]}{${fence.length},}\\s*$`);
      const start = i + 1;
      while (++i < lines.length && !close.test(lines[i])) {}
      if (i === lines.length) {
        if (heading < 0) throw new Error('Cannot insert ## 검증 증거 inside an unclosed code fence.');
        throw new Error('Unclosed code fence in PR verification section.');
      }
      if (heading >= 0 && !block && lines[start].startsWith('# Verification ')) {
        block = { start, length: i - start };
      }
      continue;
    }
    if (heading < 0) {
      if (/^ {0,3}##[ \t]+검증(?: 증거)?(?:[ \t]+#+)?\s*$/.test(lines[i])) heading = i;
      continue;
    }
    if (/^ {0,3}#{1,2}(?:\s|$)/.test(lines[i])) {
      end = i;
      break;
    }
    section.push(i);
  }
  while (end && !lines[end - 1].trim()) end--;
  const attribution = /^(?:🤖\s*)?Generated (?:with|by)\s/i.test(lines[end - 1]?.trim());
  if (attribution) end--;
  if (heading < 0) {
    const gap = end && lines[end - 1].trim() ? [''] : [];
    lines.splice(end, 0, ...gap, '## 검증 증거', '', ...(attribution ? [''] : []));
    heading = end + gap.length;
    end = heading + 2;
  }
  return { lines, eol, heading, section, block, end };
}

function updateBody(file, evidence, markdown, jsonPath) {
  const { head, mergeBase, patchHash, os, node, checks } = evidence;
  const { lines, eol, heading, section, block, end } = parseBody(file);
  const fields = new Map([
    ['증거 JSON 경로', jsonPath],
    ['검증 요약', ['pass', 'fail', 'skipped'].map(status =>
      `${status} ${checks.filter(c => c.status === status).length}`).join(', ')],
    ['검증한 HEAD SHA', head],
    ['mergeBase', mergeBase],
    ['patchHash', patchHash],
    ['OS / Node 버전', `${os} / ${node}`],
  ]);
  const summaryLines = markdown.trimEnd().split('\n');
  // Older bodies use a bare path as the entire evidence field.
  const prefix = jsonPath.slice(0, jsonPath.lastIndexOf('/') + 1);
  const hasLabel = section.some(i => lines[i].startsWith('- 증거 JSON 경로:'));
  // Multiple bare paths may refer to workers or earlier revisions. Preserve them all.
  const paths = hasLabel ? [] : section.filter(i =>
    lines[i].startsWith(prefix) && /^[\da-f]{40}\.json$/i.test(lines[i].slice(prefix.length)));
  const legacyPath = paths.length === 1 ? paths[0] : undefined;
  let lastField = -1;
  for (const i of section) {
    const label = lines[i].match(/^- ([^:]+):/)?.[1];
    if (label === '증거 JSON 경로' || fields.has(label)) {
      lines[i] = `- ${label}: ${fields.get(label) ?? jsonPath}`;
      fields.delete(label);
      lastField = i;
    } else if (i === legacyPath) {
      lines[i] = jsonPath;
      fields.delete('증거 JSON 경로');
      lastField = i;
    }
  }
  const missing = [];
  if (!/검증 증거/.test(lines[heading])) {
    for (const [label, value] of fields) missing.push(`- ${label}: ${value}`);
  } else if (fields.has('증거 JSON 경로')) {
    missing.push(`- 증거 JSON 경로: ${jsonPath}`);
  }
  const at = lastField >= 0 ? lastField + 1 : block ? block.start - 1 : end;
  if (!block) missing.push('', '```', ...summaryLines, '```');
  // Apply edits from the bottom up so field positions survive a resized block.
  if (block && at > block.start) lines.splice(at, 0, ...missing);
  if (block) lines.splice(block.start, block.length, ...summaryLines);
  if (!block || at <= block.start) lines.splice(at, 0, ...missing);

  const temp = path.join(path.dirname(file), `.verify-${randomUUID()}.tmp`);
  try {
    writeFileSync(temp, lines.join(eol), { flag: 'wx', mode: statSync(file).mode });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

export function verify({ cwd = process.cwd(), base = 'main', out = '.orchestra/verify', body,
  os = process.platform, timeouts = {}, skip = [], progress = line => process.stderr.write(line + '\n'),
  exec = (argv, dir, ms) => execute(argv, dir, os, undefined, ms) } = {}) {
  for (const step of [...Object.keys(timeouts), ...skip]) {
    if (!STEPS.includes(step)) throw new Error(`Unknown step "${step}". Steps: ${STEPS.join(', ')}`);
  }
  for (const [step, seconds] of Object.entries(timeouts)) {
    if (!(seconds > 0 && seconds <= MAX_TIMEOUT)) throw new Error(`Invalid timeout for ${step}: 1..${MAX_TIMEOUT} seconds`);
  }
  const limits = { ...DEFAULT_TIMEOUTS, ...timeouts };
  const git = (...args) => execFileSync('git', args, { cwd, maxBuffer: Infinity, windowsHide: true, stdio: 'pipe' });
  const dir = path.resolve(cwd, out);
  const relative = path.relative(cwd, dir).split(path.sep).join('/');
  const outputPrefix = '?? ' + relative + '/';
  function cleanHead() {
    // Keep tracked changes visible even under out. Disable renames for one path per record.
    const entries = git('status', '--porcelain', '--untracked-files=all', '-z', '--no-renames')
      .toString().split('\0');
    if (entries.some(entry => entry && !entry.startsWith(outputPrefix))) {
      throw new Error('Uncommitted changes or untracked files. Commit or stash them before verification.');
    }
    return git('rev-parse', 'HEAD').toString().trim();
  }

  const head = cleanHead();
  const mergeBase = git('merge-base', '--', base, head).toString().trim();
  const patchHash = sha256(git('-c', 'core.quotePath=true', 'diff', '--no-ext-diff', '--no-textconv',
    '--no-color', '--full-index', '--unified=3', '--diff-algorithm=myers', '--no-renames',
    '--src-prefix=a/', '--dst-prefix=b/', `${mergeBase}..${head}`));
  const versions = new Map();
  const logs = new Map();

  const plan = checks(git, os);
  const logName = (i, name) => `${head}/${i + 1}-${name}.log`;
  const bodyFile = body && realpathSync(path.resolve(cwd, body));
  if (bodyFile) {
    const source = statSync(bodyFile, { bigint: true });
    if (!source.isFile()) throw new Error('PR body must be a file.');
    const outputs = [head + '.json', head + '.md', ...plan.map(({ name }, i) => logName(i, name))];
    for (const output of outputs) {
      const target = statSync(path.join(dir, output), { bigint: true, throwIfNoEntry: false });
      if (target && target.dev === source.dev && target.ino === source.ino) {
        throw new Error('PR body cannot also be a verification output.');
      }
    }
    parseBody(bodyFile);
  }

  const results = plan.map(({ name, step, argv, skip: platformSkip, optional }, i) => {
    const label = name === 'syntax' ? `syntax ${argv[2]}` : name;
    const userSkip = skip.includes(step);
    const timeoutSeconds = limits[step];
    const skipNow = userSkip ? 'user' : platformSkip;
    if (!skipNow) progress(`[verify] ${label} ...`);
    const start = performance.now();
    const result = skipNow ? null : exec(argv, cwd, timeoutSeconds * 1000);
    const durationMs = Math.round(performance.now() - start);
    let skipReason = skipNow || null;
    if (optional && result?.error) {
      if (result.error.code === 'ENOENT') skipReason = 'not installed';
      else if (os === 'win32') skipReason = 'cannot start: ' + result.error.code;
    }
    const timedOut = Boolean(result?.timedOut);
    const exitCode = result?.status ?? null;
    const status = skipReason ? 'skipped' : timedOut ? 'timeout' :
      !result?.error && exitCode === 0 ? 'pass' : 'fail';
    if (!skipReason) {
      progress(`[verify] ${label} ${status} ${Math.round(durationMs / 100) / 10}s`);
    }
    const tool = argv[0];
    if (!skipReason && !versions.has(tool)) versions.set(tool, versionOf(tool, exec, cwd));
    const log = skipReason ? `Skipped: ${skipReason}\n` :
      [result.stdout, result.stderr, result.error?.message, result.signal,
        timedOut && `Timed out after ${timeoutSeconds}s (elapsed ${durationMs / 1000}s); process group terminated (best effort).`]
        .filter(Boolean).join('\n');
    // Log paths are relative to the evidence files so the directory can be shared.
    const logPath = logName(i, name);
    logs.set(logPath, log);
    return { name, argv, toolVersion: versions.get(tool) ?? null, exitCode, durationMs,
      status, skipReason, timedOut, ...(timedOut ? { timeoutSeconds } : {}), logPath, logSha256: sha256(log) };
  });

  if (cleanHead() !== head) throw new Error('HEAD changed during verification. Run again.');
  const evidence = { schemaVersion: 1, base, mergeBase, head, patchHash, os, node: process.version,
    timestamp: new Date().toISOString(), checks: results };
  const json = JSON.stringify(evidence, null, 2) + '\n';
  const markdown = summary(evidence);
  mkdirSync(path.join(dir, head), { recursive: true });
  for (const [file, log] of logs) writeFileSync(path.join(dir, file), log);
  writeFileSync(path.join(dir, head + '.json'), json);
  writeFileSync(path.join(dir, head + '.md'), markdown);
  const exitCode = results.some((c, i) => c.status === 'fail' || c.status === 'timeout' ||
    (c.skipReason === 'user' && !plan[i].optional)) ? 1 : 0;
  if (!exitCode && bodyFile) updateBody(bodyFile, evidence, markdown, path.posix.join(relative, head + '.json'));
  return { json, markdown, exitCode };
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  try {
    const args = {};
    const argv = process.argv.slice(2);
    while (argv.length) {
      const flag = argv.shift();
      if (flag === '--json') args.json = true;
      else if (flag === '--skip' && argv[0] && !argv[0].startsWith('--')) (args.skip ??= []).push(argv.shift());
      else if (flag === '--timeout' && /^[a-z]+=\d+(\.\d+)?$/.test(argv[0] ?? '') && Number(argv[0].split('=')[1]) > 0 &&
        Number(argv[0].split('=')[1]) <= MAX_TIMEOUT) {
        const [step, seconds] = argv.shift().split('=');
        (args.timeouts ??= {})[step] = Number(seconds);
      }
      else if (['--base', '--out', '--body'].includes(flag) && argv[0] && !argv[0].startsWith('--')) {
        args[flag.slice(2)] = argv.shift();
      } else throw new Error('Usage: node scripts/verify.mjs [--base main] [--out .orchestra/verify] [--body <file>] [--timeout <step>=<seconds>]... [--skip <step>]... [--json]');
    }
    const result = verify(args);
    process.stdout.write(args.json ? result.json : result.markdown);
    process.exitCode = result.exitCode;
  } catch (error) {
    console.error('verify: ' + error.message);
    const stderr = error.stderr?.toString().trimEnd();
    if (stderr && !error.message.trimEnd().endsWith(stderr)) console.error(stderr);
    process.exitCode = 1;
  }
}
