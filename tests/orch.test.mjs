import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const cli = fileURLToPath(new URL('../bin/herchestra.mjs', import.meta.url));
const testsDir = path.dirname(fileURLToPath(import.meta.url));

function run(args, { cwd, env = process.env } = {}) {
  const result = spawnSync(process.execPath, args, {
    cwd, env, encoding: 'utf8', timeout: Number(process.env.HERCHESTRA_TEST_TIMEOUT_MS) || 30_000, windowsHide: true,
  });
  assert.ifError(result.error);
  return result;
}

test('CLI passes node --check', () => {
  const result = run(['--check', cli]);
  assert.equal(result.status, 0, result.stderr);
});

test('help shows usage and spawn options', () => {
  const result = run([cli, 'help']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^herchestra \d+\.\d+\.\d+/);
  assert.match(result.stdout, /usage:\s+herchestra install \[--full-access\] \[--skip-plugin\]/);
  assert.match(result.stdout, /herchestra spawn <agent> <name>/);
  assert.match(result.stdout, /orch .*alias/);
  assert.match(result.stdout, /--hidden\s+no pane/);
});

test('spawn --help and -h show only the spawn entry with its options', () => {
  const full = run([cli, 'help']).stdout;
  const expected = full.slice(full.indexOf('  herchestra spawn '), full.indexOf('  herchestra report '));
  for (const flag of ['--help', '-h']) {
    const result = run([cli, 'spawn', flag]);
    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.stdout, expected);
  }
});

test('wait help includes both forms', () => {
  const result = run([cli, 'wait', '--help']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /^  herchestra wait done .*\n[\s\S]*  herchestra wait \[any\|all\]/);
});

for (const [command, arg] of [
  ['wait', 'done'], ['review', 'collect'], ['tier', 'set'], ['roles', 'list'],
  ['spawn', '--hidden'], ['review', 'list'], ['theme', 'status'], ['install', '--skip-plugin'],
]) {
  test(`${command} ${arg} accepts help after the subcommand or flag`, () => {
    const expected = run([cli, command, '--help']).stdout;
    assert.ok(expected.startsWith('  herchestra ' + command + ' '));
    for (const flag of ['--help', '-h']) {
      const result = run([cli, command, arg, flag]);
      assert.equal(result.status, 0, result.stderr);
      assert.equal(result.stdout, expected);
    }
  });
}

test('help flags remain literal in option values, after -- and in report summaries', () => {
  const env = { ...process.env };
  delete env.HC_TERMINAL_ID;
  for (const args of [
    ['spawn', 'codex', 'x', '--agent-arg', '--help', 'hello'],
    ['spawn', 'codex', 'x', '--', '--help'],
    ['report', 'x', 'DONE', 'hello', '--help', '--to', 't1'],
    ['report', 'x', 'DONE', '-h'],
  ]) {
    const result = run([cli, ...args], { env });
    assert.equal(result.status, 1, args.join(' '));
    assert.match(result.stderr, /HC_TERMINAL_ID is not set/);
  }
});

test('spawn leaves --help in task text', () => {
  const env = { ...process.env };
  delete env.HC_TERMINAL_ID;
  const result = run([cli, 'spawn', 'codex', 'x', 'hello', '--help'], { env });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /HC_TERMINAL_ID is not set/);
});

for (const [args, message] of [
  [['spawn', 'x', '--agent', 'codex'], 'unknown option --agent; see herchestra spawn --help'],
  [['wait', 'done', '--timeout'], '--timeout needs a value; see herchestra wait --help'],
  [['wait', 'foo'], 'usage: herchestra wait done [<name>...] | wait [any|all] [--timeout S]; did you mean: herchestra wait done foo'],
]) {
  test(`${args.join(' ')} suggests the correct command`, () => {
    const result = run([cli, ...args]);
    assert.equal(result.status, 1);
    assert.ok(result.stderr.trimEnd().endsWith(message), result.stderr);
  });
}

test('version prints a version number', () => {
  const result = run([cli, 'version']);
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout.trim(), /^\d+\.\d+\.\d+$/);
});

