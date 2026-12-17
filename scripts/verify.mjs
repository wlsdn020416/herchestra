import { execFileSync, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readdirSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

function checks(cwd, os) {
  const lib = path.join(cwd, 'bin/lib');
  const modules = existsSync(lib) ? readdirSync(lib).filter(f => f.endsWith('.mjs')).sort() : [];
  return [
    ...['bin/orch.mjs', ...modules.map(f => 'bin/lib/' + f)].map(file => ({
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

function execute([tool, ...args], cwd) {
  const options = { cwd, windowsHide: true, encoding: 'utf8', maxBuffer: Infinity };
  const result = spawnSync(tool === 'node' ? process.execPath : tool, args, options);
  // Windows npm shims need cmd.exe. Only fixed commands, never file or CLI inputs, use it.
  if (process.platform === 'win32' && result.error?.code === 'ENOENT' &&
      (tool === 'claude' || tool === 'shellcheck') &&
      spawnSync('where.exe', ['/q', tool + '.cmd'], options).status === 0) {
    return spawnSync('cmd.exe', ['/d', '/c', tool + '.cmd', ...args], options);
  }
  return result;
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
  ].join('\n') + '\n';
}

export function verify({ cwd = process.cwd(), base = 'main', out = '.orchestra/verify',
  os = process.platform, exec = execute } = {}) {
  const git = (...args) => execFileSync('git', args, { cwd, maxBuffer: Infinity, windowsHide: true });
  function cleanHead() {
    if (git('status', '--porcelain', '--untracked-files=no').length) {
      throw new Error('Uncommitted changes to tracked files. Commit or stash them before verification.');
    }
    return git('rev-parse', 'HEAD').toString().trim();
  }

  const head = cleanHead();
  const mergeBase = git('merge-base', '--', base, head).toString().trim();
  const patchHash = sha256(git('diff', `${mergeBase}..${head}`));
  const dir = path.resolve(cwd, out);
  const versions = new Map();
  const logs = new Map();

  const results = checks(cwd, os).map(({ name, argv, skip, optional }, i) => {
    const start = performance.now();
    const result = skip ? null : exec(argv, cwd);
    const durationMs = Math.round(performance.now() - start);
    const skipReason = skip || (optional && result?.error?.code === 'ENOENT' ? 'not installed' : null);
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
  mkdirSync(path.join(dir, head), { recursive: true });
  for (const [file, log] of logs) writeFileSync(path.join(dir, file), log);
  writeFileSync(path.join(dir, head + '.json'), json);
  writeFileSync(path.join(dir, head + '.md'), markdown);
  return { json, markdown, exitCode: results.some(c => c.status === 'fail') ? 1 : 0 };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const args = {};
    const argv = process.argv.slice(2);
    while (argv.length) {
      const flag = argv.shift();
      if (flag === '--json') args.json = true;
      else if (['--base', '--out'].includes(flag) && argv[0] && !argv[0].startsWith('--')) {
        args[flag.slice(2)] = argv.shift();
      } else throw new Error('Usage: node scripts/verify.mjs [--base main] [--out .orchestra/verify] [--json]');
    }
    const result = verify(args);
    process.stdout.write(args.json ? result.json : result.markdown);
    process.exitCode = result.exitCode;
  } catch (error) {
    console.error('verify: ' + error.message);
    process.exitCode = 1;
  }
}
