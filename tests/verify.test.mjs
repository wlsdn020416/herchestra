import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { verify } from '../scripts/verify.mjs';

const sha256 = data => createHash('sha256').update(data).digest('hex');
const pass = ([tool, arg]) => ({
  status: 0, stdout: arg === '--version' ? tool + ' 1.0\n' : 'passed\n', stderr: '',
});

function fixture(t) {
  const cwd = mkdtempSync(fileURLToPath(new URL('./.verify-', import.meta.url)));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.org',
    '-c', 'commit.gpgSign=false', ...args], { cwd, windowsHide: true });
  git('init', '-q', '-b', 'main');
  mkdirSync(path.join(cwd, 'bin/lib'), { recursive: true });
  for (const file of ['orch.mjs', 'lib/b.mjs', 'lib/a.mjs', 'lib/ignore.txt']) {
    writeFileSync(path.join(cwd, 'bin', file), 'original\n');
  }
  git('add', 'bin');
  git('commit', '-qm', 'base');
  git('checkout', '-qb', 'worker');
  const tracked = path.join(cwd, 'bin/orch.mjs');
  writeFileSync(tracked, 'updated\n');
  git('commit', '-qam', 'change');
  // Only Git is real. Never launch the check suite from a test.
  const run = (exec = pass, options = {}) => verify({ cwd, os: 'linux', exec, ...options });
  return { cwd, git, tracked, run };
}

test('verification pins the patch and writes reproducible command and log evidence', t => {
  const { cwd, git, run } = fixture(t);
  writeFileSync(path.join(cwd, 'untracked'), 'ignored');
  const calls = [];
  const result = run(argv => {
    if (argv[1] !== '--version') calls.push(argv);
    return pass(argv);
  });
  assert.equal(result.exitCode, 0);
  const head = git('rev-parse', 'HEAD').toString().trim();
  const dir = path.join(cwd, '.orchestra/verify');
  assert.equal(readFileSync(path.join(dir, head + '.json'), 'utf8'), result.json);
  assert.equal(readFileSync(path.join(dir, head + '.md'), 'utf8'), result.markdown);
  assert.ok(result.markdown.trim().split('\n').length <= 15);
  assert.ok(result.markdown.includes(head));
  const evidence = JSON.parse(result.json);
  assert.equal(evidence.schemaVersion, 1);
  assert.equal(evidence.base, 'main');
  assert.equal(evidence.mergeBase, git('rev-parse', 'main').toString().trim());
  assert.equal(evidence.head, head);
  assert.equal(evidence.patchHash, sha256(git('diff', 'main..HEAD')));
  assert.equal(evidence.os, 'linux');
  assert.equal(evidence.node, process.version);
  assert.equal(new Date(evidence.timestamp).toISOString(), evidence.timestamp);
  assert.deepEqual(calls, [
    ['node', '--check', 'bin/orch.mjs'],
    ['node', '--check', 'bin/lib/a.mjs'],
    ['node', '--check', 'bin/lib/b.mjs'],
    ['node', '--test'],
    ['sh', 'tests/install.test.sh'],
    ['shellcheck', '--exclude=SC2016', 'install.sh'],
    ['shellcheck', 'bin/orch'],
    ['claude', 'plugin', 'validate', '.'],
  ]);
  assert.deepEqual(evidence.checks.map(c => c.argv), calls);
  for (const check of evidence.checks) {
    assert.ok(check.name);
    assert.equal(check.status, 'pass');
    assert.equal(check.exitCode, 0);
    assert.equal(check.skipReason, null);
    assert.ok(check.toolVersion);
    assert.ok(Number.isInteger(check.durationMs) && check.durationMs >= 0);
    const log = readFileSync(path.join(dir, check.logPath));
    assert.equal(log.toString(), 'passed\n');
    assert.equal(check.logSha256, sha256(log));
  }
});

test('failures retain stderr and exit codes without suppressing later checks', t => {
  const { cwd, run } = fixture(t);
  const result = run(argv => argv[2] === 'bin/lib/b.mjs' || argv[0] === 'shellcheck'
    ? { status: 2, stderr: 'broken\n' } : pass(argv), { base: 'HEAD~1', out: 'results' });
  assert.equal(result.exitCode, 1);
  assert.match(result.markdown, /fail.*bin\/lib\/b.mjs/);
  const { checks, head, base } = JSON.parse(result.json);
  assert.equal(base, 'HEAD~1');
  assert.ok(existsSync(path.join(cwd, 'results', head + '.json')));
  assert.equal(checks.filter(c => c.status === 'fail').length, 3);
  assert.equal(checks[2].exitCode, 2);
  assert.equal(readFileSync(path.join(cwd, 'results', checks[2].logPath), 'utf8'), 'broken\n');
  assert.equal(checks.at(-1).status, 'pass');
});

test('Windows skips the installer and missing optional tools are reported as skipped', t => {
  const { run } = fixture(t);
  const result = run(argv => {
    assert.notEqual(argv[0], 'sh');
    return argv[0] === 'node' ? pass(argv) : { status: null, error: { code: 'ENOENT' } };
  }, { os: 'win32' });
  assert.equal(result.exitCode, 0);
  const skipped = JSON.parse(result.json).checks.filter(c => c.status === 'skipped');
  assert.deepEqual(skipped.map(c => c.skipReason), ['POSIX only', 'not installed', 'not installed', 'not installed']);
  assert.ok(skipped.every(c => c.exitCode === null && c.toolVersion === null));
  assert.match(result.markdown, /shellcheck bin\/orch: skipped \(not installed\)/);
});

test('dirty tracked files are refused before running checks or writing evidence', t => {
  const { cwd, git, tracked, run } = fixture(t);
  writeFileSync(tracked, 'dirty\n');
  const refuse = () => assert.throws(() => run(() => assert.fail('ran a check')), /Uncommitted changes/);
  refuse();
  git('add', 'bin/orch.mjs');
  refuse();
  assert.ok(!existsSync(path.join(cwd, '.orchestra')));
});

test('a required command that cannot start fails verification', t => {
  const { run } = fixture(t);
  const result = run(argv => argv[0] === 'sh' ? { status: null, error: { code: 'ENOENT' } } : pass(argv));
  assert.equal(result.exitCode, 1);
  assert.match(result.markdown, /sh tests\/install.test.sh: fail/);
});

test('a change of HEAD during verification prevents publication', t => {
  const { cwd, git, run } = fixture(t);
  assert.throws(() => run(argv => {
    if (argv[1] === '--test') git('commit', '--allow-empty', '-qm', 'new head');
    return pass(argv);
  }), /HEAD changed/);
  assert.ok(!existsSync(path.join(cwd, '.orchestra')));
});