for (const [label, args, message] of [
  ['terminal ID is missing', ['opencode', 'demo'], /HC_TERMINAL_ID is not set.*Herdr terminal/],
  ['agent is unknown', ['unknown', 'demo'], /unknown agent unknown/],
  ['worker name is invalid', ['opencode', 'Bad Name'], /name must be 1-32/],
]) {
  test(`spawn fails when the ${label}`, () => {
    const env = { ...process.env };
    delete env.HC_TERMINAL_ID;
    const result = run([cli, 'spawn', ...args, 'task'], { env });
    assert.equal(result.status, 1);
    assert.match(result.stderr, message);
  });
}

test('hidden spawn passes the expected arguments to hc', (t) => {
  const cwd = mkdtempSync(path.join(testsDir, '.orch-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const windows = process.platform === 'win32';
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (key.toUpperCase() === 'PATH') delete env[key];
  }
  // The fixture directory is the entire PATH, so no real tools can run.
  Object.assign(env, { PATH: cwd, HC_TERMINAL_ID: 't-test', ORCH_TEST_NODE: process.execPath });
  writeFileSync(path.join(cwd, 'fake.cjs'), String.raw`
const fs = require('node:fs');
const path = require('node:path');
const windows = process.platform === 'win32';
const name = windows ? path.basename(process.execPath, '.exe') : process.argv[2];
if (name === 'hc' || name === 'herdr-app') {
  const args = process.argv.slice(windows ? 1 : 3);
  // Node resolves its script argument before the Windows preload runs.
  if (windows) args[0] = path.relative(process.cwd(), args[0]);
  fs.writeFileSync(name + '-argv.json', JSON.stringify(args));
  fs.writeSync(1, JSON.stringify(name === 'hc' ? { address: 't-worker' } : { spaces: [] }));
  process.exit(0);
}
`);
  for (const name of ['hc', 'herdr-app']) {
    if (windows) {
      // spawnSync without a shell needs an executable, so preload the stub into a renamed Node binary.
      copyFileSync(process.execPath, path.join(cwd, `${name}.exe`));
    } else {
      writeFileSync(path.join(cwd, name), `#!/bin/sh\nexec "$ORCH_TEST_NODE" ./fake.cjs ${name} "$@"\n`, { mode: 0o755 });
    }
  }
  if (windows) env.NODE_OPTIONS = '--require=./fake.cjs';

  const result = run([cli, 'spawn', 'opencode', 'demo', '--hidden', 'task'], { cwd, env });
  assert.equal(result.status, 0, result.stderr);
  const args = JSON.parse(readFileSync(path.join(cwd, 'hc-argv.json'), 'utf8'));
  const promptArg = args.at(-1);
  assert.deepEqual(args, [
    'run', '--bg', '--json', '--name', 'demo', '--cwd', cwd, 'opencode', promptArg,
  ]);
  assert.ok(promptArg.startsWith('--prompt='), promptArg.slice(0, 40));
  const prompt = promptArg.slice('--prompt='.length);
  assert.match(prompt, /^task\n\n---\n/);
  assert.ok(prompt.includes('[orchestra] You are worker demo, started by terminal t-test.'));
  assert.ok(prompt.includes(`node "${cli}" report demo DONE "<one-line summary>" --to t-test`));
  assert.ok(prompt.includes(`--body-file "${path.join(cwd, '.orchestra', 'reports', 'demo-')}`));
  assert.match(prompt, /demo-\d+-body\.md"/);
  assert.match(prompt, /Only if .*fails.*hc send t-test/);
  assert.match(prompt, /Keep single quotes out/);
  assert.equal(JSON.parse(result.stdout).terminal, 't-worker');
  assert.throws(() => readFileSync(path.join(cwd, 'herdr-app-argv.json')), { code: 'ENOENT' });

  // A task that starts with '---' (role front matter) must stay one token, not an opencode option.
  writeFileSync(path.join(cwd, 'dash-task.md'), '---\nname: worker\n---\nDo the task.\n');
  const dash = run([cli, 'spawn', 'opencode', 'dash', '--hidden', '--task-file', 'dash-task.md'], { cwd, env });
  assert.equal(dash.status, 0, dash.stderr);
  const dashArgs = JSON.parse(readFileSync(path.join(cwd, 'hc-argv.json'), 'utf8'));
  assert.equal(dashArgs.filter((arg) => arg.startsWith('--prompt')).length, 1);
  assert.ok(dashArgs.at(-1).startsWith('--prompt=---\nname: worker\n'), dashArgs.at(-1).slice(0, 40));
});
