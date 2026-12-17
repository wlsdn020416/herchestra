import { execFileSync, spawnSync } from 'node:child_process';
import { createHash, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, realpathSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

function checks(git, os) {
  const modules = git('ls-tree', '-r', '--name-only', '-z', 'HEAD', 'bin/lib')
    .toString().split('\0').filter(f => f.endsWith('.mjs')).sort();
  return [
    ...['bin/orch.mjs', ...modules, 'install.mjs'].map(file => ({
      name: 'syntax', argv: ['node', '--check', file],
    })),
    { name: 'tests', argv: ['node', '--test'] },
    { name: 'installer', argv: ['sh', 'tests/install.test.sh'], skip: os === 'win32' && 'POSIX only' },
    { name: 'shellcheck-install', argv: ['shellcheck', '--exclude=SC2016', 'install.sh'], optional: true },
    { name: 'shellcheck-orch', argv: ['shellcheck', 'bin/orch'], optional: true },
    { name: 'plugin', argv: ['claude', 'plugin', 'validate', '.'], optional: true },
  ];
}

const sha256 = bytes => createHash('sha256').update(bytes).digest('hex');

export function execute([tool, ...args], cwd, os = process.platform, spawn = spawnSync) {
  const options = { cwd, windowsHide: true, encoding: 'utf8', maxBuffer: Infinity };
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
        { ...options, windowsVerbatimArguments: true });
    }
    return spawn(program, args, options);
  }
  return spawn(tool === 'node' ? process.execPath : tool, args, options);
}

function versionOf(tool, exec, cwd) {
  if (tool === 'node') return process.version;
  const result = exec([tool, '--version'], cwd);
  if (result.status !== 0) return null;
  const output = result.stdout.trim();
  return output.match(/^version:\s*(.+)$/im)?.[1] ?? output.split(/\r?\n/)[0];
}

function summary({ head, base, mergeBase, checks }) {
  const syntax = checks.filter(c => c.name === 'syntax');
  const failed = syntax.filter(c => c.status === 'fail').map(c => c.argv[2]);
  return [
    `# Verification ${head}`,
    `Base: ${base} (merge base ${mergeBase})`,
    `- node --check (${syntax.length} files): ${failed.length ? 'fail ' + failed.join(', ') : 'pass'}`,
    ...checks.filter(c => c.name !== 'syntax').map(c =>
      `- ${c.argv.join(' ')}: ${c.status}${c.skipReason ? ' (' + c.skipReason + ')' : ''}`),
    `Total: ${checks.reduce((ms, check) => ms + check.durationMs, 0) / 1000}s`,
  ].join('\n') + '\n';
}

function updateBody(file, head, markdown) {
  const body = readFileSync(file, 'utf8').replace(/\.orchestra\/verify\/[\da-fA-F]{40}\.json\b/g,
    `.orchestra/verify/${head}.json`);
  const eol = body.includes('\r\n') ? '\r\n' : '\n';
  const lines = body.split(eol);
  const heading = '## 검증 증거';
  const summaryLines = markdown.trimEnd().split('\n');
  let underHeading = false;
  let replaced = false;
  for (let i = 0; i < lines.length; i++) {
    const fence = lines[i].match(/^ {0,3}(`{3,}|~{3,})/)?.[1];
    if (fence) {
      // Skip entire unrelated blocks, including examples of the evidence heading.
      const close = new RegExp(`^ {0,3}${fence[0]}{${fence.length},}\\s*$`);
      const start = i + 1;
      while (++i < lines.length && !close.test(lines[i])) {}
      if (underHeading && i < lines.length) {
        lines.splice(start, i - start, ...summaryLines);
        replaced = true;
        break;
      }
    }
    if (lines[i]?.trim()) underHeading = lines[i].trimEnd() === heading;
  }
  if (!replaced) {
    let end = lines.length;
    while (end && !lines[end - 1].trim()) end--;
    const attribution = /^(?:🤖\s*)?Generated (?:with|by)\s/i.test(lines[end - 1]?.trim());
    const at = attribution ? end - 1 : end;
    const gap = at && lines[at - 1].trim() ? [''] : [];
    lines.splice(at, 0, ...gap, heading, '', '```', ...summaryLines, '```', ...(attribution ? [''] : []));
  }

  const temp = path.join(path.dirname(file), `.verify-${randomUUID()}.tmp`);
  try {
    writeFileSync(temp, lines.join(eol), { flag: 'wx', mode: statSync(file).mode });
    renameSync(temp, file);
  } finally {
    rmSync(temp, { force: true });
  }
}

export function verify({ cwd = process.cwd(), base = 'main', out = '.orchestra/verify', body,
  os = process.platform, exec = (argv, dir) => execute(argv, dir, os) } = {}) {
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

  const results = checks(git, os).map(({ name, argv, skip, optional }, i) => {
    const start = performance.now();
    const result = skip ? null : exec(argv, cwd);
    const durationMs = Math.round(performance.now() - start);
    let skipReason = skip || null;
    if (optional && result?.error) {
      if (result.error.code === 'ENOENT') skipReason = 'not installed';
      else if (os === 'win32') skipReason = 'cannot start: ' + result.error.code;
    }
    const exitCode = result?.status ?? null;
    const status = skipReason ? 'skipped' : !result?.error && exitCode === 0 ? 'pass' : 'fail';
    const tool = argv[0];
    if (!skipReason && !versions.has(tool)) versions.set(tool, versionOf(tool, exec, cwd));
    const log = skipReason ? `Skipped: ${skipReason}\n` :
      [result.stdout, result.stderr, result.error?.message, result.signal].filter(Boolean).join('\n');
    // Log paths are relative to the evidence files so the directory can be shared.
    const logPath = `${head}/${i + 1}-${name}.log`;
    logs.set(logPath, log);
    return { name, argv, toolVersion: versions.get(tool) ?? null, exitCode, durationMs,
      status, skipReason, logPath, logSha256: sha256(log) };
  });

  if (cleanHead() !== head) throw new Error('HEAD changed during verification. Run again.');
  const evidence = { schemaVersion: 1, base, mergeBase, head, patchHash, os, node: process.version,
    timestamp: new Date().toISOString(), checks: results };
  const json = JSON.stringify(evidence, null, 2) + '\n';
  const markdown = summary(evidence);
  const bodyFile = body && path.resolve(cwd, body);
  if (bodyFile && [head + '.json', head + '.md', ...logs.keys()].some(file =>
    path.relative(bodyFile, path.join(dir, file)) === '')) {
    throw new Error('PR body cannot also be a verification output.');
  }
  mkdirSync(path.join(dir, head), { recursive: true });
  for (const [file, log] of logs) writeFileSync(path.join(dir, file), log);
  writeFileSync(path.join(dir, head + '.json'), json);
  writeFileSync(path.join(dir, head + '.md'), markdown);
  const exitCode = results.some(c => c.status === 'fail') ? 1 : 0;
  if (!exitCode && bodyFile) updateBody(bodyFile, head, markdown);
  return { json, markdown, exitCode };
}

if (process.argv[1] && realpathSync(fileURLToPath(import.meta.url)) === realpathSync(process.argv[1])) {
  try {
    const args = {};
    const argv = process.argv.slice(2);
    while (argv.length) {
      const flag = argv.shift();
      if (flag === '--json') args.json = true;
      else if (['--base', '--out', '--body'].includes(flag) && argv[0] && !argv[0].startsWith('--')) {
        args[flag.slice(2)] = argv.shift();
      } else throw new Error('Usage: node scripts/verify.mjs [--base main] [--out .orchestra/verify] [--body <file>] [--json]');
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
