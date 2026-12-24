import assert from 'node:assert/strict';
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { DEFAULT_TIMEOUTS, execute, verify } from '../scripts/verify.mjs';

const sha256 = data => createHash('sha256').update(data).digest('hex');
const pass = ([tool, arg]) => ({
  status: 0, stdout: arg === '--version' ? tool + ' 1.0\n' : 'passed\n', stderr: '',
});

function fixture(t) {
  const cwd = mkdtempSync(fileURLToPath(new URL('./.verify-', import.meta.url)));
  t.after(() => rmSync(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const git = (...args) => execFileSync('git', ['-c', 'user.name=test', '-c', 'user.email=test@example.org',
    '-c', 'commit.gpgSign=false', ...args], { cwd, windowsHide: true });
  git('init', '-q', '-b', 'main');
  mkdirSync(path.join(cwd, 'bin/lib'), { recursive: true });
  for (const file of ['herchestra.mjs', 'orch.mjs', 'lib/b.mjs', 'lib/a.mjs', 'lib/ignore.txt']) {
    writeFileSync(path.join(cwd, 'bin', file), 'original\n');
  }
  writeFileSync(path.join(cwd, 'install.mjs'), 'installer\n');
  git('add', 'bin', 'install.mjs');
  git('commit', '-qm', 'base');
  git('checkout', '-qb', 'worker');
  const tracked = path.join(cwd, 'bin/orch.mjs');
  writeFileSync(tracked, 'updated\n');
  git('commit', '-qam', 'change');
  // Only Git is real. Never launch the check suite from a test.
  const run = (exec = pass, options = {}) => verify({ cwd, os: 'linux', exec, progress: () => {}, ...options });
  return { cwd, git, tracked, run };
}

test('verification pins the patch and writes reproducible command and log evidence', t => {
  const { cwd, git, run } = fixture(t);
  writeFileSync(path.join(cwd, '.git/info/exclude'), 'bin/lib/ignored.mjs\n');
  writeFileSync(path.join(cwd, 'bin/lib/ignored.mjs'), 'ignored');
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
  assert.equal(evidence.patchHash, sha256(git('diff', '--full-index', '--src-prefix=a/', '--dst-prefix=b/', 'main..HEAD')));
  assert.equal(evidence.os, 'linux');
  assert.equal(evidence.node, process.version);
  assert.equal(new Date(evidence.timestamp).toISOString(), evidence.timestamp);
  assert.deepEqual(calls, [
    ['node', '--check', 'bin/herchestra.mjs'],
    ['node', '--check', 'bin/orch.mjs'],
    ['node', '--check', 'bin/lib/a.mjs'],
    ['node', '--check', 'bin/lib/b.mjs'],
    ['node', '--check', 'install.mjs'],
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

test('body refreshes only the generated summary and evidence fields within the section', t => {
  const { cwd, run } = fixture(t);
  const body = '.git/PR 본문.md';
  const file = path.join(cwd, body);
  const old = '.orchestra/verify/' + 'A'.repeat(40) + '.json';
  const prefix = ['~~~~', '## 검증 증거', '```', 'example', '```', '~~~~',
    '## 검증 증거', 'Notes', '```sh', 'node --test', '# Verification later', '```', '', '```text'];
  const suffix = ['```', '', '```', 'other', '```', '.orchestra/verify/abc.json'];
  writeFileSync(file, [old, ...prefix, '# Verification old', ...suffix,
    '- 증거 JSON 경로: ' + old, 'Worker: ' + old, old, 'x' + old, '## 리뷰', old].join('\r\n'));
  for (let i = 0; i < 2; i++) {
    const { json, markdown } = run(pass, { body, os: 'win32' });
    const { head, checks } = JSON.parse(json);
    const current = `.orchestra/verify/${head}.json`;
    const seconds = checks.reduce((sum, c) => sum + c.durationMs, 0) / 1000;
    assert.equal(markdown.trimEnd().split('\n').at(-1), `Total: ${seconds}s`);
    assert.equal(readFileSync(file, 'utf8'),
      [old, ...prefix, ...markdown.trimEnd().split('\n'), ...suffix,
        '- 증거 JSON 경로: ' + current, 'Worker: ' + old, old, 'x' + old, '## 리뷰', old].join('\r\n'));
  }
});

test('real PR template fields and missing path are filled without changing other sections', t => {
  const { cwd, run } = fixture(t);
  const body = path.join(cwd, '.git/pr.md');
  const template = readFileSync(new URL('../.github/pull_request_template.md', import.meta.url), 'utf8')
    .replace(/\r?\n/g, '\r\n');
  const foreign = '.orchestra/verify/' + 'b'.repeat(40) + '.json';
  for (const input of [template, template.replace('- 증거 JSON 경로:\r\n', '')
    .replace('- 검증 요약:', '- 검증 요약: stale').replace('- 검증한 HEAD SHA:', '- 검증한 HEAD SHA: stale')]) {
    writeFileSync(body, input + foreign);
    for (let i = 0; i < 2; i++) {
      const { json, markdown } = run(pass, { body, os: 'win32' });
      const { head, mergeBase, patchHash, checks } = JSON.parse(json);
      const result = readFileSync(body, 'utf8');
      const [before, rest] = result.split('## 검증\r\n');
      const [section, after] = rest.split('## 확인');
      assert.equal(before, template.split('## 검증\r\n')[0]);
      assert.equal(after, template.split('## 확인')[1] + foreign);
      assert.ok(!section.includes('stale'));
      assert.ok(!section.includes('## 검증'));
      assert.ok(section.includes(markdown.replaceAll('\n', '\r\n')));
      for (const line of [
        `- 증거 JSON 경로: .orchestra/verify/${head}.json`,
        `- 검증 요약: pass ${checks.length - 1}, fail 0, skipped 1`,
        `- 검증한 HEAD SHA: ${head}`, `- mergeBase: ${mergeBase}`, `- patchHash: ${patchHash}`,
        `- OS / Node 버전: win32 / ${process.version}`,
      ]) assert.equal(section.split('\r\n').filter(value => value === line).length, 1, line);
    }
  }
});

test('a log and quoted evidence survive summary insertion and refresh', t => {
  const { cwd, run } = fixture(t);
  const body = path.join(cwd, '.git/pr.md');
  const old = '.orchestra/verify/' + 'b'.repeat(40) + '.json';
  const notes = ['## 검증 증거', '~~~log', '- 증거 JSON 경로: ' + old, '~~~', '> ' + old].join('\n');
  const footer = 'Generated by test';
  writeFileSync(body, notes + '\n' + footer);
  for (let i = 0; i < 2; i++) {
    const { json, markdown } = run(pass, { body });
    assert.equal(readFileSync(body, 'utf8'), notes + '\n- 증거 JSON 경로: .orchestra/verify/' +
      JSON.parse(json).head + '.json\n\n```\n' + markdown + '```\n' + footer);
  }
});

test('a standalone legacy evidence path follows --out literally', t => {
  const { cwd, run } = fixture(t);
  const body = path.join(cwd, '.git/pr.md');
  const out = 'logs+[1]/run';
  const old = out + '/' + 'a'.repeat(40) + '.json';
  writeFileSync(body, ['## 검증 증거', 'Worker: ' + old, old].join('\n'));
  const { json, markdown } = run(pass, { body, out });
  assert.equal(readFileSync(body, 'utf8'), '## 검증 증거\nWorker: ' + old + '\n' +
    out + '/' + JSON.parse(json).head + '.json\n\n```\n' + markdown + '```');
});

test('missing evidence is appended before a trailing attribution or at EOF', t => {
  const { cwd, run } = fixture(t);
  const body = path.join(cwd, '.git/pr.md');
  for (const footer of ['', '🤖 Generated with [Claude Code](https://claude.com/claude-code)\n']) {
    const intro = 'Intro\n~~~\n## 검증\n~~~\n';
    writeFileSync(body, intro + footer);
    const { json, markdown } = run(pass, { body });
    assert.equal(readFileSync(body, 'utf8'),
      intro + '\n## 검증 증거\n\n- 증거 JSON 경로: .orchestra/verify/' + JSON.parse(json).head +
      '.json\n\n```\n' + markdown + '```\n' + (footer ? '\n' + footer : ''));
  }
});

test('unclosed fences after the verification section are left untouched', t => {
  const { cwd, run } = fixture(t);
  const body = path.join(cwd, '.git/pr.md');
  for (const tail of ['## Review\n~~~', '# Review\n```sh\nexample']) {
    writeFileSync(body, '## 검증\n' + tail);
    const { json, markdown } = run(pass, { body });
    const result = readFileSync(body, 'utf8');
    assert.ok(result.includes('- 증거 JSON 경로: .orchestra/verify/' + JSON.parse(json).head + '.json\n'));
    assert.ok(result.endsWith('\n```\n' + markdown + '```\n' + tail));
  }
});

test('multiple standalone evidence paths are preserved beside a new labeled field', t => {
  const { cwd, run } = fixture(t);
  const body = path.join(cwd, '.git/pr.md');
  const paths = ['a', 'b'].map(c => '.orchestra/verify/' + c.repeat(40) + '.json');
  const notes = ['## 검증 증거', ...paths].join('\n');
  writeFileSync(body, notes);
  for (let i = 0; i < 2; i++) {
    const { json, markdown } = run(pass, { body });
    assert.equal(readFileSync(body, 'utf8'), notes + '\n- 증거 JSON 경로: .orchestra/verify/' +
      JSON.parse(json).head + '.json\n\n```\n' + markdown + '```');
  }
});

test('invalid bodies fail before checks or evidence writes', t => {
  const { cwd, run } = fixture(t);
  const body = path.join(cwd, '.git/pr.md');
  const check = () => run(() => assert.fail('ran checks'), { body });
  assert.throws(check, /ENOENT/);
  for (const [input, error] of [
    ['## 검증 증거\nNotes\n```\nunfinished', /Unclosed/],
    ['Intro\n~~~\n## 검증', /Cannot insert.*unclosed code fence/],
    ['Intro\n```\nGenerated by test\n', /Cannot insert.*unclosed code fence/],
  ]) {
    writeFileSync(body, input);
    assert.throws(check, error);
    assert.equal(readFileSync(body, 'utf8'), input);
    assert.ok(!existsSync(path.join(cwd, '.orchestra')));
  }
});

test('a body overlapping an evidence output cannot be overwritten by a failed check', t => {
  const { cwd, git, run } = fixture(t);
  const head = git('rev-parse', 'HEAD').toString().trim();
  const body = path.join(cwd, '.orchestra/verify', head + '.md');
  mkdirSync(path.dirname(body), { recursive: true });
  writeFileSync(body, 'unchanged');
  assert.throws(() => run(() => ({ status: 1 }), { body }), /verification output/);
  assert.equal(readFileSync(body, 'utf8'), 'unchanged');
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
  assert.equal(checks[3].exitCode, 2);
  assert.equal(readFileSync(path.join(cwd, 'results', checks[3].logPath), 'utf8'), 'broken\n');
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

test('only untracked output is exempt, including on repeat runs', t => {
  const { cwd, run, tracked } = fixture(t);
  const out = '검사 결과';
  run(pass, { out });
  assert.equal(run(pass, { out }).exitCode, 0);
  writeFileSync(path.join(cwd, out + '-extra'), 'dirty');
  assert.throws(() => run(() => assert.fail('ran a check'), { out }), /untracked files/);
  rmSync(path.join(cwd, out + '-extra'));
  rmSync(path.join(cwd, out), { recursive: true });
  writeFileSync(tracked, 'dirty');
  assert.throws(() => run(pass, { out: 'bin' }), /Uncommitted changes/);
});

test('untracked files created during checks prevent publication', t => {
  const { cwd, run } = fixture(t);
  assert.throws(() => run(argv => {
    if (argv[1] === '--test') writeFileSync(path.join(cwd, 'extra.test.mjs'), '');
    return pass(argv);
  }), /untracked files/);
  assert.ok(!existsSync(path.join(cwd, '.orchestra')));
});

test('patch hash ignores local diff settings and external helpers', t => {
  const { git, run } = fixture(t);
  git('mv', 'bin/lib/a.mjs', 'bin/lib/한글.mjs');
  git('commit', '-qm', 'rename');
  const expected = JSON.parse(run().json).patchHash;
  git('config', 'core.quotePath', 'false');
  git('config', 'diff.renames', 'true');
  git('config', 'diff.external', 'missing-diff-helper');
  git('config', 'color.diff', 'always');
  assert.equal(JSON.parse(run().json).patchHash, expected);
});

test('patch hash keeps standard prefixes under local Git settings', t => {
  const { git, run } = fixture(t);
  const expected = JSON.parse(run().json).patchHash;
  git('config', 'diff.noprefix', 'true');
  assert.equal(JSON.parse(run().json).patchHash, expected);
  git('config', 'diff.noprefix', 'false');
  git('config', 'diff.mnemonicPrefix', 'true');
  assert.equal(JSON.parse(run().json).patchHash, expected);
});

test('Windows skips local tools and launches the first absolute PATH match', () => {
  const argv = ['claude', 'plugin', 'validate', '.'];
  for (const ext of ['cmd', 'exe', null]) {
    const program = `C:\\Program Files\\claude.${ext}`;
    const calls = [];
    const result = execute(argv, 'C:\\repo', 'win32', (tool, args, options) => {
      if (path.win32.basename(tool) === 'where.exe') {
        assert.deepEqual(args, ['claude']);
        const files = ['C:\\REPO\\claude.cmd', 'relative\\claude.exe'];
        if (ext) files.push(program, 'D:\\other\\claude.exe');
        return { status: 0, stdout: files.join('\r\n') };
      }
      if (ext === 'cmd') assert.equal(options.windowsVerbatimArguments, true);
      calls.push([ext === 'cmd' ? path.win32.basename(tool) : tool, ...args]);
      return pass(argv);
    });
    if (!ext) {
      assert.deepEqual(calls, []);
      assert.equal(result.error.code, 'ENOENT');
    } else {
      assert.deepEqual(calls, [ext === 'cmd'
        ? ['cmd.exe', '/d', '/s', '/c', `""${program}" plugin validate ."`]
        : [program, ...argv.slice(1)]]);
      assert.deepEqual(result, pass(argv));
    }
  }
});

test('Windows skips optional shim launch errors but fails nonzero tool exits', t => {
  const { run } = fixture(t);
  const result = run(argv => {
    if (argv[0] === 'claude') return { status: null, error: { code: 'EINVAL' } };
    if (argv[0] === 'shellcheck') return { status: 1 };
    return pass(argv);
  }, { os: 'win32' });
  assert.equal(result.exitCode, 1);
  const { checks } = JSON.parse(result.json);
  assert.equal(checks.at(-1).status, 'skipped');
  assert.match(checks.at(-1).skipReason, /EINVAL/);
  assert.equal(checks.at(-2).status, 'fail');
});

test('CLI reports usage, JSON and exit codes through a symlink', t => {
  const { cwd } = fixture(t);
  const script = fileURLToPath(new URL('../scripts/verify.mjs', import.meta.url));
  let entry = path.join(cwd, '.git/verify-link.mjs');
  try {
    symlinkSync(script, entry, 'file');
  } catch (error) {
    if (process.platform !== 'win32' || error.code !== 'EPERM') throw error;
    entry = script; // Windows can require elevated privileges to create symlinks.
  }
  // Stub only check launches in the child. Git still runs via execFileSync.
  const preload = path.join(cwd, '.git/fake-checks.cjs');
  writeFileSync(preload, `
    require('node:child_process').spawnSync = (tool, args) => {
      const result = { status: Number(process.env.CHECK_STATUS), stdout: 'stub', stderr: '' };
      // Timed checks go through the runner, which answers in JSON.
      return args[0] === '-e' ? { status: 0, stdout: JSON.stringify(result), stderr: '' } : result;
    };
    require('node:module').syncBuiltinESMExports();
  `);
  const cli = (status, ...args) => spawnSync(process.execPath, ['--require', preload, entry, ...args], {
    cwd, encoding: 'utf8', env: { ...process.env, CHECK_STATUS: String(status) },
  });
  const invalid = cli(0, '--base', 'missing-base');
  assert.equal(invalid.status, 1);
  assert.match(invalid.stderr, /verify: Command failed: git merge-base.*\r?\n.*missing-base/);
  const usage = cli(0, '--out');
  assert.equal(usage.status, 1);
  assert.match(usage.stderr, /Usage: node scripts\/verify.mjs/);
  assert.equal(cli(0, '--body').status, 1);
  const body = path.join(cwd, '.git/body.md');
  writeFileSync(body, '## 검증 증거');
  const failed = cli(1, '--body', body, '--out', 'logs');
  assert.equal(failed.status, 1);
  assert.equal(readFileSync(body, 'utf8'), '## 검증 증거');
  const passed = cli(0, '--body', body, '--out', 'logs');
  assert.equal(passed.status, 0, passed.stderr);
  assert.match(passed.stdout, /\nTotal: [\d.]+s\n$/);
  assert.ok(readFileSync(body, 'utf8').includes(passed.stdout));
  for (const status of [0, 1]) {
    const result = cli(status, '--json', '--base', 'HEAD~1', '--out', 'logs');
    assert.equal(result.status, status, result.stderr);
    const evidence = JSON.parse(result.stdout);
    assert.equal(evidence.base, 'HEAD~1');
    assert.equal(evidence.checks[0].status, status ? 'fail' : 'pass');
    assert.equal(readFileSync(path.join(cwd, 'logs', evidence.head + '.json'), 'utf8'), result.stdout);
  }
});

test('each step gets its default or overridden timeout in milliseconds', t => {
  const { run } = fixture(t);
  const seen = new Map();
  run((argv, dir, ms) => {
    if (argv[1] !== '--version') seen.set(argv[0] + ' ' + argv[1], ms);
    return pass(argv);
  }, { timeouts: { tests: 5 } });
  assert.equal(seen.get('node --check'), DEFAULT_TIMEOUTS.syntax * 1000);
  assert.equal(seen.get('node --test'), 5000);
  assert.equal(seen.get('sh tests/install.test.sh'), 600000);
  assert.equal(seen.get('shellcheck bin/orch'), 60000);
  assert.equal(seen.get('claude plugin'), 120000);
});

test('a timed out step is recorded as timeout and fails the run', t => {
  const { run } = fixture(t);
  const lines = [];
  const result = run(argv => argv[0] === 'node' && argv[1] === '--test'
    ? { status: null, signal: 'SIGKILL', stdout: 'partial', stderr: '', timedOut: true } : pass(argv),
  { timeouts: { tests: 3 }, progress: line => lines.push(line) });
  assert.equal(result.exitCode, 1);
  const { checks } = JSON.parse(result.json);
  const tests = checks.find(c => c.name === 'tests');
  assert.equal(tests.status, 'timeout');
  assert.equal(tests.timedOut, true);
  assert.equal(tests.timeoutSeconds, 3);
  assert.ok(Number.isInteger(tests.durationMs));
  assert.equal(checks.filter(c => c.timedOut).length, 1);
  assert.match(result.markdown, /node --test: timeout \(limit 3s, elapsed [\d.]+s\)/);
  assert.ok(lines.includes('[verify] tests ...'));
  assert.ok(lines.some(line => /^\[verify\] tests timeout [\d.]+s$/.test(line)));
  assert.ok(lines.some(line => /^\[verify\] plugin pass [\d.]+s$/.test(line)));
});

test('skipped steps are recorded as user skips and required ones keep exit code 1', t => {
  const { cwd, run } = fixture(t);
  const calls = [];
  const optional = run(argv => { calls.push(argv[0]); return pass(argv); }, { skip: ['plugin', 'shellcheck'] });
  assert.equal(optional.exitCode, 0);
  assert.ok(!calls.includes('claude') && !calls.includes('shellcheck'));
  const required = run(argv => { calls.push(argv.join(' ')); return pass(argv); }, { skip: ['installer', 'syntax'] });
  assert.equal(required.exitCode, 1);
  const { checks, head } = JSON.parse(required.json);
  for (const name of ['syntax', 'installer']) {
    for (const check of checks.filter(c => c.name === name)) {
      assert.equal(check.status, 'skipped');
      assert.equal(check.skipReason, 'user');
    }
  }
  assert.match(required.markdown, /node --check \(5 files\): skipped by user/);
  assert.match(required.markdown, /sh tests\/install.test.sh: skipped by user/);
  assert.ok(existsSync(path.join(cwd, '.orchestra/verify', head + '.json')));
  assert.throws(() => run(pass, { skip: ['nope'] }), /Unknown step/);
  assert.throws(() => run(pass, { timeouts: { nope: 1 } }), /Unknown step/);
});

test('CLI parses --timeout and --skip and rejects bad values', t => {
  const { cwd } = fixture(t);
  const script = fileURLToPath(new URL('../scripts/verify.mjs', import.meta.url));
  const cli = (...args) => spawnSync(process.execPath, [script, ...args], { cwd, encoding: 'utf8' });
  assert.match(cli('--timeout', 'tests').stderr, /Usage/);
  assert.match(cli('--timeout', 'tests=0').stderr, /Usage/);
  assert.match(cli('--skip').stderr, /Usage/);
  assert.match(cli('--skip', 'bogus').stderr, /Unknown step/);
  assert.match(cli('--timeout', 'bogus=3').stderr, /Unknown step/);
});

test('a real timeout kills the whole process tree', { skip: process.platform === 'win32' }, t => {
  const { cwd } = fixture(t);
  const marker = path.join(cwd, 'survivor');
  const start = Date.now();
  const result = execute(['sh', '-c', `(sleep 3; echo alive > ${marker}) & sleep 30`], cwd, process.platform,
    undefined, 500);
  assert.equal(result.timedOut, true);
  assert.ok(Date.now() - start < 10000);
  const wait = Date.now() + 4000;
  while (Date.now() < wait) { /* let a surviving child finish */ }
  assert.equal(existsSync(marker), false);
  const ok = execute(['sh', '-c', 'echo hi; exit 3'], cwd, process.platform, undefined, 5000);
  assert.equal(ok.timedOut, false);
  assert.equal(ok.status, 3);
  assert.equal(ok.stdout, 'hi\n');
});

test('a timed out version lookup is bounded and reported as unknown', t => {
  const { run } = fixture(t);
  const limits = [];
  const result = run((argv, dir, ms) => {
    if (argv[1] === '--version') {
      limits.push(ms);
      return argv[0] === 'claude' ? { status: null, timedOut: true } : pass(argv);
    }
    return pass(argv);
  });
  assert.ok(limits.length && limits.every(ms => ms === 10000));
  assert.equal(JSON.parse(result.json).checks.at(-1).toolVersion, 'unknown');
  assert.equal(result.exitCode, 0);
});

test('timeouts above the Node timer limit are rejected', t => {
  const { cwd, run } = fixture(t);
  assert.throws(() => run(pass, { timeouts: { tests: 2147484 } }), /Invalid timeout/);
  run(pass, { timeouts: { tests: 2147483 } });
  const script = fileURLToPath(new URL('../scripts/verify.mjs', import.meta.url));
  const cli = value => spawnSync(process.execPath, [script, '--timeout', value], { cwd, encoding: 'utf8' });
  assert.match(cli('tests=2147484').stderr, /Usage/);
});

test('an explicit --skip installer wins over the Windows platform skip', t => {
  const { run } = fixture(t);
  const user = run(pass, { os: 'win32', skip: ['installer'] });
  const check = JSON.parse(user.json).checks.find(c => c.name === 'installer');
  assert.equal(check.skipReason, 'user');
  assert.equal(user.exitCode, 1);
  const platform = run(pass, { os: 'win32' });
  assert.equal(JSON.parse(platform.json).checks.find(c => c.name === 'installer').skipReason, 'POSIX only');
  assert.equal(platform.exitCode, 0);
});

test('a SIGKILLed verify still stops the check group (parent liveness watch)', { skip: process.platform === 'win32' }, async t => {
  const { cwd } = fixture(t);
  const pidFile = path.join(cwd, 'child kill.pid');
  const module = new URL('../scripts/verify.mjs', import.meta.url).href;
  const child = spawn(process.execPath, ['--input-type=module', '-e',
    `import { execute } from ${JSON.stringify(module)};
     execute(['sh', '-c', 'sleep 60 & echo $! > "${pidFile}"; wait'], ${JSON.stringify(cwd)}, process.platform, undefined, 120000);`]);
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  for (let i = 0; i < 50 && !existsSync(pidFile); i++) await sleep(100);
  await sleep(200);
  const pid = Number(readFileSync(pidFile, 'utf8'));
  child.kill('SIGKILL');
  let alive = true;
  for (let i = 0; i < 40 && alive; i++) {
    await sleep(100);
    try { process.kill(pid, 0); } catch { alive = false; }
  }
  assert.equal(alive, false);
});

test('killing verify stops the running check group', { skip: process.platform === 'win32' }, async t => {
  const { cwd } = fixture(t);
  const pidFile = path.join(cwd, 'child.pid');
  const module = new URL('../scripts/verify.mjs', import.meta.url).href;
  const child = spawn(process.execPath, ['--input-type=module', '-e',
    `import { execute } from ${JSON.stringify(module)};
     execute(['sh', '-c', 'sleep 60 & echo $! > "${pidFile}"; wait'], ${JSON.stringify(cwd)}, process.platform, undefined, 120000);`]);
  const sleep = ms => new Promise(resolve => setTimeout(resolve, ms));
  for (let i = 0; i < 50 && !existsSync(pidFile); i++) await sleep(100);
  await sleep(200);
  const pid = Number(readFileSync(pidFile, 'utf8'));
  const exited = new Promise(resolve => child.on('exit', (code, signal) => resolve(signal)));
  child.kill('SIGTERM');
  assert.equal(await exited, 'SIGTERM');
  let alive = true;
  for (let i = 0; i < 30 && alive; i++) {
    await sleep(100);
    try { process.kill(pid, 0); } catch { alive = false; }
  }
  assert.equal(alive, false);
});
