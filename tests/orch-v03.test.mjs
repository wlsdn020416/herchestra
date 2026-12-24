import assert from 'node:assert/strict';
import { execFile, spawn, spawnSync } from 'node:child_process';
import { chmodSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, statSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { promisify } from 'node:util';
import { after, before, test } from 'node:test';
import { QUOTA_PATTERNS } from '../bin/lib/constants.mjs';

const cli = fileURLToPath(new URL('../bin/herchestra.mjs', import.meta.url));
const testsDir = path.dirname(fileURLToPath(import.meta.url));
const windows = process.platform === 'win32';
let tools;

function run(args, { cwd, env = process.env } = {}) {
  const result = spawnSync(process.execPath, args, {
    // One CLI call can start several Git and stub processes on slow Windows runners.
    cwd, env, encoding: 'utf8', timeout: Number(process.env.HERCHESTRA_TEST_TIMEOUT_MS) || (windows ? 60_000 : 30_000), windowsHide: true,
  });
  assert.ifError(result.error);
  return result;
}

before(() => {
  tools = mkdtempSync(path.join(testsDir, '.orch-v03-tools-'));
  const fake = path.join(tools, 'fake.cjs');
  writeFileSync(fake, String.raw`
const fs = require('node:fs');
const path = require('node:path');
const windows = process.platform === 'win32';
const name = windows ? path.basename(process.execPath, '.exe') : process.argv[2];
if (name === 'opencode') {
  const models = process.env.ORCH_TEST_OPENCODE_MODELS;
  if (models === undefined) process.exit(1);
  fs.writeSync(1, models);
  process.exit(0);
}
if (name === 'hc' || name === 'herdr-app') {
  const args = process.argv.slice(windows ? 1 : 3);
  // Node resolves its script argument before the Windows preload runs.
  if (windows) args[0] = path.relative(process.cwd(), args[0]);
  fs.writeFileSync(path.join(process.env.ORCH_TEST_LOG_DIR, name + '-argv.json'), JSON.stringify(args));
  if (name === 'herdr-app' && args[0] === 'ls' && process.env.ORCH_TEST_FAIL_APP_LS) process.exit(1);
  if (name === 'herdr-app' && process.env.ORCH_TEST_LAYOUT) {
    if (args[0] === 'ls') fs.writeSync(1, process.env.ORCH_TEST_LAYOUT);
    else if (args[1] === 'tab.new') {
      const log = path.join(process.env.ORCH_TEST_LOG_DIR, 'tabs');
      fs.appendFileSync(log, JSON.stringify(args) + '\n');
      const n = fs.readFileSync(log, 'utf8').trim().split('\n').length;
      fs.writeSync(1, JSON.stringify({ tab: n === 1 ? 'fresh' : 'fresh' + n, terminal: 'root' + n }));
    }
    process.exit(0);
  }
  const failure = process.env.ORCH_TEST_LAUNCH;
  if (args[0] === 'run' && failure) {
    const root = process.env.ORCH_TEST_LOG_DIR;
    fs.copyFileSync(path.join(root, 'repo', '.orchestra', 'state.json'), path.join(root, 'reservation.json'));
    if (failure === 'dirty') fs.writeFileSync(path.join(args[6], 'partial.txt'), 'worker output');
    if (failure === 'commit') require('node:child_process').execFileSync('git',
      ['-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', '--allow-empty', '-m', 'worker commit'],
      { cwd: args[6], windowsHide: true });
    if (failure === 'conflict') fs.writeSync(1, '{"address":"t2"}');
    fs.writeSync(2, ['clean', 'conflict'].includes(failure) ? 'not started: invalid program' : 'lost reply');
    process.exit(1);
  }
  if (args[0] === 'run' && args[4] === process.env.ORCH_TEST_FAIL_WORKER) process.exit(1);
  if (args[0] === 'ls' && process.cwd() === process.env.ORCH_TEST_FAIL_LS_IN) process.exit(1);
  if (args[0] === 'send' && process.env.ORCH_TEST_FAIL_SEND) process.exit(1);
  if (name === 'hc' && process.env.ORCH_TEST_REPLIES) {
    fs.appendFileSync(path.join(process.env.ORCH_TEST_LOG_DIR, 'calls'), JSON.stringify(args) + '\n');
    if (process.env.ORCH_TEST_HANG === args.join(' ')) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 60000);
    if (args[0] === 'read') {
      if (process.env.ORCH_TEST_LOCK_ON_READ) fs.writeFileSync(path.join('.orchestra', 'state.json.lock'), 'busy');
      if (process.env.ORCH_TEST_READ_DELAY) Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, Number(process.env.ORCH_TEST_READ_DELAY));
    }
    if (args[0] === 'ls') {
      const calls = fs.readFileSync(path.join(process.env.ORCH_TEST_LOG_DIR, 'calls'), 'utf8');
      const poll = calls.trim().split('\n').filter(line => JSON.parse(line)[0] === 'ls').length;
      if (poll === Number(process.env.ORCH_TEST_FAIL_POLL)) process.exit(1);
      if (poll === 1 && process.env.ORCH_TEST_NEXT_STATE) {
        fs.writeFileSync(path.join('.orchestra', 'state.json'), process.env.ORCH_TEST_NEXT_STATE);
      }
      if (process.env.ORCH_TEST_REPORTS && poll === Number(process.env.ORCH_TEST_REPORT_POLL || 2)) {
        for (const [file, body] of Object.entries(JSON.parse(process.env.ORCH_TEST_REPORTS))) {
          fs.writeFileSync(path.join('.orchestra', 'reports', file), body);
        }
      }
    }
    const replies = JSON.parse(process.env.ORCH_TEST_REPLIES);
    const scripted = replies[args.join(' ')] ?? replies[args[0]];
    if (Array.isArray(scripted)) {
      const calls = fs.readFileSync(path.join(process.env.ORCH_TEST_LOG_DIR, 'calls'), 'utf8');
      const key = args.join(' ');
      const index = calls.trim().split('\n').filter(line => JSON.parse(line).join(' ') === key).length - 1;
      const reply = scripted[index] ?? scripted.at(-1);
      if (reply === undefined) process.exit(1);
      if (reply && reply.__exit) { if (reply.out) fs.writeSync(1, reply.out); fs.writeSync(2, reply.err || ''); process.exit(reply.__exit); }
      fs.writeSync(1, typeof reply === 'string' ? reply : JSON.stringify(reply));
      process.exit(0);
    }
    if (scripted !== undefined) {
      fs.writeSync(1, typeof scripted === 'string' ? scripted : JSON.stringify(scripted));
      process.exit(0);
    }
  }
  const reply = name === 'herdr-app' ? { spaces: [] }
    : args[0] === 'ls' ? { terminals: [] } : { address: 't-worker' };
  fs.writeSync(1, JSON.stringify(reply));
  process.exit(0);
}
`);
  for (const name of ['hc', 'herdr-app', 'opencode']) {
    if (windows) {
      // spawnSync without a shell needs an executable, so preload the stub into a renamed Node binary.
      copyFileSync(process.execPath, path.join(tools, `${name}.exe`));
    } else {
      writeFileSync(path.join(tools, name),
        `#!/bin/sh\nexec "$ORCH_TEST_NODE" "$ORCH_TEST_TOOLS/fake.cjs" ${name} "$@"\n`,
        { mode: 0o755 });
    }
  }
});

after(() => {
  if (tools) rmSync(tools, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
});

function fixture(t, { useGit = false } = {}) {
  const root = mkdtempSync(path.join(testsDir, '.orch-v03-'));
  t.after(() => rmSync(root, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const home = path.join(root, 'home');
  const cwd = path.join(root, 'repo');
  mkdirSync(home);
  mkdirSync(cwd);

  const pathKey = Object.keys(process.env).find((key) => key.toUpperCase() === 'PATH');
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(PATH|HOME|USERPROFILE|NODE_OPTIONS|GIT_.*|CODEX_HOME|CLAUDE_CONFIG_DIR)$/i.test(key)) delete env[key];
  }
  // Only Git fixtures need system tools. The Herdr stubs always come first.
  Object.assign(env, {
    PATH: useGit ? [tools, process.env[pathKey]].join(path.delimiter) : tools,
    HOME: home,
    USERPROFILE: home,
    GIT_CONFIG_NOSYSTEM: '1',
    GIT_CONFIG_GLOBAL: path.join(home, '.gitconfig'),
    GIT_CEILING_DIRECTORIES: root,
    HC_TERMINAL_ID: 't-test',
    ORCH_TEST_NODE: process.execPath,
    ORCH_TEST_TOOLS: tools,
    ORCH_TEST_LOG_DIR: root,
  });
  if (windows) {
    const fake = path.join(tools, 'fake.cjs').replaceAll('\\', '/');
    env.NODE_OPTIONS = `--require="${fake}"`;
  }

  return { cwd, env, home, root, hcLog: path.join(root, 'hc-argv.json') };
}

function git({ cwd, env }, ...args) {
  const result = spawnSync('git', args, {
    cwd, env, encoding: 'utf8', timeout: Number(process.env.HERCHESTRA_TEST_TIMEOUT_MS) || 30_000, windowsHide: true,
  });
  assert.ifError(result.error);
  return result;
}

function succeed(result) {
  assert.equal(result.status, 0, result.stderr || result.stdout);
  return result.stdout.trim();
}

function gitOutput(repo, ...args) {
  return succeed(git(repo, ...args));
}

function modelRows(fx, cwd = fx.cwd) {
  return succeed(run([cli, 'models'], { cwd, env: fx.env }))
    .split(/\r?\n/).slice(1).map((row) => row.replace(/\s+/g, ' '));
}

test('models lists all default tiers', (t) => {
  const fx = fixture(t);
  assert.deepEqual(modelRows(fx), [
    'claude small=haiku medium=sonnet large=opus',
    'codex small=effort=low medium=effort=medium large=effort=high',
    'opencode small=default medium=default large=default',
  ]);
});

test('models loads user overrides and gives repo-root overrides precedence', (t) => {
  const fx = fixture(t, { useGit: true });
  gitOutput(fx, 'init');
  const subdir = path.join(fx.cwd, 'nested');
  const userConfigDir = path.join(fx.home, '.herchestra');
  mkdirSync(subdir);
  mkdirSync(userConfigDir);
  writeFileSync(path.join(userConfigDir, 'config.json'), JSON.stringify({
    tiers: { claude: { small: 'user-small' }, opencode: { large: 'user/large' } },
  }));
  assert.deepEqual(modelRows(fx, subdir), [
    'claude small=user-small medium=sonnet large=opus',
    'codex small=effort=low medium=effort=medium large=effort=high',
    'opencode small=default medium=default large=user/large',
  ]);

  writeFileSync(path.join(fx.cwd, 'orch.config.json'), JSON.stringify({
    tiers: { claude: { small: 'repo-small' }, codex: { medium: { model: 'repo-codex', effort: 'high' } } },
  }));
  assert.deepEqual(modelRows(fx, subdir), [
    'claude small=repo-small medium=sonnet large=opus',
    'codex small=effort=low medium=repo-codex effort=high large=effort=high',
    'opencode small=default medium=default large=user/large',
  ]);
});

function spawnArgv(fx, agent, ...options) {
  succeed(run([cli, 'spawn', agent, 'demo', '--hidden', ...options, 'task'], fx));
  const args = JSON.parse(readFileSync(fx.hcLog, 'utf8'));
  assert.deepEqual(args.slice(0, 7), ['run', '--bg', '--json', '--name', 'demo', '--cwd', fx.cwd]);
  return args.slice(7, -1);
}

test('hidden Codex spawn passes high reasoning effort for the large tier', (t) => {
  const fx = fixture(t);
  assert.deepEqual(spawnArgv(fx, 'codex', '--tier', 'large'), [
    'codex', '--no-daemon', '-c', 'model_reasoning_effort="high"',
  ]);
});

test('explicit Codex model overrides the small tier model and keeps low effort', (t) => {
  const fx = fixture(t);
  const userConfigDir = path.join(fx.home, '.herchestra');
  mkdirSync(userConfigDir);
  writeFileSync(path.join(userConfigDir, 'config.json'), JSON.stringify({
    tiers: { codex: { small: { model: 'tier-model', effort: 'low' } } },
  }));
  assert.deepEqual(spawnArgv(fx, 'codex', '--tier', 'small', '--model', 'x'), [
    'codex', '--no-daemon', '-m', 'x', '-c', 'model_reasoning_effort="low"',
  ]);
});

test('Claude allows the exact report prefix and hc send fallback in both shells', (t) => {
  const fx = fixture(t);
  const rules = `Bash(hc send:*),PowerShell(hc send:*),Bash(node "${cli}" report:*),PowerShell(node "${cli}" report:*)`;
  assert.deepEqual(spawnArgv(fx, 'claude'), ['claude', '--allowedTools', rules, '--']);
});

test('a bin shim keeps the real herchestra.mjs path quoted in the footer and both report rules', t => {
  const fx = fixture(t);
  const shim = path.join(fx.root, windows ? 'global orch.mjs' : 'global orch');
  // Windows file symlinks can require privileges. A wrapper also changes argv[1].
  if (windows) writeFileSync(shim, `import "${new URL('../bin/orch.mjs', import.meta.url).href}";`);
  else symlinkSync(cli, shim);
  succeed(run([shim, 'spawn', 'claude', 'demo', '--hidden', 'task'], fx));
  const args = JSON.parse(readFileSync(fx.hcLog));
  const command = `node "${cli}" report`;
  assert.ok(args.at(-1).includes(`${command} demo DONE "<one-line summary>" --to t-test`));
  const rules = args[args.indexOf('--allowedTools') + 1].split(',');
  for (const shell of ['Bash', 'PowerShell']) assert.ok(rules.includes(`${shell}(${command}:*)`));
});

test('Claude --readonly limits built-ins and only permits report edits', (t) => {
  const fx = fixture(t);
  const argv = spawnArgv(fx, 'claude', '--readonly', '--require-enforced', '--agent-arg', '--verbose');
  assert.equal(argv[0], 'claude');
  assert.equal(argv[argv.indexOf('--tools') + 1], 'Read,Grep,Glob,Edit,Write,Bash,PowerShell');
  assert.equal(argv[argv.indexOf('--permission-mode') + 1], 'default');
  assert.equal(argv[argv.indexOf('--allowedTools') + 2], '--disallowedTools');
  // git diff/log/show --output would write anywhere despite the git inspection rules
  const denied = argv[argv.indexOf('--disallowedTools') + 1].split(',');
  assert.deepEqual(denied.filter(rule => rule.includes('(git ')),
    ['Bash(git * --output *)', 'PowerShell(git * --output *)', 'Bash(git *--output=*)', 'PowerShell(git *--output=*)',
      'Bash(git grep*)', 'PowerShell(git grep*)']);
  assert.equal(argv[argv.indexOf('--disallowedTools') + 2], '--permission-mode');
  const tools = argv[argv.indexOf('--allowedTools') + 1].split(',');
  for (const shell of ['Bash', 'PowerShell']) {
    assert.ok(tools.includes(`${shell}(git ls-tree:*)`));
    assert.ok(!tools.some(rule => rule.includes('git cat-file')));
    // git grep -nO<cmd> runs a program: not pre-approved, denied above
    assert.ok(!tools.some(rule => rule.includes('git grep')));
    assert.ok(!tools.includes(`${shell}(npm pack --dry-run)`));
    assert.deepEqual(tools.filter(rule => rule.startsWith(shell + '(npm')), [`${shell}(npm pack --dry-run --ignore-scripts)`]);
    // Exact set excludes generic gh, pr or review access, merge, approve, edit and api.
    assert.deepEqual(tools.filter(rule => rule.startsWith(shell + '(gh')), [
      'gh pr list:*', 'gh pr view:*', 'gh pr diff:*', 'gh pr checks:*', 'gh pr comment:*',
      'gh pr review * --comment', 'gh pr review * --comment *',
    ].map(rule => `${shell}(${rule})`));
    for (const flag of ['--approve', '-a', '--request-changes', '-r']) {
      assert.ok(denied.includes(`${shell}(gh pr review* ${flag}*)`));
    }
    for (const flag of ['--delete-last', '--edit-last']) {
      assert.ok(denied.includes(`${shell}(gh pr comment* ${flag}*)`));
    }
  }
  for (const tool of ['Bash(hc send:*)', 'PowerShell(hc send:*)', 'Read', 'Grep', 'Glob', 'Bash(git diff:*)', 'PowerShell(git diff:*)']) {
    assert.ok(tools.includes(tool), `missing ${tool}`);
  }
  const reports = path.join(fx.cwd, '.orchestra', 'reports');
  const absolute = windows ? '/' + reports[0].toLowerCase() + reports.slice(2).replaceAll('\\', '/') : reports;
  assert.deepEqual(tools.filter(t => /^(Edit|Write)/.test(t)), [`Edit(/${absolute}/**)`]);
  assert.ok(!tools.some(tool => ['Bash', 'PowerShell'].includes(tool)));
  const task = JSON.parse(readFileSync(fx.hcLog, 'utf8')).at(-1);
  assert.ok(task.includes('write only under ' + reports));
  assert.match(task, /Write\/Edit tools only, never the shell/);
  assert.match(task, /Run only these pre-approved shell commands.*ls-files\/ls-tree, npm pack --dry-run --ignore-scripts.*gh pr list/);
  assert.equal(JSON.parse(readFileSync(path.join(fx.cwd, '.orchestra', 'state.json'))).workers.demo.readonly, 'enforced');
});

test('Claude --readonly does not pre-approve git fetch with a default remote', t => {
  const fx = fixture(t, { useGit: true });
  gitOutput(fx, 'init');
  gitOutput(fx, 'remote', 'add', 'origin', 'example');
  const argv = spawnArgv(fx, 'claude', '--readonly');
  assert.doesNotMatch(argv[argv.indexOf('--allowedTools') + 1], /git fetch/);
  assert.doesNotMatch(JSON.parse(readFileSync(fx.hcLog, 'utf8')).at(-1), /git fetch/);
});

for (const agent of ['opencode', 'codex']) {
  test(`${agent} --readonly is advisory and --require-enforced refuses before reservation`, t => {
    const fx = fixture(t);
    const args = [cli, 'spawn', agent, 'demo', '--hidden', '--readonly'];
    const failure = run([...args, '--require-enforced', '--worktree', 'task'], fx);
    assert.equal(failure.status, 1);
    assert.match(failure.stderr, /advisory/);
    assert.equal(existsSync(fx.hcLog), false);
    assert.equal(existsSync(path.join(fx.cwd, '.orchestra')), false);
    const result = JSON.parse(succeed(run([...args, 'task'], fx)));
    assert.equal(result.readonly, 'advisory');
    assert.equal(JSON.parse(readFileSync(path.join(fx.cwd, '.orchestra', 'state.json'))).workers.demo.readonly, result.readonly);
    const argv = JSON.parse(readFileSync(fx.hcLog));
    assert.ok(argv.at(-1).includes(path.join(fx.cwd, '.orchestra', 'reports')));
    assert.ok(!argv.includes('-s'), 'do not break hc send with a sandbox');
  });
}

test('refuse missing --readonly and Claude permission overrides before reservation', t => {
  const fx = fixture(t);
  for (const flags of [['--require-enforced'], ['--readonly', '--agent-arg', '--dangerously-skip-permissions']]) {
    assert.equal(run([cli, 'spawn', 'claude', 'demo', '--hidden', ...flags, 'task'], fx).status, 1);
  }
  assert.equal(existsSync(path.join(fx.cwd, '.orchestra')), false);
});

test('a config file with a UTF-8 BOM still parses', (t) => {
  const fx = fixture(t);
  const userConfigDir = path.join(fx.home, '.herchestra');
  mkdirSync(userConfigDir);
  writeFileSync(path.join(userConfigDir, 'config.json'),
    '\uFEFF' + JSON.stringify({ tiers: { claude: { small: 'bom-model' } } }));
  assert.deepEqual(spawnArgv(fx, 'claude', '--tier', 'small').slice(0, 3), ['claude', '--model', 'bom-model']);
});

test('task words after the task starts are not parsed as options', (t) => {
  const fx = fixture(t);
  succeed(run([cli, 'spawn', 'claude', 'demo', '--hidden', '--no-footer', 'add', '--verbose', 'and', '--model', 'x'], fx));
  const args = JSON.parse(readFileSync(fx.hcLog, 'utf8'));
  assert.equal(args.at(-1), 'add --verbose and --model x');
  assert.ok(!args.includes('--model'), 'task --model must not become an option');
});

test('a literal -- inside the task text is kept', (t) => {
  const fx = fixture(t);
  succeed(run([cli, 'spawn', 'claude', 'demo', '--hidden', '--no-footer', 'explain', '--', 'file.txt'], fx));
  const args = JSON.parse(readFileSync(fx.hcLog, 'utf8'));
  assert.equal(args.at(-1), 'explain -- file.txt');
});

test('spawn rejects an invalid tier before launching hc', (t) => {
  const fx = fixture(t);
  const result = run([cli, 'spawn', 'codex', 'demo', '--hidden', '--tier', 'invalid', 'task'], fx);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /--tier must be one of small, medium, large/);
  assert.equal(existsSync(fx.hcLog), false);
});

function commit(repo, message, ...options) {
  gitOutput(repo, '-c', 'user.name=t', '-c', 'user.email=t@t', 'commit', ...options, '-m', message);
}

test('review pins both endpoints, saves the exact diff and launches independent readonly workers', t => {
  const fx = fixture(t, { useGit: true });
  fx.env.ORCH_TEST_REPLIES = '{}';
  gitOutput(fx, 'init', '-b', 'list');
  commit(fx, 'common', '--allow-empty');
  gitOutput(fx, 'branch', 'collect');
  writeFileSync(path.join(fx.cwd, 'left'), 'base only\n');
  gitOutput(fx, 'add', 'left');
  commit(fx, 'base');
  const base = gitOutput(fx, 'rev-parse', 'HEAD');
  gitOutput(fx, 'checkout', 'collect');
  writeFileSync(path.join(fx.cwd, 'right'), 'head only  \n');
  gitOutput(fx, 'add', 'right');
  commit(fx, 'head');
  const head = gitOutput(fx, 'rev-parse', 'HEAD');
  const nested = path.join(fx.cwd, 'nested');
  mkdirSync(nested);
  const range = 'list...collect';
  const rejected = run([cli, 'review', 'list..collect', '--hidden', '--id', 'demo'], fx);
  assert.equal(rejected.status, 1);
  assert.match(rejected.stderr, /list\.\.\.collect.*base.*ancestor.*head/);
  assert.equal(existsSync(fx.hcLog), false);
  assert.equal(existsSync(path.join(fx.cwd, '.orchestra', 'reviews', 'demo')), false);
  const focus = 'Check retries';
  const result = run([cli, 'review', range, '--hidden', '--id', 'demo', '--focus', focus], { ...fx, cwd: nested });
  const dir = path.join(fx.cwd, '.orchestra', 'reviews', 'demo');
  const agents = ['claude', 'codex'];
  const reviewers = ['demo-claude', 'demo-codex'];
  // one changed line: the reviewers are sized medium automatically
  assert.deepEqual(JSON.parse(succeed(result)), { id: 'demo', dir, base, head, tier: 'medium', reviewers });
  assert.ok(result.stderr.includes(`node "${cli}" wait all, then node "${cli}" review collect demo`));
  const meta = JSON.parse(readFileSync(path.join(dir, 'meta.json'), 'utf8'));
  assert.deepEqual(meta, { id: 'demo', range, base, head, agents, focus, started: meta.started, results: meta.results,
    tier: 'medium', tierSource: 'auto' });
  const results = path.join(fx.cwd, '.orchestra', 'reports', meta.results);
  assert.ok(Date.parse(meta.started));
  const patch = readFileSync(path.join(dir, 'diff.patch'), 'utf8');
  assert.equal(patch, git(fx, 'diff', base + '...' + head).stdout);
  assert.doesNotMatch(patch, /base only/);
  const state = JSON.parse(readFileSync(path.join(fx.cwd, '.orchestra', 'state.json'), 'utf8'));
  const calls = readFileSync(path.join(fx.root, 'calls'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(calls.length, 2);
  for (const [i, agent] of agents.entries()) {
    const w = state.workers[reviewers[i]];
    assert.equal(w.readonly, agent === 'claude' ? 'enforced' : 'advisory');
    assert.equal(w.review, 'demo');
    assert.equal(w.tier, 'medium');
    assert.equal(w.worktree, null);
    assert.deepEqual(calls[i].slice(0, 7), ['run', '--bg', '--json', '--name', reviewers[i], '--cwd', fx.cwd]);
    const task = calls[i].at(-1);
    assert.ok(task.includes('Your working directory is the repository. Run git here without -C because git -C pauses for approval.'));
    assert.equal(task.includes('Write/Edit tools only'), agent === 'claude');
    assert.match(task, /Run one git command at a time without variables, pipes, ; or && because compound commands pause for approval\. Use Read for line ranges and Grep for searches\./);
    for (const part of [head, base, focus, '.orchestra/reviews/demo/diff.patch', path.join(results, agent + '.json'),
      'Do not open other reviewers', '[]', 'DONE', 'Read-only task']) assert.ok(task.includes(part), part);
    assert.ok(!task.includes(agents[1 - i] + '.json'));
  }
  assert.equal(existsSync(path.join(fx.root, 'herdr-app-argv.json')), false);
  assert.equal(gitOutput(fx, 'status', '--porcelain'), '');
  writeFileSync(path.join(results, 'claude.json'), '[]');
  assert.match(succeed(run([cli, 'review', 'list'], fx)), /demo.*claude.json/);
  assert.deepEqual(JSON.parse(succeed(run([cli, 'review', 'collect', 'demo', '--json'], fx))).counts, { claude: 0, codex: null });

  const other = JSON.parse(succeed(run([cli, 'review', 'collect^..collect', '--hidden',
    '--agents', 'opencode,claude', '--tier', 'medium'], fx)));
  assert.match(other.id, /^r-\d{8}-\d{6}$/);
  assert.deepEqual(other.reviewers, [other.id + '-opencode', other.id + '-claude']);
  assert.equal(readFileSync(path.join(other.dir, 'diff.patch'), 'utf8'), git(fx, 'diff', head + '^..' + head).stdout);
  commit(fx, 'move head', '--allow-empty');
  assert.equal(run([cli, 'review', range, '--hidden', '--id', 'demo'], fx).status, 1);
  assert.equal(JSON.parse(readFileSync(path.join(dir, 'meta.json'), 'utf8')).head, head);
});

test('review sizes reviewers by changed lines unless --tier is given', t => {
  const fx = fixture(t, { useGit: true });
  fx.env.ORCH_TEST_REPLIES = '{}';
  gitOutput(fx, 'init', '-b', 'main');
  commit(fx, 'base', '--allow-empty');
  writeFileSync(path.join(fx.cwd, 'big'), 'x\n'.repeat(300));
  gitOutput(fx, 'add', 'big');
  commit(fx, 'big');
  const start = (...extra) => JSON.parse(succeed(run([cli, 'review', 'HEAD~1..HEAD', '--hidden', ...extra], fx))).tier;
  assert.equal(start('--id', 'r1'), 'large');
  assert.equal(start('--id', 'r2', '--tier', 'small'), 'small');
});

test('review validates the whole request before creating files or starting any worker', t => {
  const fx = fixture(t, { useGit: true });
  gitOutput(fx, 'init');
  commit(fx, 'initial', '--allow-empty');
  for (const args of [
    ['HEAD'], ['HEAD..'], ['HEAD....HEAD'], ['HEAD..missing'], ['HEAD..HEAD..HEAD'],
    ...[['--agents', 'claude'], ['--agents', 'codex,codex'], ['--agents', 'codex,other'],
      ['--tier', 'huge'], ['--id', '../bad'], ['--id', 'a'.repeat(25), '--agents', 'codex,opencode']]
      .map(opts => ['HEAD..HEAD', ...opts]),
  ]) {
    assert.equal(run([cli, 'review', ...args, '--hidden'], fx).status, 1, args.join(' '));
  }
  assert.equal(existsSync(fx.hcLog), false);
  assert.equal(existsSync(path.join(fx.cwd, '.orchestra')), false);
});

function reviewFixture(t) {
  const fx = fixture(t);
  delete fx.env.HC_TERMINAL_ID;
  const dir = path.join(fx.cwd, '.orchestra', 'reviews', 'sample');
  mkdirSync(dir, { recursive: true });
  const write = (key, value) => writeFileSync(path.join(dir, key + '.json'), JSON.stringify(value));
  write('meta', { id: 'sample', range: 'main...topic', base: 'abc', head: 'def', agents: ['claude', 'codex', 'opencode'] });
  return { fx, dir, write };
}

test('review collect tells running, ended and unknown reviewers apart when a result is missing', t => {
  const { fx, dir, write } = reviewFixture(t);
  write('meta', { id: 'sample', range: 'main...topic', base: 'abc', head: 'def', tier: 'high',
    agents: ['claude', 'codex', 'opencode'] });
  const finding = { file: 'x.js', line: 1, severity: 'low', title: 'T', scenario: 'S' };
  write('claude', [finding]);
  const started = new Date(Date.now() - 60000).toISOString();
  const w = terminal => ({ agent: 'codex', terminal, cwd: fx.cwd, started });
  mkdirSync(path.join(fx.cwd, '.orchestra', 'reports'), { recursive: true });
  // codex: live terminal without a report -> running; opencode: no worker in state -> unknown
  writeFileSync(path.join(fx.cwd, '.orchestra', 'state.json'), JSON.stringify({ workers: { 'sample-codex': w('t-c') } }));
  fx.env.ORCH_TEST_REPLIES = JSON.stringify({ ls: { terminals: [{ address: 't-c', state: 'live', status: 'working' }] } });
  const collect = () => run([cli, 'review', 'collect', 'sample', '--json'], fx);
  let res = collect();
  assert.deepEqual(JSON.parse(succeed(res)).missing, { codex: 'running', opencode: 'unknown' });
  assert.doesNotMatch(res.stderr, /ended without a result/);
  assert.match(succeed(run([cli, 'review', 'collect', 'sample'], fx)), /claude: 1, codex: no result \(running\), opencode: no result \(unknown\)/);
  assert.match(readFileSync(path.join(dir, 'report.md'), 'utf8'), /Agents: claude: 1, codex: no result \(running\), opencode: no result \(unknown\)/);
  // terminal gone -> ended, with the re-run hint
  fx.env.ORCH_TEST_REPLIES = JSON.stringify({ ls: { terminals: [] } });
  res = collect();
  assert.equal(JSON.parse(succeed(res)).missing.codex, 'ended');
  assert.match(res.stderr, /warning: codex: reviewer sample-codex ended without a result; re-run with: .*review main\.\.\.topic --agents claude,codex,opencode --tier high$/m);
  assert.doesNotMatch(res.stderr, /--id/);
  // finished terminal -> ended
  fx.env.ORCH_TEST_REPLIES = JSON.stringify({ ls: { terminals: [{ address: 't-c', state: 'finished', exit_code: 0 }] } });
  assert.equal(JSON.parse(succeed(collect())).missing.codex, 'ended');
  // live but idle: maybe a pause, so no re-run advice, only a check hint
  fx.env.ORCH_TEST_REPLIES = JSON.stringify({ ls: { terminals: [{ address: 't-c', state: 'live', status: 'idle' }] } });
  res = collect();
  assert.equal(JSON.parse(succeed(res)).missing.codex, 'idle');
  assert.match(res.stderr, /warning: codex: reviewer sample-codex is idle without a result; check it with .*read sample-codex before re-running/);
  assert.doesNotMatch(res.stderr, /re-run with/);
  // status done -> ended
  fx.env.ORCH_TEST_REPLIES = JSON.stringify({ ls: { terminals: [{ address: 't-c', state: 'live', status: 'done' }] } });
  assert.equal(JSON.parse(succeed(collect())).missing.codex, 'ended');
  // OpenCode reports status as an object
  const objStatus = state => { fx.env.ORCH_TEST_REPLIES = JSON.stringify({ ls: { terminals: [{ address: 't-c', state: 'live', status: { app: 'opencode', state } }] } }); };
  objStatus('done');
  assert.equal(JSON.parse(succeed(collect())).missing.codex, 'ended');
  objStatus('idle');
  assert.equal(JSON.parse(succeed(collect())).missing.codex, 'idle');
  objStatus('working');
  assert.equal(JSON.parse(succeed(collect())).missing.codex, 'running');
  fx.env.ORCH_TEST_REPLIES = JSON.stringify({ ls: { terminals: [{ address: 't-c', state: 'live', status: 'working' }] } });
  // reported but no result file -> ended even while the terminal is live
  fx.env.ORCH_TEST_REPLIES = JSON.stringify({ ls: { terminals: [{ address: 't-c', state: 'live', status: 'working' }] } });
  writeFileSync(path.join(fx.cwd, '.orchestra', 'reports', 'sample-codex-1.md'),
    `name: sample-codex\noutcome: DONE\nterminal: t-c\ntime: ${new Date().toISOString()}\nsummary: x\n\n`);
  assert.equal(JSON.parse(succeed(collect())).missing.codex, 'ended');
  // a reviewer with a result is not listed
  write('codex', []);
  assert.deepEqual(JSON.parse(succeed(collect())).missing, { opencode: 'unknown' });
});

test('review collect groups by location and distinct agents, validates findings and orders sections', t => {
  const { fx, dir, write } = reviewFixture(t);
  const finding = (line, title, severity = 'low', file = 'x.js') =>
    ({ file, line, severity, title, scenario: 'Input ' + title });
  write('claude', [
    finding(13, 'Crash', 'high'), finding(0, 'Bad config'), finding(0, 'Other'),
    finding(2, 'Bad config'), finding(17, 'Solo'), finding(18, 'Still solo'),
    finding(50, 'Later', 'medium'), finding(5, 'Elsewhere', 'medium', 'a.js'),
    null, {}, finding(-1, 'Negative'), finding(1.5, 'Fraction'), finding(1, 'Bad', 'fatal'),
    finding(1, 'Two\nlines'), { ...finding(1, 'Bad fix'), fix: 5 }, { ...finding(1, 'No scenario'), scenario: '' },
  ]);
  write('codex', [finding(10, 'Panic'), finding(0, 'BAD CONFIG'), finding(13, 'Different file', 'high', 'y.js')]);
  write('opencode', [{ ...finding(12, 'Third'), scenario: 'input\n## Injected', fix: 'Reject input' }]);
  const cmd = [cli, 'review', 'collect', 'sample'];
  const result = run([...cmd, '--json'], fx);
  const data = JSON.parse(succeed(result));
  assert.match(result.stderr, /claude.*8 invalid/);
  assert.deepEqual(data.counts, { claude: 8, codex: 3, opencode: 1 });
  assert.deepEqual(data.agreed.map(g => [g.line, g.severity]), [[10, 'high'], [0, 'low']]);
  assert.deepEqual(data.only.claude.map(g => [g.file, g.line]),
    [['a.js', 5], ['x.js', 50], ['x.js', 0], ['x.js', 2], ['x.js', 17]]);
  assert.equal(data.only.claude.at(-1).findings.length, 2);
  assert.equal(data.only.codex[0].file, 'y.js');
  const report = readFileSync(path.join(dir, 'report.md'), 'utf8');
  assert.match(report, /main\.\.\.topic[\s\S]*abc[\s\S]*def[\s\S]*claude: 8, codex: 3, opencode: 1/);
  assert.match(report, /input ## Injected\s+- Fix: Reject input/);
  assert.match(report, /## Agreed[\s\S]*x.js:10 \[high\][\s\S]*Input Panic[\s\S]*Input Crash[\s\S]*## Only claude/);
  const summary = succeed(run(cmd, fx));
  assert.match(summary, /Agreed: 2, Only claude: 5, Only codex: 1, Only opencode: 0/);
  assert.ok(summary.includes(path.join(dir, 'report.md')));
  assert.equal(existsSync(fx.hcLog), false);
});

test('review list checks file existence, collect distinguishes absent or malformed results from []', t => {
  const { fx, dir, write } = reviewFixture(t);
  write('claude', {});
  writeFileSync(path.join(dir, 'codex.json'), '[incomplete');
  const list = succeed(run([cli, 'review', 'list'], fx));
  assert.match(list, /sample.*main\.\.\.topic.*claude,codex,opencode.*claude.json.*codex.json/);
  assert.doesNotMatch(list, /opencode.json/);
  const cmd = [cli, 'review', 'collect', 'sample'];
  assert.match(succeed(run(cmd, fx)), /claude: no result \(unknown\), codex: no result \(unknown\), opencode: no result \(unknown\)/);
  write('claude', []);
  assert.deepEqual(JSON.parse(succeed(run([...cmd, '--json'], fx))).counts, { claude: 0, codex: null, opencode: null });
  assert.match(readFileSync(path.join(dir, 'report.md'), 'utf8'), /claude: 0, codex: no result \(unknown\), opencode: no result \(unknown\)/);
  assert.equal(existsSync(fx.hcLog), false);
});

test('review releases failed reservations, permits retry and preserves an already started reviewer', t => {
  const fx = fixture(t, { useGit: true });
  gitOutput(fx, 'init');
  commit(fx, 'initial', '--allow-empty');
  const cmd = [cli, 'review', 'HEAD..HEAD', '--id', 'retry', '--hidden'];
  const folder = path.join(fx.cwd, '.orchestra');
  const dir = path.join(folder, 'reviews', 'retry');
  const workers = () => Object.keys(JSON.parse(readFileSync(path.join(folder, 'state.json'), 'utf8')).workers);
  fx.env.ORCH_TEST_FAIL_WORKER = 'retry-claude';
  assert.equal(run(cmd, fx).status, 1);
  assert.deepEqual(workers(), []);
  assert.equal(existsSync(dir), false);
  fx.env.ORCH_TEST_FAIL_WORKER = 'retry-codex';
  const result = run(cmd, fx);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /partially started: retry-claude/);
  assert.deepEqual(workers(), ['retry-claude']);
  assert.equal(readFileSync(path.join(dir, 'diff.patch'), 'utf8'), '');
  assert.equal(existsSync(path.join(dir, 'meta.json')), true);
});

function launchFixture(t, failure, replies = {}) {
  const fx = fixture(t, { useGit: true });
  gitOutput(fx, 'init', '-b', 'main');
  commit(fx, 'base', '--allow-empty');
  fx.env.ORCH_TEST_LAUNCH = failure;
  const wt = path.join(fx.root, 'repo-wt-demo');
  // a terminal this launch started has this orchestrator as parent and the worktree as cwd
  if (Array.isArray(replies.ls?.terminals)) {
    replies = { ...replies, ls: { terminals: replies.ls.terminals.map(x => x.name === 'demo'
      ? { parent: 't-test', cwd: wt, ...x } : x) } };
  }
  fx.env.ORCH_TEST_REPLIES = JSON.stringify(replies);
  const result = run([cli, 'spawn', 'opencode', 'demo', '--hidden', '--worktree', 'task'], fx);
  const record = JSON.parse(readFileSync(path.join(fx.cwd, '.orchestra', 'state.json'))).workers.demo;
  return { fx, result, record, wt };
}

for (const state of ['live', 'finished']) {
  test(`recover a ${state} terminal by name after hc run fails`, t => {
    const ls = { terminals: [{ name: 'other', address: 't1', state: 'live' }, { name: 'demo', address: 't2', state }] };
    const { fx, result, record, wt } = launchFixture(t, 'started', { ls });
    const reservation = JSON.parse(readFileSync(path.join(fx.root, 'reservation.json'))).workers.demo;
    assert.equal(reservation.reserved, true);
    assert.deepEqual(reservation.worktree, {
      path: wt, branch: 'orch/demo', repo: fx.cwd, base: 'main', baseSha: gitOutput(fx, 'rev-parse', 'HEAD'),
    });
    const spawned = JSON.parse(succeed(result));
    assert.match(spawned.warning, /Recovered.*t2/);
    assert.equal(spawned.terminal, 't2');
    assert.equal(record.terminal, 't2');
    assert.equal(record.readonly, false);
    assert.equal(record.reserved, undefined);
    assert.equal(gitOutput({ ...fx, cwd: wt }, 'branch', '--show-current'), 'orch/demo');
    assert.deepEqual(JSON.parse(readFileSync(fx.hcLog)), ['ls', '--json', '--all']);
  });
}

test('a same-named terminal from another stream is not adopted after a failed launch', t => {
  for (const other of [{ parent: 't-sub' }, { cwd: path.join(path.sep, 'elsewhere') }]) {
    const ls = { terminals: [{ name: 'demo', address: 't9', state: 'live', ...other }] };
    const { result, record, wt } = launchFixture(t, 'started', { ls });
    assert.equal(result.status, 1);
    assert.match(result.stderr, /not started by this launch/);
    assert.equal(record.status, 'launch-unknown');
    assert.equal(record.terminal, null);
    assert.ok(existsSync(wt));
  }
});

test('stdout makes even a not-started error ambiguous', t => {
  const { result } = launchFixture(t, 'conflict', { ls: { terminals: [{ name: 'demo', address: 't2', state: 'live' }] } });
  assert.equal(JSON.parse(succeed(result)).terminal, 't2');
});

for (const failure of ['clean', 'empty']) {
  test(`roll back when there is no worker output (${failure})`, t => {
    const { fx, result, record, wt } = launchFixture(t, failure);
    assert.equal(result.status, 1);
    assert.match(result.stderr, /hc run failed/);
    assert.equal(record, undefined);
    assert.equal(existsSync(wt), false);
    assert.equal(gitOutput(fx, 'branch', '--list', 'orch/demo'), '');
    assert.equal(JSON.parse(readFileSync(fx.hcLog))[0], failure === 'clean' ? 'run' : 'ls');
  });
}

for (const failure of ['dirty', 'commit', 'unreadable-list']) {
  test(`preserve worktree and record launch-unknown on ${failure}`, t => {
    const { fx, result, record, wt } = launchFixture(t, failure, failure === 'unreadable-list' ? { ls: 'broken' } : {});
    assert.equal(result.status, 1);
    assert.match(result.stderr, /launch-unknown.*hc ls.*git -C/);
    assert.equal(record.status, 'launch-unknown');
    assert.equal(record.terminal, null);
    assert.equal(record.worktree.path, wt);
    assert.equal(gitOutput({ ...fx, cwd: wt }, 'branch', '--show-current'), 'orch/demo');
    if (failure === 'dirty') assert.equal(readFileSync(path.join(wt, 'partial.txt'), 'utf8'), 'worker output');
    if (failure === 'commit') assert.equal(gitOutput(fx, 'log', '-1', '--format=%s', 'orch/demo'), 'worker commit');
  });
}

test('recover missing address and malformed launch JSON even on zero exit', t => {
  for (const reply of [{}, 'invalid']) {
    const { result } = launchFixture(t, '', { run: reply, ls: { terminals: [{ name: 'demo', address: 't3', state: 'live' }] } });
    assert.equal(JSON.parse(succeed(result)).terminal, 't3');
  }
});

function workerFixture(t) {
  const main = fixture(t, { useGit: true });
  gitOutput(main, 'init', '-b', 'fixture-base');
  commit(main, 'Initial commit', '--allow-empty');
  gitOutput(main, 'branch', '-m', 'main');
  gitOutput(main, 'config', 'user.name', 't');
  gitOutput(main, 'config', 'user.email', 't@t');
  const spawned = JSON.parse(succeed(run([cli, 'spawn', 'opencode', 'w1', '--worktree', '--hidden', 'task'], main)));
  const worktree = { ...main, cwd: path.join(main.root, 'repo-wt-w1') };
  return { main, worktree, spawned };
}

test('linked checkouts share only the main repository reports directory for output', t => {
  const { main, worktree } = workerFixture(t);
  const task = JSON.parse(readFileSync(main.hcLog)).at(-1);
  assert.ok(task.includes(`Orchestrator checkout: "${main.cwd}". Read .orchestra/ files referenced by the task there.`));
  const result = JSON.parse(succeed(run([cli, 'spawn', 'claude', 'reviewer', '--hidden', '--readonly', 'task'], worktree)));
  assert.equal(result.readonly, 'enforced');
  const reports = path.join(main.cwd, '.orchestra', 'reports');
  assert.ok(existsSync(reports));
  assert.ok(JSON.parse(readFileSync(main.hcLog)).at(-1).includes('write only under ' + reports));
  assert.doesNotMatch(JSON.parse(readFileSync(main.hcLog)).at(-1), /Orchestrator checkout:/);
  assert.equal(existsSync(path.join(worktree.cwd, '.orchestra', 'reports')), false);
});

test('worktree spawn creates the sibling checkout and installs its push-blocking hook', (t) => {
  const { main, worktree, spawned } = workerFixture(t);
  assert.equal(spawned.worktree.path, worktree.cwd);
  assert.equal(spawned.worktree.branch, 'orch/w1');
  assert.equal(gitOutput(worktree, 'branch', '--show-current'), 'orch/w1');
  assert.equal(gitOutput(main, 'branch', '--show-current'), 'main');

  const origin = path.join(main.root, 'origin.git');
  gitOutput(main, 'init', '--bare', origin);
  gitOutput(main, 'remote', 'add', 'origin', origin);
  // Run the hook through Git in each checkout without transferring any refs.
  const hook = ['hook', 'run', '--ignore-missing', 'pre-push', '--', 'origin', origin];
  const blocked = git(worktree, ...hook);
  assert.equal(blocked.status, 1);
  assert.match(blocked.stderr, /herchestra: git push is blocked/);
  succeed(git(main, ...hook));
});

test('merge with a successful check creates a two-parent commit on main', (t) => {
  const { main, worktree } = workerFixture(t);
  const base = gitOutput(main, 'rev-parse', 'HEAD');
  writeFileSync(path.join(worktree.cwd, 'worker.txt'), 'worker output\n');
  gitOutput(worktree, 'add', 'worker.txt');
  commit(worktree, 'Add worker output');
  const workerHead = gitOutput(worktree, 'rev-parse', 'HEAD');

  const output = succeed(run([cli, 'merge', 'w1', '--check', 'echo orch-v03-check'], main));
  assert.match(output, /^orch-v03-check\s*$/m);
  assert.match(output, /^check passed in \d+\.\ds$/m);
  assert.equal(gitOutput(main, 'log', '-1', '--format=%P'), `${base} ${workerHead}`);
  assert.equal(gitOutput(main, 'show', 'HEAD:worker.txt'), 'worker output');
});

test('merge times failed checks and prints a quoted reset --keep recovery with a reset --hard warning', t => {
  const { main, worktree } = workerFixture(t);
  const base = gitOutput(main, 'rev-parse', 'HEAD');
  commit(worktree, 'Worker change', '--allow-empty');
  const result = run([cli, 'merge', 'w1', '--check', 'exit 3'], main);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /^herchestra: check failed in \d+\.\ds after merge \(exit 3\)\./m);
  const quoted = process.platform === 'win32' ? `'${main.cwd.replace(/['\u2018\u2019\u201A\u201B]/g, c => c + c)}'` : `'${main.cwd.replaceAll("'", "'\\''")}'`;
  assert.ok(result.stderr.includes(`Undo with: git -C ${quoted} reset --keep ${base}`));
  assert.ok(!result.stderr.includes(`reset --hard ${base}`), 'no copy-paste reset --hard command');
  assert.match(result.stderr, /Do not use reset --hard until you have copied/);
});

test('merge refuses a worktree with uncommitted changes', (t) => {
  const { main, worktree } = workerFixture(t);
  const base = gitOutput(main, 'rev-parse', 'HEAD');
  writeFileSync(path.join(worktree.cwd, 'dirty.txt'), 'uncommitted\n');
  const result = run([cli, 'merge', 'w1'], main);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /w1 has uncommitted changes/);
  assert.equal(gitOutput(main, 'rev-parse', 'HEAD'), base);
});

test('merge refusal lists untracked paths and caps at 10 with a count', (t) => {
  const { main, worktree } = workerFixture(t);
  writeFileSync(path.join(worktree.cwd, 'one.txt'), 'x\n');
  let result = run([cli, 'merge', 'w1'], main);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /\?\? one\.txt/);
  for (let i = 0; i < 12; i++) writeFileSync(path.join(worktree.cwd, `f${String(i).padStart(2, '0')}.txt`), 'x\n');
  result = run([cli, 'merge', 'w1'], main);
  assert.match(result.stderr, /\.\.\. and 3 more/);
});

test('merge refusal on a dirty main checkout lists the path', (t) => {
  const { main, worktree } = workerFixture(t);
  commit(worktree, 'Worker change', '--allow-empty');
  writeFileSync(path.join(main.cwd, 'outside2.txt'), 'x\n');
  gitOutput(main, 'add', 'outside2.txt');
  const result = run([cli, 'merge', 'w1'], main);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /staged: outside2\.txt/);
});

test('merge main-checkout refusal omits untracked and allowed .orchestra entries', (t) => {
  const { main, worktree } = workerFixture(t);
  commit(worktree, 'Worker change', '--allow-empty');
  writeFileSync(path.join(main.cwd, 'secret-untracked.txt'), 'x\n');
  writeFileSync(path.join(main.cwd, 'blocker.txt'), 'x\n');
  gitOutput(main, 'add', 'blocker.txt');
  const result = run([cli, 'merge', 'w1'], main);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /staged: blocker\.txt/);
  assert.doesNotMatch(result.stderr, /secret-untracked/);
});

test('merge --check fails on a failing pipeline stage (pipefail)', { skip: process.platform === 'win32' }, (t) => {
  if (spawnSync('bash', ['-c', 'true'], { stdio: 'ignore' }).status !== 0) return t.skip('bash not available');
  const { main, worktree } = workerFixture(t);
  commit(worktree, 'Worker change', '--allow-empty');
  const result = run([cli, 'merge', 'w1', '--check', 'false | true'], main);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /check failed/);
});

test('merge --check prefix probes pipefail in a subshell and runs the command', { skip: process.platform === 'win32' }, (t) => {
  const src = readFileSync(new URL('../bin/lib/workers.mjs', import.meta.url), 'utf8');
  assert.ok(src.includes('if (set -o pipefail) 2>/dev/null; then set -o pipefail; fi'));
  const { main, worktree } = workerFixture(t);
  commit(worktree, 'Worker change', '--allow-empty');
  assert.match(succeed(run([cli, 'merge', 'w1', '--check', 'echo ran'], main)), /^ran$/m);
});

test('merge --check ignores BASH_ENV that turns pipefail off', { skip: process.platform === 'win32' }, (t) => {
  if (spawnSync('bash', ['-c', 'true'], { stdio: 'ignore' }).status !== 0) return t.skip('bash not available');
  const { main, worktree } = workerFixture(t);
  commit(worktree, 'Worker change', '--allow-empty');
  const rc = path.join(main.cwd, 'off.sh');
  writeFileSync(rc, 'set +o pipefail\n');
  const result = run([cli, 'merge', 'w1', '--check', 'false | true'], { ...main, env: { ...main.env, BASH_ENV: rc } });
  assert.equal(result.status, 1);
  assert.match(result.stderr, /check failed/);
});

test('merge --check keeps a leading comment line safe', { skip: process.platform === 'win32' }, (t) => {
  const { main, worktree } = workerFixture(t);
  commit(worktree, 'Worker change', '--allow-empty');
  const output = succeed(run([cli, 'merge', 'w1', '--check', '# note\ntrue | true'], main));
  assert.match(output, /check passed/);
});

test('merge allows tracked .orchestra changes and preserves them', (t) => {
  const { main, worktree } = workerFixture(t);
  const orch = path.join(main.cwd, '.orchestra', 'log.txt');
  mkdirSync(path.dirname(orch), { recursive: true });
  writeFileSync(orch, 'original\n');
  gitOutput(main, 'add', '-f', '.orchestra/log.txt');
  commit(main, 'Track .orchestra log');
  writeFileSync(orch, 'dirty log\n');
  writeFileSync(path.join(worktree.cwd, 'worker.txt'), 'worker output\n');
  gitOutput(worktree, 'add', 'worker.txt');
  commit(worktree, 'Add worker output');

  const output = succeed(run([cli, 'merge', 'w1'], main));
  assert.match(output, /^merged orch\/w1 into main$/m);
  assert.equal(gitOutput(main, 'show', 'HEAD:worker.txt'), 'worker output');
  assert.equal(readFileSync(orch, 'utf8'), 'dirty log\n');
});

test('merge still refuses tracked changes outside .orchestra', (t) => {
  const { main, worktree } = workerFixture(t);
  commit(worktree, 'Worker change', '--allow-empty');
  writeFileSync(path.join(main.cwd, 'outside.txt'), 'dirty\n');
  gitOutput(main, 'add', 'outside.txt');
  commit(main, 'Track outside.txt');
  const head = gitOutput(main, 'rev-parse', 'HEAD');
  writeFileSync(path.join(main.cwd, 'outside.txt'), 'changed\n');
  const result = run([cli, 'merge', 'w1'], main);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /the main checkout has uncommitted changes/);
  assert.equal(gitOutput(main, 'rev-parse', 'HEAD'), head);
});

test('merge refuses when the branch changes the same tracked .orchestra file', (t) => {
  const main = fixture(t, { useGit: true });
  gitOutput(main, 'init', '-b', 'fixture-base');
  commit(main, 'Initial commit', '--allow-empty');
  gitOutput(main, 'branch', '-m', 'main');
  gitOutput(main, 'config', 'user.name', 't');
  gitOutput(main, 'config', 'user.email', 't@t');
  mkdirSync(path.join(main.cwd, '.orchestra'));
  writeFileSync(path.join(main.cwd, '.orchestra', 'log.txt'), 'base\n');
  gitOutput(main, 'add', '-f', '.orchestra/log.txt');
  commit(main, 'Track .orchestra log');
  const base = gitOutput(main, 'rev-parse', 'HEAD');
  succeed(run([cli, 'spawn', 'opencode', 'w1', '--worktree', '--hidden', 'task'], main));
  const worktree = { ...main, cwd: path.join(main.root, 'repo-wt-w1') };
  writeFileSync(path.join(worktree.cwd, '.orchestra', 'log.txt'), 'worker\n');
  gitOutput(worktree, 'add', '-f', '.orchestra/log.txt');
  commit(worktree, 'Change log');
  writeFileSync(path.join(main.cwd, '.orchestra', 'log.txt'), 'local\n');

  const result = run([cli, 'merge', 'w1'], main);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /the main checkout has uncommitted changes/);
  assert.equal(gitOutput(main, 'rev-parse', 'HEAD'), base);
});

test('merge refuses a staged .orchestra change', (t) => {
  const { main, worktree } = workerFixture(t);
  const orch = path.join(main.cwd, '.orchestra', 'log.txt');
  mkdirSync(path.dirname(orch), { recursive: true });
  writeFileSync(orch, 'original\n');
  gitOutput(main, 'add', '-f', '.orchestra/log.txt');
  commit(main, 'Track .orchestra log');
  writeFileSync(orch, 'staged log\n');
  gitOutput(main, 'add', '-f', '.orchestra/log.txt');
  const head = gitOutput(main, 'rev-parse', 'HEAD');
  writeFileSync(path.join(worktree.cwd, 'worker.txt'), 'worker output\n');
  gitOutput(worktree, 'add', 'worker.txt');
  commit(worktree, 'Add worker output');

  const result = run([cli, 'merge', 'w1'], main);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /the main checkout has uncommitted changes/);
  assert.equal(gitOutput(main, 'rev-parse', 'HEAD'), head);
});

test('merge refuses when the branch renames away a dirty .orchestra file', (t) => {
  const main = fixture(t, { useGit: true });
  gitOutput(main, 'init', '-b', 'fixture-base');
  commit(main, 'Initial commit', '--allow-empty');
  gitOutput(main, 'branch', '-m', 'main');
  gitOutput(main, 'config', 'user.name', 't');
  gitOutput(main, 'config', 'user.email', 't@t');
  mkdirSync(path.join(main.cwd, '.orchestra'));
  writeFileSync(path.join(main.cwd, '.orchestra', 'a.txt'), 'base\n');
  gitOutput(main, 'add', '-f', '.orchestra/a.txt');
  commit(main, 'Track .orchestra a.txt');
  const base = gitOutput(main, 'rev-parse', 'HEAD');
  succeed(run([cli, 'spawn', 'opencode', 'w1', '--worktree', '--hidden', 'task'], main));
  const worktree = { ...main, cwd: path.join(main.root, 'repo-wt-w1') };
  gitOutput(worktree, 'mv', '.orchestra/a.txt', 'moved.txt');
  commit(worktree, 'Rename .orchestra a.txt');
  writeFileSync(path.join(main.cwd, '.orchestra', 'a.txt'), 'local\n');

  const result = run([cli, 'merge', 'w1'], main);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /the main checkout has uncommitted changes/);
  assert.equal(gitOutput(main, 'rev-parse', 'HEAD'), base);
});

test('merge does not treat a root backslash filename as being under .orchestra', { skip: windows }, (t) => {
  const { main, worktree } = workerFixture(t);
  commit(worktree, 'Worker change', '--allow-empty');
  writeFileSync(path.join(main.cwd, '.orchestra\\notes'), 'dirty\n');
  gitOutput(main, 'add', '-f', '.orchestra\\notes');
  commit(main, 'Track backslash file');
  const head = gitOutput(main, 'rev-parse', 'HEAD');
  writeFileSync(path.join(main.cwd, '.orchestra\\notes'), 'changed\n');

  const result = run([cli, 'merge', 'w1'], main);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /the main checkout has uncommitted changes/);
  assert.equal(gitOutput(main, 'rev-parse', 'HEAD'), head);
});

test('merge refuses when the main checkout status cannot be read', (t) => {
  const { main, worktree } = workerFixture(t);
  commit(worktree, 'Worker change', '--allow-empty');
  writeFileSync(path.join(main.cwd, '.git', 'index'), 'not an index');
  const result = run([cli, 'merge', 'w1'], main);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /cannot read the main checkout status/);
});

test('cleanup removes the worktree and deletes a zero-commit branch so the name can be reused', (t) => {
  const { main, worktree } = workerFixture(t);
  succeed(run([cli, 'cleanup', 'w1'], main));
  assert.equal(existsSync(worktree.cwd), false);
  assert.doesNotMatch(gitOutput(main, 'worktree', 'list', '--porcelain'), /^branch refs\/heads\/orch\/w1$/m);
  assert.equal(gitOutput(main, 'branch', '--list', 'orch/w1'), '');
  const respawn = JSON.parse(succeed(run([cli, 'spawn', 'opencode', 'w1', '--worktree', '--hidden', 'task'], main)));
  assert.equal(respawn.worktree.branch, 'orch/w1');
});

test('cleanup keeps the branch when the worker committed', (t) => {
  const { main, worktree } = workerFixture(t);
  commit(worktree, 'Worker change', '--allow-empty');
  const head = gitOutput(worktree, 'rev-parse', 'HEAD');
  succeed(run([cli, 'cleanup', 'w1'], main));
  assert.equal(existsSync(worktree.cwd), false);
  assert.equal(gitOutput(main, 'rev-parse', 'refs/heads/orch/w1'), head);
});

function orchestratorFixture(t) {
  const main = fixture(t, { useGit: true });
  gitOutput(main, 'init', '-b', 'main');
  gitOutput(main, 'config', 'user.name', 't');
  gitOutput(main, 'config', 'user.email', 't@t');
  commit(main, 'Initial commit', '--allow-empty');
  const spawned = JSON.parse(succeed(run([cli, 'spawn', 'claude', 'lead', '--orchestrator', '--hidden', 'stream task'], main)));
  const args = JSON.parse(readFileSync(main.hcLog, 'utf8'));
  const sub = { ...main, cwd: path.join(main.root, 'repo-wt-lead') };
  return { main, sub, spawned, args };
}

test('--orchestrator spawns a sub-orchestrator in its own worktree with orchestration tools', (t) => {
  const { main, sub, spawned, args } = orchestratorFixture(t);
  assert.equal(spawned.role, 'orchestrator');
  assert.equal(spawned.owner, 't-test');
  assert.equal(spawned.worktree.branch, 'orch/lead');
  assert.equal(gitOutput(sub, 'branch', '--show-current'), 'orch/lead');
  const parent = JSON.parse(readFileSync(path.join(sub.cwd, '.orchestra', 'parent.json'), 'utf8'));
  assert.equal(parent.name, 'lead');
  assert.equal(parent.parentTerminal, 't-test');
  const tools = args[args.indexOf('--allowedTools') + 1].split(',');
  for (const tool of ['Bash', 'PowerShell', 'Edit', 'Skill']) assert.ok(tools.includes(tool), `missing ${tool}`);
  const task = args.at(-1);
  assert.match(task, /You are sub-orchestrator lead/);
  assert.ok(task.includes(`Orchestrator checkout: "${main.cwd}"`));
  assert.match(task, /one level only/);
  assert.ok(task.includes(`node "${cli}" report lead DONE "<one-line summary>" --to t-test`));
  assert.ok(task.includes(`node "${cli}" report lead QUESTION "<question>" --to t-test`));
  assert.ok(task.includes(path.join(sub.root, 'repo', '.orchestra', 'reports', 'lead-')));
});

test('brief diff counts committed paths and filters full patches after --', t => {
  const { main, sub } = orchestratorFixture(t);
  const diff = (...args) => succeed(run([cli, 'diff', 'lead', ...args], main));
  assert.match(diff('--brief'), /^total 0 files  \+0\/-0  HEAD [a-f0-9]+$/);
  writeFileSync(path.join(sub.cwd, '--brief'), 'one\ntwo\n');
  writeFileSync(path.join(sub.cwd, 'other file'), Buffer.from([0, 1]));
  gitOutput(sub, 'add', '--', '--brief', 'other file');
  commit(sub, 'files');
  const head = gitOutput(sub, 'rev-parse', 'HEAD');
  writeFileSync(path.join(sub.cwd, 'untracked'), 'pending');
  assert.deepEqual(diff('--brief').split(/\r?\n/), [
    'A  --brief  +2/-0', 'A  other file  binary', 'total 2 files  +2/-0  HEAD ' + head,
  ]);
  assert.deepEqual(JSON.parse(diff('--brief', '--json', '--', '--brief')), {
    head, files: [{ status: 'A', path: '--brief', added: 2, removed: 0 }],
    total: { files: 1, added: 2, removed: 0 },
  });
  assert.equal(JSON.parse(diff('--json')).files[1].added, null);
  const summary = diff();
  assert.match(summary, /untracked[\s\S]*--brief\s+\|\s+2/);
  assert.doesNotMatch(summary, /diff --git/);
  assert.equal(diff('--'), summary);
  assert.match(diff('--full'), /untracked[\s\S]*diff --git[\s\S]*\+two/);
  assert.notEqual(run([cli, 'diff', 'lead', 'other file'], main).status, 0);
  const patch = diff('--', '--brief');
  assert.equal(patch, diff('--full', '--', '--brief'));
  assert.match(patch, /\+two/);
  assert.doesNotMatch(patch, /other file|untracked/);
  assert.notEqual(run([cli, 'diff', 'lead', '--brief', '--full'], main).status, 0);
});

test('brief diff keeps rename pairs and counts subsequent edits and deletions', t => {
  const { main, sub } = orchestratorFixture(t);
  for (const name of ['before', 'edit', 'gone']) writeFileSync(path.join(main.cwd, name), name + '\n');
  gitOutput(main, 'add', 'before', 'edit', 'gone');
  commit(main, 'base');
  gitOutput(sub, 'merge', '--ff-only', 'main');
  gitOutput(sub, 'mv', 'before', 'after name');
  gitOutput(sub, 'rm', 'gone');
  writeFileSync(path.join(sub.cwd, 'edit'), 'updated\nextra\n');
  commit(sub, 'updates', '-a');
  const result = JSON.parse(succeed(run([cli, 'diff', 'lead', '--brief', '--json'], main)));
  assert.deepEqual(result.files, [
    { status: 'R100', oldPath: 'before', path: 'after name', added: 0, removed: 0 },
    { status: 'M', path: 'edit', added: 2, removed: 1 },
    { status: 'D', path: 'gone', added: 0, removed: 1 },
  ]);
  assert.deepEqual(result.total, { files: 3, added: 2, removed: 2 });
});

test('brief status shows the current branch tip and a bounded latest summary', t => {
  const { main, sub } = orchestratorFixture(t);
  const worker = { ...sub, env: { ...sub.env, HC_TERMINAL_ID: 't-worker' } };
  succeed(run([cli, 'report', 'lead', 'QUESTION', 'old'], worker));
  succeed(run([cli, 'report', 'lead', 'DONE', 'ok\n  ' + '가'.repeat(110)], worker));
  commit(sub, 'new head', '--allow-empty');
  const head = gitOutput(sub, 'rev-parse', '--short', 'HEAD');
  const summary = 'ok ' + '가'.repeat(96) + '…';
  assert.equal(succeed(run([cli, 'status', '--brief'], main)), `lead  claude (orch)  gone  DONE  ${summary}  ${head}`);
  assert.deepEqual(JSON.parse(succeed(run([cli, 'status', '--brief', '--json'], main))), [
    { name: 'lead', agent: 'claude (orch)', status: 'gone', outcome: 'DONE', summary, head },
  ]);
});

test('brief status preserves scope and handles missing reports and worktrees', t => {
  const fx = waitFixture(t, { state: 'idle' });
  const status = (...args) => succeed(run([cli, 'status', '--brief', ...args], fx));
  assert.equal(status(), 'a  codex  idle  -  -  -\nb  claude  working  -  -  -');
  assert.match(status('--any'), /other  opencode  blocked  -  -  -$/);
});

test('report shares attempts across worktrees, defaults to parent and exposes latest outcome in status', (t) => {
  const { main, sub } = orchestratorFixture(t);
  const dir = path.join(main.cwd, '.orchestra', 'reports');
  const nested = path.join(sub.cwd, 'nested');
  mkdirSync(nested);
  const worker = { cwd: nested, env: { ...sub.env, HC_TERMINAL_ID: 't-worker' } };
  const status = () => JSON.parse(succeed(run([cli, 'status', '--json'], main)))[0].report;
  assert.equal(status(), null);
  assert.match(succeed(run([cli, 'status'], main)), /REPORT\s+lead.*-$/);
  const first = succeed(run([cli, 'report', 'lead', 'QUESTION', 'Which', 'branch?'], worker));
  assert.equal(first, path.join(dir, 'lead-1.md'));
  assert.deepEqual(JSON.parse(readFileSync(main.hcLog)), ['send', 't-test', `[lead] QUESTION: Which branch? (report: ${first})`]);
  assert.equal(status().outcome, 'QUESTION');
  const body = path.join(dir, 'lead-body.md');
  writeFileSync(body, 'Checks passed.\nMore details.\n');
  const second = succeed(run([cli, 'report', 'lead', 'DONE', 'All merged', '--to', 't-new', '--body-file', body], worker));
  assert.equal(second, path.join(dir, 'lead-2.md'));
  assert.deepEqual(JSON.parse(readFileSync(main.hcLog)), ['send', 't-new', `[lead] DONE: All merged (report: ${second})`]);
  const text = readFileSync(second, 'utf8');
  for (const field of ['name: lead', 'outcome: DONE', 'terminal: t-worker', `cwd: ${nested}`,
    `head: ${gitOutput(sub, 'rev-parse', 'HEAD')}`, 'summary: All merged']) assert.ok(text.includes(field), field);
  assert.match(text, /time: \d{4}-\d\d-\d\dT/);
  assert.ok(text.endsWith(readFileSync(body, 'utf8')));
  assert.ok(existsSync(first));
  assert.equal(existsSync(path.join(sub.cwd, '.orchestra', 'state.json')), false);
  assert.deepEqual(status(), { path: second, outcome: 'DONE', attempt: 2 });
  assert.match(succeed(run([cli, 'status'], main)), /REPORT\s+lead.*DONE#2/);
  succeed(run([cli, 'cleanup', 'lead'], main));
  assert.equal(existsSync(sub.cwd), false);
  assert.equal(readFileSync(second, 'utf8'), text);
});

test('concurrent reports for the same name get separate, numerically ordered attempts', async (t) => {
  const fx = scriptedFixture(t, { job: { terminal: 't-worker', agent: 'claude' } }, {});
  const dir = path.join(fx.cwd, '.orchestra', 'reports');
  mkdirSync(dir);
  writeFileSync(path.join(dir, 'job-9.md'), 'name: job\noutcome: DONE\n');
  writeFileSync(path.join(dir, 'job-other-40.md'), 'unrelated');
  const files = await Promise.all(['first', 'second'].map(async (summary, i) => {
    const env = { ...fx.env, HC_TERMINAL_ID: 't-worker', ORCH_TEST_LOG_DIR: i ? fx.home : fx.root };
    const { stdout } = await promisify(execFile)(process.execPath,
      [cli, 'report', 'job', 'DONE', summary, '--to', 't1'], { cwd: fx.cwd, env, windowsHide: true });
    const file = stdout.trim();
    assert.ok(readFileSync(file, 'utf8').includes(`summary: ${summary}\n`));
    return path.basename(file);
  }));
  assert.deepEqual(files.sort(), ['job-10.md', 'job-11.md']);
  assert.match(succeed(run([cli, 'status'], fx)), /DONE#11/);
});

test('status ignores a report from another terminal or from before the worker started', (t) => {
  const started = '2026-12-17T08:00:00.000Z';
  const fx = scriptedFixture(t, { job: { terminal: 't-worker', agent: 'claude', started } }, {});
  const dir = path.join(fx.cwd, '.orchestra', 'reports');
  mkdirSync(dir, { recursive: true });
  const write = (terminal, time) => writeFileSync(path.join(dir, 'job-1.md'),
    `name: job\noutcome: DONE\nterminal: ${terminal}\ncwd: x\nhead: -\ntime: ${time}\nsummary: s\n`);
  const report = () => JSON.parse(succeed(run([cli, 'status', '--json'], fx)))[0].report;
  write('t-old', '2026-12-17T09:00:00.000Z');
  assert.equal(report(), null);
  write('t-worker', '2026-12-17T07:00:00.000Z');
  assert.equal(report(), null);
  write('t-worker', '2026-12-17T09:00:00.000Z');
  assert.equal(report().outcome, 'DONE');
  // a newer attempt from another worker with this name does not hide ours
  writeFileSync(path.join(dir, 'job-2.md'),
    'name: job\noutcome: STUCK\nterminal: t-other\ncwd: x\nhead: -\ntime: 2026-12-17T10:00:00.000Z\nsummary: s\n');
  assert.deepEqual([report().outcome, report().attempt], ['DONE', 1]);
});

test('report validates input before writing and preserves results if sending fails without git', (t) => {
  const fx = fixture(t);
  const dir = path.join(fx.cwd, '.orchestra', 'reports');
  for (const args of [['job', 'DONE', 'ok'], ['../job', 'DONE', 'ok', '--to', 't1'],
    ['job', 'INVALID', 'ok', '--to', 't1'], ['job', 'DONE', '--to', 't1'],
    ['job', 'DONE', 'ok', '--to', 't1', '--body-file', 'missing']]) {
    assert.equal(run([cli, 'report', ...args], fx).status, 1);
  }
  assert.equal(existsSync(dir), false);
  assert.equal(existsSync(fx.hcLog), false);
  fx.env.ORCH_TEST_FAIL_SEND = '1';
  const failed = run([cli, 'report', 'job', 'STUCK', 'need input', '--to', 't1'], fx);
  assert.equal(failed.status, 1);
  assert.equal(failed.stdout.trim(), path.join(dir, 'job-1.md'));
  assert.match(readFileSync(failed.stdout.trim(), 'utf8'), /outcome: STUCK[\s\S]*head: -[\s\S]*summary: need input/);
});

test('nested workers read stream state from the spawning checkout and report to the main checkout', t => {
  const { main, sub } = orchestratorFixture(t);
  const nested = path.join(sub.cwd, 'nested');
  mkdirSync(nested);
  for (const [name, options] of [['w2', []], ['w3', ['--cwd', main.cwd]]]) {
    const args = [cli, 'spawn', 'opencode', name, '--worktree', '--hidden', ...options, 'task'];
    succeed(run(args, { ...sub, cwd: nested }));
    const task = JSON.parse(readFileSync(main.hcLog)).at(-1);
    assert.ok(task.includes(`Orchestrator checkout: "${sub.cwd}". Read .orchestra/ files referenced by the task there.`));
    assert.ok(task.includes(path.join(main.cwd, '.orchestra', 'reports', name + '-')));
    assert.ok(JSON.parse(readFileSync(path.join(sub.cwd, '.orchestra', 'state.json'))).workers[name]);
  }
});

test('cleanup saves legacy reports from nested workers in the main checkout', (t) => {
  const { main, sub } = orchestratorFixture(t);
  const w = JSON.parse(succeed(run([cli, 'spawn', 'opencode', 'w2', '--worktree', '--hidden', 'task'], sub)));
  const dir = path.join(w.cwd, '.orchestra');
  mkdirSync(dir, { recursive: true });
  writeFileSync(path.join(dir, 'w2.md'), 'legacy result');
  succeed(run([cli, 'cleanup', 'lead'], main));
  assert.equal(existsSync(w.cwd), false);
  assert.equal(readFileSync(path.join(main.cwd, '.orchestra', 'reports', 'w2-legacy.md'), 'utf8'), 'legacy result');
});

test('recursive cleanup failure keeps the stream record and worktree for retry', (t) => {
  const { main, sub } = orchestratorFixture(t);
  succeed(run([cli, 'spawn', 'opencode', 'w2', '--hidden', 'task'], sub));
  main.env.ORCH_TEST_FAIL_LS_IN = sub.cwd;
  const failed = run([cli, 'cleanup', 'lead', '--force'], main);
  assert.equal(failed.status, 1);
  assert.match(failed.stderr, /lead: recursive cleanup failed.*record and worktree kept/);
  assert.ok(existsSync(path.join(sub.cwd, '.orchestra', 'state.json')));
  assert.equal(JSON.parse(succeed(run([cli, 'status', '--json'], main)))[0].name, 'lead');
  delete main.env.ORCH_TEST_FAIL_LS_IN;
  succeed(run([cli, 'cleanup', 'lead'], main));
  assert.equal(existsSync(sub.cwd), false);
});

test('a sub-orchestrator cannot start another sub-orchestrator, and its workers branch from its stream', (t) => {
  const { sub } = orchestratorFixture(t);
  const nested = run([cli, 'spawn', 'claude', 'deep', '--orchestrator', '--hidden', 'x'], sub);
  assert.equal(nested.status, 1);
  assert.match(nested.stderr, /one level only/);
  const w = JSON.parse(succeed(run([cli, 'spawn', 'opencode', 'w2', '--worktree', '--hidden', 'task'], sub)));
  assert.equal(w.role, 'worker');
  assert.equal(w.worktree.base, 'orch/lead');
  assert.equal(w.worktree.path, path.join(sub.root, 'repo-wt-lead-wt-w2'));
});

test('status marks sub-orchestrators and cleanup removes their workers first', (t) => {
  const { main, sub } = orchestratorFixture(t);
  sub.env = { ...main.env, HC_TERMINAL_ID: 't-worker' };
  succeed(run([cli, 'spawn', 'opencode', 'w2', '--worktree', '--hidden', 'task'], sub));
  assert.match(succeed(run([cli, 'status'], main)), /claude \(orch\)/);
  const out = succeed(run([cli, 'cleanup', 'lead'], main));
  assert.match(out, /lead\/w2: .*worktree removed/);
  assert.match(out, /its workers cleaned up/);
  assert.equal(existsSync(path.join(sub.root, 'repo-wt-lead-wt-w2')), false);
  assert.equal(existsSync(sub.cwd), false);
});

function scriptedFixture(t, workers, replies) {
  const fx = fixture(t);
  const dir = path.join(fx.cwd, '.orchestra');
  mkdirSync(dir);
  writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ workers }));
  fx.env.ORCH_TEST_REPLIES = JSON.stringify(replies);
  fx.calls = () => readFileSync(path.join(fx.root, 'calls'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  return fx;
}

function waitFixture(t, status = 'working') {
  const fx = scriptedFixture(t, {
    a: { owner: 't-test', terminal: 't1', agent: 'codex', started: '2026-01-01' },
    b: { owner: 'missing', terminal: 't2', agent: 'claude' },
    other: { owner: 't-owner', terminal: 't3', agent: 'opencode' },
  }, { ls: { terminals: [
    { address: 't1', state: 'live', status, turn: 1 },
    { address: 't2', state: 'live', status: 'working' },
    { address: 't3', state: 'live', status: 'blocked' },
    { address: 't-owner', state: 'live' },
  ] } });
  fx.dir = path.join(fx.cwd, '.orchestra', 'reports');
  mkdirSync(fx.dir);
  fx.env.ORCH_TEST_POLL_MS = '10';
  fx.wait = (...args) => run([cli, 'wait', 'done', '--timeout', '8', ...args], fx);
  return fx;
}

const waitReport = 'name: a\noutcome: DONE\nterminal: t1\ntime: 2026-02-01\nsummary: ok\n';

test('wait done walks back to the new matching report without consuming messages', t => {
  const fx = waitFixture(t);
  writeFileSync(path.join(fx.dir, 'a-1.md'), waitReport);
  fx.env.ORCH_TEST_REPORTS = JSON.stringify({
    'a-2.md': waitReport, 'a-3.md': waitReport.replace('t1', 't9'),
  });
  assert.deepEqual(JSON.parse(succeed(fx.wait('a', '--json'))), [
    { name: 'a', outcome: 'DONE', detail: path.join(fx.dir, 'a-2.md') },
  ]);
  assert.deepEqual(fx.calls().filter(c => c[0] === 'ls'), Array(2).fill(['ls', '--json', '--all']));
});

test('wait done ignores existing, foreign and pre-start reports and lists pending on timeout', t => {
  const fx = waitFixture(t);
  writeFileSync(path.join(fx.dir, 'a-1.md'), waitReport);
  fx.env.ORCH_TEST_REPORTS = JSON.stringify({
    'a-2.md': waitReport.replace('t1', 't9'), 'a-3.md': waitReport.replace('2026', '2025'),
  });
  const r = fx.wait('a', 'b', '--timeout', '1');
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stdout, /pending: a, b/);
  assert.ok(fx.calls().length >= 2);
});

test('wait done defaults to outstanding workers including orphans and stops on blocked', t => {
  const fx = waitFixture(t, 'blocked');
  const r = fx.wait();
  assert.equal(r.status, 3);
  assert.match(r.stdout.trim(), /^a  blocked  t1\r?\nb  pending  t2\r?\npending: b$/);
  writeFileSync(path.join(fx.dir, 'a-1.md'), waitReport);
  assert.equal(fx.wait('--timeout', '0.1').stdout.trim(), 'b  pending  t2\npending: b');
});

for (const outcome of ['STUCK', 'QUESTION']) {
  test('wait done returns early for ' + outcome, t => {
    const fx = waitFixture(t);
    fx.env.ORCH_TEST_REPORTS = JSON.stringify({ 'a-1.md': waitReport.replace('DONE', outcome) });
    const r = fx.wait('--json');
    assert.equal(r.status, 3);
    assert.deepEqual(JSON.parse(r.stdout).map(row => row.outcome), [outcome, 'pending']);
  });
}

test('wait done defaults include finished and gone workers without reports', t => {
  const fx = waitFixture(t);
  fx.env.ORCH_TEST_REPLIES = JSON.stringify({ ls: { terminals: [
    { address: 't1', state: 'finished' }, { address: 't-owner', state: 'live' },
  ] } });
  assert.deepEqual(JSON.parse(succeed(fx.wait('--json'))).map(r => r.outcome), ['finished', 'gone']);
});

test('wait done sees STUCK during the first ls even when the terminal disappears', t => {
  const fx = waitFixture(t);
  fx.env.ORCH_TEST_REPLIES = JSON.stringify({ ls: { terminals: [] } });
  fx.env.ORCH_TEST_REPORT_POLL = '1';
  fx.env.ORCH_TEST_REPORTS = JSON.stringify({ 'a-1.md': waitReport.replace('DONE', 'STUCK') });
  const r = fx.wait('--json');
  assert.equal(r.status, 3, r.stderr);
  assert.equal(JSON.parse(r.stdout)[0].outcome, 'STUCK');
});

test('wait done keeps live workers pending across a transient ls failure', t => {
  const fx = waitFixture(t);
  fx.env.ORCH_TEST_FAIL_POLL = '2';
  fx.env.ORCH_TEST_REPORT_POLL = '3';
  fx.env.ORCH_TEST_REPORTS = JSON.stringify({ 'a-1.md': waitReport });
  assert.match(succeed(fx.wait('a')), /a  DONE/);
  assert.equal(fx.calls().filter(c => c[0] === 'ls').length, 3);
});

test('wait done skips sparse attempt gaps and selects the newest matching report', t => {
  const fx = waitFixture(t);
  writeFileSync(path.join(fx.dir, 'a-1000000000.md'), waitReport.replace('t1', 't9'));
  fx.env.ORCH_TEST_REPORTS = JSON.stringify({ 'a-9.md': waitReport, 'a-10.md': waitReport });
  assert.match(succeed(fx.wait('a')), /a-10\.md/);
});

test('wait done follows reservations through launch, removal and timeout', t => {
  const fx = waitFixture(t);
  const reserved = { reserved: true, agent: 'codex' };
  writeFileSync(path.join(fx.cwd, '.orchestra', 'state.json'),
    JSON.stringify({ workers: { a: reserved, b: reserved, c: reserved } }));
  fx.env.ORCH_TEST_NEXT_STATE = JSON.stringify({ workers: { a: { terminal: 't1' }, c: reserved } });
  fx.env.ORCH_TEST_REPORTS = JSON.stringify({ 'a-1.md': waitReport });
  const r = fx.wait('a', 'b', 'c', '--timeout', '1', '--json');
  assert.equal(r.status, 2, r.stderr);
  assert.deepEqual(JSON.parse(r.stdout).map(row => row.outcome), ['DONE', 'gone', 'pending']);
});

test('wait done settles named finished and gone terminals', t => {
  const fx = waitFixture(t);
  fx.env.ORCH_TEST_REPLIES = JSON.stringify({ ls: { terminals: [
    { address: 't1', state: 'finished', exit_code: 0 },
  ] } });
  assert.deepEqual(JSON.parse(succeed(fx.wait('a', 'b', '--json'))).map(r => r.outcome), ['finished', 'gone']);
});

for (const status of ['idle', 'done']) {
  test('wait done gives ' + status + ' workers time to report', t => {
    const fx = waitFixture(t, status);
    fx.env.ORCH_TEST_IDLE_GRACE_MS = '100';
    assert.match(succeed(fx.wait('a')), /a  idle-no-report/);
    assert.ok(fx.calls().length > 1);
  });
}

test('status and cleanup respect ownership, legacy records and --any', (t) => {
  const fx = scriptedFixture(t, {
    mine: { owner: 't-test', terminal: 't1', agent: 'claude' },
    other: { owner: 't-other', terminal: 't2', agent: 'codex' },
    legacy: { terminal: 't3', agent: 'opencode' },
  }, { ls: { terminals: ['t-other', 't1', 't2', 't3'].map(address => ({ address, state: 'live' })) } });
  const status = (...flags) => JSON.parse(succeed(run([cli, 'status', '--json', ...flags], fx)))
    .map(({ name, owner }) => [name, owner]);
  assert.deepEqual(status(), [['mine', 't-test'], ['legacy', null]]);
  assert.deepEqual(status('--any'), [['mine', 't-test'], ['other', 't-other'], ['legacy', null]]);
  const refused = run([cli, 'cleanup', 'mine', 'other'], fx);
  assert.equal(refused.status, 1);
  assert.match(refused.stderr, /other.*t-other.*--any/);
  assert.ok(fx.calls().every(([cmd]) => cmd === 'ls'));
  succeed(run([cli, 'cleanup', '--all'], fx));
  assert.deepEqual(status('--any'), [['other', 't-other']]);
  assert.ok(!fx.calls().some(args => args.includes('t2')));
  succeed(run([cli, 'cleanup', '--all', '--any'], fx));
  assert.deepEqual(status('--any'), []);
  assert.deepEqual(fx.calls().filter(([cmd]) => cmd === 'kill').map(args => args[1]), ['t1', 't3', 't2']);
});

const DRAFT = 'Please review the latest commit';
const PENDING = `old output\n› ${DRAFT}\n\n? for shortcuts`;
const CLEARED = `› ${DRAFT}\n• Working (0s)\n›\n? for shortcuts`;

function codexSendFixture(t, replies, env = {}) {
  const fx = scriptedFixture(t, { w: { agent: 'codex', terminal: 't2' } }, { send: { started: false }, ...replies });
  Object.assign(fx.env, { ORCH_TEST_SEND_TIMEOUT_MS: '2000', ORCH_TEST_SEND_POLL_MS: '1', ORCH_TEST_SEND_SETTLE_MS: '0' }, env);
  return fx;
}

for (const [scenario, status, screen, delivery] of [
  ['blocked', { state: 'blocked' }, 'Please review the latest commit', 'queued'],
  ['visible', 'idle', ['> Please review\nthe latest commi', CLEARED], 'delivered'],
  ['absent', 'idle', 'Please review the latest', 'failed'],
]) {
  test(`Codex send with started:false and message ${scenario}`, (t) => {
    const fx = codexSendFixture(t, { 'get t2 --json': { status }, read: screen });
    const message = 'Please   review the latest commit and run tests';
    const result = JSON.parse(succeed(run([cli, 'send', 'w', message], fx)));
    const expected = [['send', '--json', 't2', message], ['get', 't2', '--json']];
    if (scenario !== 'blocked') expected.push(['read', 't2', '--lines', '12']);
    if (delivery === 'delivered') expected.push(['keys', 't2', 'enter'], ['get', 't2', '--json'], ['read', 't2', '--lines', '12']);
    assert.deepEqual(fx.calls(), expected);
    assert.equal(result.enter_sent, delivery === 'delivered');
    assert.equal(result.delivered, delivery);
    assert.ok(result.reason);
    if (delivery !== 'delivered') {
      assert.equal(result.hint, `node "${cli}" read w`);
      if (scenario === 'blocked') assert.equal(result.reason, 'worker is blocked');
    }
  });
}

test('Codex send waits for a busy worker and submits after it settles', (t) => {
  const fx = codexSendFixture(t, {
    'get t2 --json': [{ status: 'working' }, { status: { state: 'working' } }, { status: 'idle' }],
    read: [PENDING, CLEARED],
  });
  const result = JSON.parse(succeed(run([cli, 'send', 'w', DRAFT], fx)));
  assert.equal(result.delivered, 'delivered');
  assert.equal(result.enter_sent, true);
  assert.equal(result.enter_count, 1);
  assert.match(result.reason, /left the input box/);
  assert.deepEqual(fx.calls(), [
    ['send', '--json', 't2', DRAFT],
    ['get', 't2', '--json'], ['get', 't2', '--json'], ['get', 't2', '--json'],
    ['read', 't2', '--lines', '12'], ['keys', 't2', 'enter'],
    ['get', 't2', '--json'], ['read', 't2', '--lines', '12'],
  ]);
});

test('Codex send returns queued after a bounded wait for a busy worker', (t) => {
  const fx = codexSendFixture(t, { 'get t2 --json': { status: 'working' } }, { ORCH_TEST_SEND_TIMEOUT_MS: '600' });
  const result = JSON.parse(succeed(run([cli, 'send', 'w', DRAFT], fx)));
  assert.equal(result.delivered, 'queued');
  assert.equal(result.enter_sent, false);
  assert.match(result.reason, /still working/);
  assert.equal(result.hint, `node "${cli}" read w`);
  assert.ok(fx.calls().length >= 2);
  assert.ok(fx.calls().every(([cmd]) => cmd === 'send' || cmd === 'get'));
});

test('Codex send waits the settle delay before the first status check by default', (t) => {
  const fx = codexSendFixture(t, { 'get t2 --json': { status: 'idle' }, read: [PENDING, CLEARED] });
  delete fx.env.ORCH_TEST_SEND_SETTLE_MS;
  fx.env.ORCH_TEST_SEND_TIMEOUT_MS = '30000';
  const started = Date.now();
  const result = JSON.parse(succeed(run([cli, 'send', 'w', DRAFT], fx)));
  assert.ok(Date.now() - started >= 1500, 'idle path keeps the 1500 ms settle delay');
  assert.equal(result.delivered, 'delivered');
});

test('Codex send retries Enter while the draft stays in the input box', (t) => {
  const fx = codexSendFixture(t, { 'get t2 --json': { status: 'idle' }, read: [PENDING, PENDING, CLEARED] });
  const result = JSON.parse(succeed(run([cli, 'send', 'w', DRAFT], fx)));
  assert.equal(result.delivered, 'delivered');
  assert.equal(result.enter_count, 2);
  assert.equal(fx.calls().filter(([cmd]) => cmd === 'keys').length, 2);
});

test('Codex send reports queued when Enter never takes the draft', (t) => {
  const fx = codexSendFixture(t, { 'get t2 --json': { status: 'idle' }, read: PENDING });
  const result = JSON.parse(succeed(run([cli, 'send', 'w', DRAFT], fx)));
  assert.equal(result.delivered, 'queued');
  assert.equal(result.enter_sent, true);
  assert.equal(result.enter_count, 3);
  assert.match(result.reason, /still in the input box/);
  assert.equal(result.hint, `node "${cli}" read w`);
});

test('Codex send waits out a worker that turned busy again before pressing Enter again', (t) => {
  const fx = codexSendFixture(t, {
    'get t2 --json': [{ status: 'idle' }, { status: 'working' }, { status: 'idle' }],
    read: [PENDING, PENDING, PENDING, CLEARED],
  });
  const result = JSON.parse(succeed(run([cli, 'send', 'w', DRAFT], fx)));
  assert.equal(result.delivered, 'delivered');
  assert.equal(result.enter_count, 2);
  assert.deepEqual(fx.calls().map(([cmd]) => cmd),
    ['send', 'get', 'read', 'keys', 'get', 'read', 'get', 'read', 'keys', 'get', 'read']);
});

for (const [hang, expected] of [
  ['get t2 --json', /status not available/],
  ['read t2 --lines 12', /screen not readable/],
  ['keys t2 enter', /keys enter timed out/],
]) {
  test(`Codex send keeps its deadline when hc ${hang.split(' ')[0]} hangs`, (t) => {
    const fx = codexSendFixture(t, { 'get t2 --json': { status: 'idle' }, read: PENDING },
      { ORCH_TEST_HANG: hang, ORCH_TEST_SEND_TIMEOUT_MS: '1500' });
    const started = Date.now();
    const result = JSON.parse(succeed(run([cli, 'send', 'w', DRAFT], fx)));
    assert.ok(Date.now() - started < 20000, 'send returns near its deadline');
    assert.equal(result.delivered, 'queued');
    assert.match(result.reason, expected);
    assert.equal(fx.calls().filter(([cmd]) => cmd === 'keys').length, hang.startsWith('keys') ? 1 : 0);
  });
}

test('send fails with a clear error when hc send hangs', (t) => {
  const fx = codexSendFixture(t, {}, { ORCH_TEST_HANG: `send --json t2 ${DRAFT}`, ORCH_TEST_SEND_TIMEOUT_MS: '1000' });
  const started = Date.now();
  const r = run([cli, 'send', 'w', DRAFT], fx);
  assert.notEqual(r.status, 0);
  assert.match(r.stderr, /timed out/);
  assert.ok(Date.now() - started < 20000);
});

const FAIL = { __exit: 1, err: 'not ready' };
const REFUSE = { delivered: 'failed', enter_sent: false, reason: 'message not visible' };
function retryFixture(t, started, replies, env = {}) {
  const fx = scriptedFixture(t, { w: { agent: 'claude', terminal: 't2', started } }, replies);
  Object.assign(fx.env, { ORCH_TEST_SEND_RETRY_POLL_MS: '5', ORCH_TEST_SEND_RETRY_MS: '30000' }, env);
  return fx;
}
const nCalls = (fx, cmd) => fx.calls().filter(([c]) => c === cmd).length;
const secondsAgo = n => new Date(Date.now() - n * 1000).toISOString();

test('send retries a refused send while a just-spawned worker is starting', (t) => {
  const fx = retryFixture(t, secondsAgo(1), { send: [REFUSE, REFUSE, { started: true }], read: 'idle screen' });
  const r = run([cli, 'send', 'w', 'hi'], fx);
  assert.match(succeed(r), /delivered/);
  assert.match(r.stderr, /w is still starting; retrying/);
  assert.equal(nCalls(fx, 'send'), 3);
});

test('send fails at once for an old worker and keeps hc stderr', (t) => {
  const fx = retryFixture(t, secondsAgo(120), { send: [FAIL, { started: true }] });
  const r = run([cli, 'send', 'w', 'hi'], fx);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /hc send to t2 failed: not ready/);
  assert.equal(nCalls(fx, 'send'), 1);
});

test('send age limit: 59 s old retries, 61 s old does not', (t) => {
  const young = retryFixture(t, secondsAgo(59), { send: [REFUSE, { started: true }], read: 'x' });
  assert.match(succeed(run([cli, 'send', 'w', 'hi'], young)), /delivered/);
  const old = retryFixture(t, secondsAgo(61), { send: [FAIL, { started: true }], read: 'x' });
  assert.equal(run([cli, 'send', 'w', 'hi'], old).status, 1);
  assert.equal(nCalls(old, 'send'), 1);
});

test('send does not retry when hc exits 0 with unreadable output', (t) => {
  const fx = retryFixture(t, secondsAgo(1), { send: ['garbage', { started: true }], read: 'x' });
  const r = run([cli, 'send', 'w', 'hi'], fx);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /delivery unknown/);
  assert.equal(nCalls(fx, 'send'), 1);
});

test('send does not judge delivery by screen text, even for a short message', (t) => {
  const fx = retryFixture(t, secondsAgo(1), { send: [REFUSE, { started: true }], read: 'hi\n> hi\n' });
  succeed(run([cli, 'send', 'w', 'hi'], fx));
  assert.equal(nCalls(fx, 'send'), 2);
  assert.equal(nCalls(fx, 'read'), 0);
});

test('send retries hc JSON delivered failed with enter_sent false and not visible', (t) => {
  const refusal = { delivered: 'failed', enter_sent: false, reason: 'message not visible' };
  const fx = retryFixture(t, secondsAgo(1), { send: [refusal, { started: true }] });
  assert.match(succeed(run([cli, 'send', 'w', 'hi'], fx)), /delivered/);
  assert.equal(nCalls(fx, 'send'), 2);
});

test('send does not retry a non-zero exit with empty stdout', (t) => {
  const fx = retryFixture(t, secondsAgo(1), { send: [FAIL, { started: true }] });
  const r = run([cli, 'send', 'w', 'hi'], fx);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /delivery unknown/);
  assert.equal(nCalls(fx, 'send'), 1);
});

test('send does not retry other failed JSON or a non-zero exit with output', (t) => {
  const other = retryFixture(t, secondsAgo(1), { send: [{ delivered: 'failed', enter_sent: true, reason: 'message not visible' }, { started: true }] });
  const o = run([cli, 'send', 'w', 'hi'], other);
  assert.equal(nCalls(other, 'send'), 1);
  assert.match(o.stdout, /"failed"/);
  const noisy = retryFixture(t, secondsAgo(1), { send: [{ __exit: 1, out: 'half a reply', err: 'x' }, { started: true }] });
  const r = run([cli, 'send', 'w', 'hi'], noisy);
  assert.equal(r.status, 1);
  assert.equal(nCalls(noisy, 'send'), 1);
});

test('send retry stops at the retry limit', (t) => {
  const fx = retryFixture(t, secondsAgo(1), { send: [REFUSE], read: 'x' }, { ORCH_TEST_SEND_RETRY_MS: '1200' });
  const started = Date.now();
  const r = run([cli, 'send', 'w', 'hi'], fx);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /hc send to t2 (failed|timed out) after \d+s of retries/);
  assert.ok(Date.now() - started < 5000);
  assert.ok(nCalls(fx, 'send') > 2 && nCalls(fx, 'send') < 100);
});

for (const agent of ['claude', 'opencode']) {
  test(`${agent} send keeps direct delivery without Codex fallback`, (t) => {
    const fx = scriptedFixture(t, { w: { agent, terminal: 't2' } }, { send: { started: true } });
    const result = JSON.parse(succeed(run([cli, 'send', 'w', 'hello'], fx)));
    assert.equal(result.delivered, 'delivered');
    assert.deepEqual(fx.calls(), [['send', '--json', 't2', 'hello']]);
  });
}

// ---------- herchestra tier ----------

function tierEnv(fx, extra = {}) { return { ...fx.env, ...extra }; }
function tierRun(fx, ...args) { return run([cli, 'tier', ...args], { cwd: fx.cwd, env: fx.env }); }
function userConfig(fx) { return JSON.parse(readFileSync(path.join(fx.home, '.herchestra', 'config.json'), 'utf8')); }

test('tier reads legacy config until the first user edit and never writes to the legacy file', t => {
  const fx = fixture(t);
  const legacy = path.join(fx.home, '.herdr-orchestra', 'config.json');
  const current = path.join(fx.home, '.herchestra', 'config.json');
  const original = JSON.stringify({ other: 1, tiers: { claude: { small: 'legacy' } } });
  mkdirSync(path.dirname(legacy));
  writeFileSync(legacy, original);
  const table = succeed(tierRun(fx));
  assert.ok(table.includes(legacy));
  assert.match(table, /claude\s+small\s+legacy\s+\(user\)/);
  assert.match(modelRows(fx)[0], /small=legacy/);
  assert.equal(existsSync(current), false);

  assert.ok(succeed(tierRun(fx, 'set', 'claude', 'large', 'custom')).includes(current));
  assert.deepEqual(userConfig(fx), { other: 1, tiers: { claude: { small: 'legacy', large: 'custom' } } });
  succeed(tierRun(fx, 'unset', 'claude', 'small'));
  assert.match(succeed(tierRun(fx)), /claude\s+small\s+haiku\s+\(default\)/);
  assert.equal(readFileSync(legacy, 'utf8'), original);

  writeFileSync(current, '{ bad');
  assert.match(tierRun(fx).stderr, /cannot parse .*\.herchestra[/\\]config\.json/);
});

test('tier prints the table with sources and set/unset edit the user config', (t) => {
  const fx = fixture(t, { useGit: true });
  gitOutput(fx, 'init');
  const rows = () => succeed(tierRun(fx)).split(/\r?\n/).slice(1).map((r) => r.replace(/\s+/g, ' '));
  assert.equal(rows()[0], 'claude small haiku (default)');
  assert.equal(rows()[3], 'codex small default effort=low (default)');
  assert.match(succeed(tierRun(fx, 'set', 'claude', 'small', 'my-haiku')), /effective: my-haiku \(user\)/);
  assert.equal(rows()[0], 'claude small my-haiku (user)');
  assert.deepEqual(userConfig(fx), { tiers: { claude: { small: 'my-haiku' } } });
  succeed(tierRun(fx, 'set', 'codex', 'large', '-', '--effort', 'xhigh'));
  assert.deepEqual(userConfig(fx).tiers.codex, { large: { effort: 'xhigh' } });
  assert.equal(rows()[5], 'codex large default effort=xhigh (user)');
  succeed(tierRun(fx, 'set', 'claude', 'large', 'none'));
  assert.equal(rows()[2], 'claude large default (user)');
  succeed(tierRun(fx, 'unset', 'claude', 'large'));
  assert.equal(rows()[2], 'claude large opus (default)');
  succeed(tierRun(fx, 'unset', 'claude', 'small'));
  assert.equal(userConfig(fx).tiers.claude, undefined);
  assert.equal(tierRun(fx, 'set', 'claude', 'small', 'm', '--effort', 'high').status, 1);
  assert.equal(tierRun(fx, 'set', 'codex', 'small', 'm', '--effort', 'max').status, 1);
});

test('tier set --repo writes orch.config.json, keeps other content and wins over the user', (t) => {
  const fx = fixture(t, { useGit: true });
  gitOutput(fx, 'init');
  writeFileSync(path.join(fx.cwd, 'orch.config.json'), JSON.stringify({ other: 1, tiers: { codex: { small: 'keep' } } }));
  succeed(tierRun(fx, 'set', 'claude', 'medium', 'user-m'));
  succeed(tierRun(fx, 'set', 'claude', 'medium', 'repo-m', '--repo'));
  const repo = JSON.parse(readFileSync(path.join(fx.cwd, 'orch.config.json'), 'utf8'));
  assert.deepEqual(repo, { other: 1, tiers: { codex: { small: 'keep' }, claude: { medium: 'repo-m' } } });
  assert.match(succeed(tierRun(fx)), /claude\s+medium\s+repo-m\s+\(repo\)/);
  succeed(tierRun(fx, 'unset', 'claude', 'medium', '--repo'));
  assert.match(succeed(tierRun(fx)), /claude\s+medium\s+user-m\s+\(user\)/);
});

test('tier set validates OpenCode ids against opencode models', (t) => {
  const fx = fixture(t);
  const env = tierEnv(fx, { ORCH_TEST_OPENCODE_MODELS: 'opencode-go/kimi-k3.1-pro\nopencode/other\n' });
  const go = (...args) => run([cli, 'tier', ...args], { cwd: fx.cwd, env });
  succeed(go('set', 'opencode', 'large', 'opencode-go/kimi-k3.1-pro'));
  assert.equal(userConfig(fx).tiers.opencode.large, 'opencode-go/kimi-k3.1-pro');
  const bad = go('set', 'opencode', 'small', 'nope/model');
  assert.equal(bad.status, 1);
  assert.match(bad.stderr, /unknown OpenCode model nope\/model/);
  assert.equal(userConfig(fx).tiers.opencode.small, undefined);
  succeed(go('set', 'opencode', 'small', 'nope/model', '--no-check'));
  assert.equal(userConfig(fx).tiers.opencode.small, 'nope/model');
});

test('tier set only warns when opencode cannot run', (t) => {
  const fx = fixture(t);
  const r = tierRun(fx, 'set', 'opencode', 'large', 'a/b');
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stderr, /model id not checked/);
  assert.equal(userConfig(fx).tiers.opencode.large, 'a/b');
});

test('doctor hints when all OpenCode tiers are unset and stops when one is set', (t) => {
  const fx = fixture(t, { useGit: true });
  gitOutput(fx, 'init');
  const hint = /opencode tiers are unset: --tier uses OpenCode's default model; set them with node ".+herchestra\.mjs" tier set opencode <tier> <provider\/model>/;
  assert.match(run([cli, 'doctor'], fx).stdout, hint);
  succeed(tierRun(fx, 'set', 'opencode', 'medium', 'a/b', '--no-check'));
  assert.doesNotMatch(run([cli, 'doctor'], fx).stdout, hint);
});

for (const [option, cols, expected] of [
  ['auto', 159, 'fresh'], ['auto', 160, 'current'], ['auto', null, 'fresh'],
  ['here', 54, 'current'], ['pinned', 54, 'pinned'], ['new', 200, 'fresh'], ['new', 180, 'available'],
]) {
  test(`spawn --tab ${option} with ${cols} columns selects ${expected}`, (t) => {
    const fx = fixture(t);
    fx.env.ORCH_TEST_LAYOUT = JSON.stringify({ spaces: [{ id: 'space', active: true, tabs: [
      { id: 'current', active: true, terminals: [{ terminal: 't-test' }, { terminal: 'latest' }] },
      { id: 'busy', active: false, name: 'orch', terminals: [{ terminal: 'shell' }, { terminal: 'w1' }, { terminal: 'w2' }] },
      ...(expected === 'available' ? [{ id: 'available', name: 'orch', terminals: [{ terminal: 'idle' }] }] : []),
    ] }] });
    fx.env.ORCH_TEST_REPLIES = JSON.stringify({ get: { cols } });
    succeed(run([cli, 'spawn', 'opencode', 'demo', '--tab', option, 'task'], fx));
    const calls = readFileSync(path.join(fx.root, 'calls'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
    if (option === 'auto') assert.deepEqual(calls.at(-2), ['get', 'latest', '--json']);
    if (option === 'here' || option === 'pinned') assert.equal(calls.length, 1);
    assert.ok(calls.at(-1).includes('herdr.tab=' + expected));
    const state = JSON.parse(readFileSync(path.join(fx.cwd, '.orchestra', 'state.json')));
    assert.equal(state.workers.demo.tab, expected);
    if (expected === 'fresh') assert.equal(state.tabs.fresh.rootTerminal, 'root1');
  });
}

for (const [option, width, expected] of [
  ['auto', 320, ['current', 'current', 'fresh', 'fresh']],
  ['new', 320, ['fresh', 'fresh', 'fresh2', 'fresh2']],
  ['new', 640, ['fresh', 'fresh', 'fresh', 'fresh2']],
]) {
  test(`four --tab ${option} spawns fill each ${width}-column tab before creating another`, t => {
    const fx = scriptedFixture(t, {}, {});
    const current = { id: 'current', active: true, terminals: [{ terminal: 't-test', pane: 'p1' }] };
    const tabs = [current];
    const widths = new Map([['current', [width]]]);
    for (const [i, target] of expected.entries()) {
      fx.env.ORCH_TEST_LAYOUT = JSON.stringify({ spaces: [{ id: 'space', active: true, tabs }] });
      fx.env.ORCH_TEST_REPLIES = JSON.stringify({
        'get t-test --json': { cols: widths.get('current')[0], rows: 32 },
        get: { cols: 200, rows: 120 }, run: { address: 'w' + i },
      });
      const worker = JSON.parse(succeed(run([cli, 'spawn', 'opencode', 'w' + i, '--tab', option, 'task'], fx)));
      assert.equal(worker.tab, target);
      assert.ok(fx.calls().at(-1).includes('herdr.tab=' + target));
      let tab = tabs.find(t => t.id === target);
      if (!tab) {
        tab = { id: target, name: 'orch', active: false, terminals: [{ terminal: 'root' + tabs.length }] };
        tabs.push(tab);
        widths.set(target, [width]);
      }
      // Feed Herdr's next layout back into the next CLI invocation.
      tab.terminals.push({ terminal: worker.terminal, pane: 'adopt:p:' + worker.terminal });
      const panes = widths.get(target);
      const last = panes.pop();
      panes.push(Math.ceil(last / 2), Math.floor(last / 2));
      assert.ok(panes.every(cols => cols >= 80), `narrow pane in ${target}: ${panes}`);
    }
    const created = readFileSync(path.join(fx.root, 'tabs'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
    assert.equal(created.length, tabs.length - 1);
    for (const args of created) {
      assert.equal(args[args.indexOf('--name') + 1], 'orch');
      assert.equal(args[args.indexOf('--focus') + 1], 'false');
    }
    assert.ok(fx.calls().filter(([cmd]) => cmd === 'get').every(([, id]) => id === 't-test'));
  });
}

test('the headless size is ignored even if the latest worker lacks an adopted pane ID', t => {
  const fx = scriptedFixture(t, {}, { 'get t-test --json': { cols: 100, rows: 32 }, get: { cols: 200, rows: 120 } });
  fx.env.ORCH_TEST_LAYOUT = JSON.stringify({ spaces: [{ id: 'space', active: true, tabs: [
    { id: 'current', active: true, terminals: [{ terminal: 't-test' }, { terminal: 'worker' }] },
    { id: 'available', name: 'orch', terminals: [{ terminal: 'shell' }] },
  ] }] });
  const result = JSON.parse(succeed(run([cli, 'spawn', 'opencode', 'demo', 'task'], fx)));
  assert.equal(result.tab, 'available');
});

const singlePaneLayout = JSON.stringify({ spaces: [{ id: 'space', active: true, tabs: [
  { id: 'current', active: true, terminals: [{ terminal: 't-test' }] },
] }] });

for (const [cols, options] of [[44, []], [116, ['--tab', 'new']], [159, ['--tab', 'auto']]]) {
  test(`a ${cols}-column window starts one hidden worker and warns (${options.join(' ') || 'default'})`, t => {
    const fx = scriptedFixture(t, {}, { get: { cols, rows: 32 } });
    fx.env.ORCH_TEST_LAYOUT = singlePaneLayout;
    const result = JSON.parse(succeed(run([cli, 'spawn', 'opencode', 'demo', ...options, 'task'], fx)));
    assert.equal(result.warning, `window ${cols} cols is too narrow; started hidden, view it with node "${cli}" read demo`);
    assert.equal(result.tab, null);
    assert.equal(existsSync(path.join(fx.root, 'tabs')), false);
    const calls = fx.calls();
    assert.deepEqual(calls.map(args => args[0]), ['get', 'run']);
    assert.equal(calls[1][1], '--bg');
    assert.ok(!calls[1].includes('--label'));
    const state = JSON.parse(readFileSync(path.join(fx.cwd, '.orchestra', 'state.json')));
    assert.equal(state.workers.demo.tab, null);
    assert.equal(state.workers.demo.terminal, 't-worker');
    assert.deepEqual(state.tabs, {});
  });
}

for (const options of [[], ['--tab', 'auto']]) {
  test(`an unreachable Herdr window starts the worker hidden and warns (${options.join(' ') || 'default'})`, t => {
    const fx = scriptedFixture(t, {}, {});
    fx.env.ORCH_TEST_FAIL_APP_LS = '1';
    const result = JSON.parse(succeed(run([cli, 'spawn', 'opencode', 'demo', ...options, 'task'], fx)));
    assert.equal(result.warning, `Herdr window not reachable; started hidden, view it with node "${cli}" read demo`);
    assert.equal(result.tab, null);
    const calls = fx.calls();
    assert.equal(calls.at(-1)[0], 'run');
    assert.equal(calls.at(-1)[1], '--bg');
    const state = JSON.parse(readFileSync(path.join(fx.cwd, '.orchestra', 'state.json')));
    assert.equal(state.workers.demo.tab, null);
    assert.deepEqual(state.tabs, {});
  });
}

test('an unreachable Herdr window still fails with an explicit --tab new', t => {
  const fx = scriptedFixture(t, {}, {});
  fx.env.ORCH_TEST_FAIL_APP_LS = '1';
  const result = run([cli, 'spawn', 'opencode', 'demo', '--tab', 'new', 'task'], fx);
  assert.notEqual(result.status, 0);
  assert.match(result.stderr, /herdr-app ls failed: is the Herdr window open/);
  const state = JSON.parse(readFileSync(path.join(fx.cwd, '.orchestra', 'state.json')));
  assert.equal(state.workers.demo, undefined);
});

for (const [cols, option, expected] of [[44, 'here', 'current'], [116, 'pinned', 'pinned'], [160, 'auto', 'current']]) {
  test(`a ${cols}-column window keeps --tab ${option} visible`, t => {
    const fx = scriptedFixture(t, {}, { get: { cols, rows: 32 } });
    fx.env.ORCH_TEST_LAYOUT = singlePaneLayout;
    const result = JSON.parse(succeed(run([cli, 'spawn', 'opencode', 'demo', '--tab', option, 'task'], fx)));
    assert.equal(result.tab, expected);
    assert.equal(result.warning, undefined);
    assert.ok(fx.calls().at(-1).includes('herdr.tab=' + expected));
  });
}

test('--tab here never falls back to hidden when the caller has no visible tab', t => {
  const fx = scriptedFixture(t, {}, { get: { cols: 44 } });
  fx.env.ORCH_TEST_LAYOUT = singlePaneLayout;
  fx.env.HC_TERMINAL_ID = 'background';
  const result = run([cli, 'spawn', 'opencode', 'demo', '--tab', 'here', 'task'], fx);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /cannot locate the current tab: use --hidden or specify a tab ID/);
  assert.deepEqual(fx.calls(), [['get', 't-test', '--json']]);
  assert.deepEqual(JSON.parse(readFileSync(path.join(fx.cwd, '.orchestra', 'state.json'))).workers, {});
});

test('a failed hidden fallback rolls back the reservation, branch and worktree', t => {
  const fx = fixture(t, { useGit: true });
  gitOutput(fx, 'init');
  commit(fx, 'base', '--allow-empty');
  fx.env.ORCH_TEST_LAYOUT = singlePaneLayout;
  fx.env.ORCH_TEST_REPLIES = JSON.stringify({ get: { cols: 116 } });
  fx.env.ORCH_TEST_LAUNCH = 'clean';
  const failure = run([cli, 'spawn', 'opencode', 'demo', '--worktree', '--tab', 'new', 'task'], fx);
  assert.equal(failure.status, 1);
  assert.match(failure.stderr, /hc run failed/);
  assert.equal(existsSync(path.join(fx.root, 'tabs')), false);
  assert.equal(existsSync(path.join(fx.root, 'repo-wt-demo')), false);
  assert.equal(gitOutput(fx, 'branch', '--list', 'orch/demo'), '');
  assert.deepEqual(JSON.parse(readFileSync(path.join(fx.cwd, '.orchestra', 'state.json'))).workers, {});
});

test('a background orchestrator uses the visible space for width and its own space for placement', t => {
  const fx = scriptedFixture(t, {}, { 'get visible --json': { cols: 319 }, get: { cols: 200, rows: 120 } });
  fx.env.ORCH_TEST_LAYOUT = JSON.stringify({ spaces: [
    { id: 'background', active: false, tabs: [
      { id: 'current', active: true, terminals: [{ terminal: 'root' }, { terminal: 't-test' }] },
      { id: 'available', name: 'orch', terminals: [{ terminal: 'shell' }] },
    ] },
    { id: 'foreground', active: true, tabs: [{ id: 'shown', active: true, terminals: [{ terminal: 'visible' }] }] },
  ] });
  const result = JSON.parse(succeed(run([cli, 'spawn', 'opencode', 'demo', 'task'], fx)));
  assert.equal(result.tab, 'available');
  assert.deepEqual(fx.calls().slice(0, -1), [['get', 'visible', '--json']]);
  assert.ok(fx.calls().at(-1).includes('herdr.space=background'));
});

test('spawn opencode --tier warns when the tier has no model', (t) => {
  const fx = fixture(t);
  const out = JSON.parse(succeed(run([cli, 'spawn', 'opencode', 'demo', '--hidden', '--tier', 'large', 'task'], fx)));
  assert.match(out.warning, /opencode tiers are unset/);
  const fx2 = scriptedFixture(t, {}, { read: ['Loading', '┃  Build · a/b'] });
  fx2.env.ORCH_TEST_POLL_MS = '1';
  succeed(run([cli, 'tier', 'set', 'opencode', 'large', 'a/b', '--no-check'], fx2));
  const ok = JSON.parse(succeed(run([cli, 'spawn', 'opencode', 'demo', '--hidden', '--tier', 'large', 'task'], fx2)));
  assert.equal(ok.warning, undefined);
  assert.deepEqual(fx2.calls().slice(1), [['read', 't-worker'], ['read', 't-worker']]);
});

test('OpenCode compares the selected TUI model, even when the prompt contains the requested id', t => {
  const model = 'opencode-go/kimi-k2.7-code';
  const fx = scriptedFixture(t, {}, { read: `Use ${model}\n┃  Build · DeepSeek V4.1 Flash OpenCode Go · high\n╹▀▀` });
  fx.env.ORCH_TEST_POLL_MS = '1';
  const result = JSON.parse(succeed(run([cli, 'spawn', 'opencode', 'demo', '--hidden', '--model', model, 'task'], fx)));
  assert.equal(result.warning, `opencode shows model DeepSeek V4.1 Flash OpenCode Go, requested ${model}`);
  assert.equal(result.terminal, 't-worker');
  const w = JSON.parse(readFileSync(path.join(fx.cwd, '.orchestra', 'state.json'))).workers.demo;
  assert.equal(w.model, model);
  assert.equal(w.modelCheck, 'mismatch');
  assert.equal(w.modelShown, 'DeepSeek V4.1 Flash OpenCode Go');
  for (const flags of [[], ['--brief']]) {
    const line = succeed(run([cli, 'status', ...flags], fx));
    assert.ok(line.includes(`${model}→${w.modelShown}!`));
    if (flags.length) assert.deepEqual(line.split('  '), ['demo', `opencode(${model}→${w.modelShown}!)`, 'gone', '-', '-', '-']);
    const [row] = JSON.parse(succeed(run([cli, 'status', '--json', ...flags], fx)));
    assert.equal(row.agent, 'opencode');
    assert.equal(row.model, model);
    assert.equal(row.modelCheck, 'mismatch');
    assert.equal(row.modelShown, w.modelShown);
  }
  assert.equal(fx.calls().filter(([cmd]) => cmd === 'read').length, 6);
  fx.env.ORCH_TEST_REPLIES = JSON.stringify({ read: `Build · ${model}` });
  const [matched] = JSON.parse(succeed(run([cli, 'status', '--brief', '--json'], fx)));
  assert.equal(matched.modelCheck, 'match');
  assert.equal(matched.modelShown, undefined);
  const saved = JSON.parse(readFileSync(path.join(fx.cwd, '.orchestra', 'state.json'))).workers.demo;
  assert.equal(saved.modelCheck, 'match');
  assert.equal(saved.modelShown, undefined);
  succeed(run([cli, 'status'], fx));
  assert.equal(fx.calls().filter(([cmd]) => cmd === 'read').length, 7);
});

test('OpenCode accepts a matching display name after a transient startup model', t => {
  const fx = scriptedFixture(t, {}, { read: ['Build · Default', '┃ Plan auto · \x1b[1mKimi K2.7 Code\x1b[0m OpenCode Go · low'] });
  fx.env.ORCH_TEST_POLL_MS = '1';
  const result = run([cli, 'spawn', 'opencode', 'demo', '--hidden', '--model', 'opencode-go/kimi-k2.7-code', 'task'], fx);
  assert.equal(JSON.parse(succeed(result)).warning, undefined);
  assert.equal(fx.calls().length, 3);
});

test('OpenCode warns without failing when the model stays hidden or hc read fails', t => {
  for (const read of ['prompt mentions a/b', []]) {
    const fx = scriptedFixture(t, {}, { read });
    fx.env.ORCH_TEST_POLL_MS = '1';
    const result = run([cli, 'spawn', 'opencode', 'demo', '--hidden', '--model', 'a/b', 'task'], fx);
    assert.equal(JSON.parse(succeed(result)).warning, Array.isArray(read)
      ? 'could not read opencode screen to check model, requested a/b; check with herchestra status'
      : 'opencode model not confirmed yet (TUI label not shown in 3s), requested a/b; check with herchestra status');
    assert.equal(JSON.parse(readFileSync(path.join(fx.cwd, '.orchestra', 'state.json'))).workers.demo.modelCheck, 'unconfirmed');
    assert.equal(fx.calls().length, Array.isArray(read) ? 2 : 7);
  }
});

test('status uses one screen for quota and pending OpenCode models, then remembers the label', t => {
  for (const label of ['a/b', 'Other']) {
    const fx = scriptedFixture(t, {
      demo: { terminal: 't1', agent: 'opencode', model: 'a/b', modelCheck: 'unconfirmed' },
    }, {
      ls: { terminals: [{ address: 't1', state: 'live', status: 'working' }] },
      read: ['Loading', `weekly usage limit reached\nBuild · ${label}`],
    });
    const worker = () => JSON.parse(readFileSync(path.join(fx.cwd, '.orchestra', 'state.json'))).workers.demo;
    succeed(run([cli, 'status'], fx));
    assert.equal(worker().modelCheck, 'unconfirmed');
    const out = succeed(run([cli, 'status', '--brief'], fx));
    assert.match(out, /quota/);
    assert.equal(worker().modelCheck, label === 'a/b' ? 'match' : 'mismatch');
    assert.equal(worker().modelShown, label === 'a/b' ? undefined : label);
    if (label === 'Other') assert.ok(out.includes('a/b→Other!'));
    fx.env.ORCH_TEST_REPLIES = '{}';
    succeed(run([cli, 'status'], fx));
    assert.equal(fx.calls().filter(([cmd]) => cmd === 'read').length, label === 'a/b' ? 2 : 3);
  }
});

test('OpenCode model checks preserve the quota timeout for a slow screen', t => {
  const fx = scriptedFixture(t, {
    demo: { terminal: 't1', agent: 'opencode', model: 'a/b', modelCheck: 'unconfirmed' },
  }, {
    ls: { terminals: [{ address: 't1', state: 'live', status: 'working' }] },
    read: 'weekly usage limit reached\nBuild · a/b',
  });
  fx.env.ORCH_TEST_READ_DELAY = '950';
  const [row] = JSON.parse(succeed(run([cli, 'status', '--json'], fx)));
  assert.equal(row.status, 'quota');
  assert.equal(row.modelCheck, 'match');
  assert.equal(fx.calls().filter(([cmd]) => cmd === 'read').length, 1);
});

test('OpenCode spawn and status keep output when a model check cannot get the state lock', t => {
  const fx = scriptedFixture(t, {}, { read: 'Build · Other' });
  fx.env.ORCH_TEST_POLL_MS = '1';
  fx.env.ORCH_TEST_LOCK_ON_READ = '1';
  const spawned = JSON.parse(succeed(run([cli, 'spawn', 'opencode', 'demo', '--hidden', '--model', 'a/b', 'task'], fx)));
  assert.match(spawned.warning, /could not save opencode model check.*locked/);
  assert.equal(spawned.modelShown, 'Other');
  const start = performance.now();
  const result = run([cli, 'status', '--json'], fx);
  assert.ok(performance.now() - start < 10000, 'status must not wait for the 15s lock timeout');
  assert.equal(JSON.parse(succeed(result))[0].modelShown, 'Other');
  assert.match(result.stderr, /could not save opencode model check.*locked/);
  const saved = JSON.parse(readFileSync(path.join(fx.cwd, '.orchestra', 'state.json'))).workers.demo;
  assert.equal(saved.modelCheck, 'unconfirmed');
  assert.equal(saved.terminal, 't-worker');
});

test('status refreshes the displayed and saved OpenCode label across different mismatches', t => {
  const fx = scriptedFixture(t, {
    demo: { terminal: 't1', agent: 'opencode', model: 'a/b', modelCheck: 'unconfirmed' },
  }, { read: ['Build · Other', 'Build · Third'] });
  for (const label of ['Other', 'Third']) {
    assert.ok(succeed(run([cli, 'status'], fx)).includes(`a/b→${label}!`));
    const saved = JSON.parse(readFileSync(path.join(fx.cwd, '.orchestra', 'state.json'))).workers.demo;
    assert.equal(saved.modelCheck, 'mismatch');
    assert.equal(saved.modelShown, label);
  }
});

test('status --any shows OpenCode observations without writing another live owner’s state', t => {
  const fx = scriptedFixture(t, {
    demo: { owner: 't-other', terminal: 't1', agent: 'opencode', model: 'a/b', modelCheck: 'mismatch', modelShown: 'Other' },
  }, {
    ls: { terminals: [{ address: 't-other', state: 'live' }, { address: 't1', state: 'live' }] },
    read: 'Build · Third',
  });
  const file = path.join(fx.cwd, '.orchestra', 'state.json');
  const before = readFileSync(file, 'utf8');
  assert.match(succeed(run([cli, 'status', '--brief', '--any'], fx)), /opencode\(a\/b→Third!\)/);
  assert.equal(readFileSync(file, 'utf8'), before);
});

// ---------- herchestra tier: review fixes ----------

test('tier set refuses array or non-object sections and leaves the file alone', (t) => {
  const fx = fixture(t);
  const file = path.join(fx.home, '.herchestra', 'config.json');
  mkdirSync(path.dirname(file));
  for (const body of ['{"tiers":[]}', '{"tiers":{"claude":[]}}', '[]']) {
    writeFileSync(file, body);
    const r = tierRun(fx, 'set', 'claude', 'small', 'custom');
    assert.equal(r.status, 1, body);
    assert.match(r.stderr, /must (be|contain) an? (JSON )?object/);
    assert.equal(readFileSync(file, 'utf8'), body);
  }
});

test('tier edit fails before writing when the other scope is unparseable', (t) => {
  const fx = fixture(t, { useGit: true });
  gitOutput(fx, 'init');
  succeed(tierRun(fx, 'set', 'claude', 'large', 'mine'));
  writeFileSync(path.join(fx.cwd, 'orch.config.json'), '{ broken');
  const r = tierRun(fx, 'unset', 'claude', 'large');
  assert.equal(r.status, 1);
  assert.match(r.stderr, /cannot parse .*orch\.config\.json/);
  assert.equal(userConfig(fx).tiers.claude.large, 'mine');
});

test('tier unset of a missing entry writes nothing', (t) => {
  const fx = fixture(t, { useGit: true });
  gitOutput(fx, 'init');
  assert.match(succeed(tierRun(fx, 'unset', 'claude', 'small')), /nothing to unset/);
  assert.match(succeed(tierRun(fx, 'unset', 'claude', 'small', '--repo')), /nothing to unset/);
  assert.equal(existsSync(path.join(fx.home, '.herchestra', 'config.json')), false);
  assert.equal(existsSync(path.join(fx.cwd, 'orch.config.json')), false);
});

test('tier set keeps the file mode and leaves no temp files', { skip: windows }, (t) => {
  const fx = fixture(t);
  const dir = path.join(fx.home, '.herchestra');
  const file = path.join(dir, 'config.json');
  mkdirSync(dir);
  writeFileSync(file, '{"tiers":{}}', { mode: 0o600 });
  chmodSync(file, 0o600);
  succeed(tierRun(fx, 'set', 'claude', 'small', 'custom'));
  assert.equal(statSync(file).mode & 0o777, 0o600);
  assert.deepEqual(readdirSync(dir), ['config.json']);
});

test('tier set waits for the config lock', (t) => {
  const fx = fixture(t);
  const dir = path.join(fx.home, '.herchestra');
  mkdirSync(dir);
  const lock = path.join(dir, 'config.lock');
  writeFileSync(lock, 'other');
  const child = spawn(process.execPath, ['-e', `
    const fs = require('node:fs'); const lock = ${JSON.stringify(lock)};
    setTimeout(() => fs.unlinkSync(lock), 700);`], { env: fx.env, stdio: 'ignore' });
  const started = Date.now();
  succeed(tierRun(fx, 'set', 'claude', 'small', 'custom'));
  assert.ok(Date.now() - started >= 500, 'should have waited for the lock');
  assert.equal(userConfig(fx).tiers.claude.small, 'custom');
});

test('doctor reports an unparseable config as a warning and keeps going', (t) => {
  const fx = fixture(t);
  const dir = path.join(fx.home, '.herchestra');
  mkdirSync(dir);
  writeFileSync(path.join(dir, 'config.json'), '{ nope');
  const r = run([cli, 'doctor'], fx);
  assert.equal(r.status, 0, r.stderr);
  assert.match(r.stdout, /warn\s+tier config: cannot parse/);
  assert.match(r.stdout, /state:/);
});

test('tier set validates through a Windows npm shim with an extensionless node script', { skip: !windows }, (t) => {
  const fx = fixture(t);
  const bin = path.join(fx.root, 'npmbin');
  const script = path.join(bin, 'node_modules', 'oc', 'bin', 'opencode');
  mkdirSync(path.dirname(script), { recursive: true });
  writeFileSync(script, '#!/usr/bin/env node\nprocess.stdout.write("good/model\\n");\n');
  writeFileSync(path.join(bin, 'opencode.cmd'),
    '@ECHO off\r\n"%_prog%"  "%dp0%\\node_modules\\oc\\bin\\opencode" %*\r\n');
  const env = tierEnv(fx, { PATH: [bin, fx.env.PATH].join(path.delimiter), PATHEXT: '.EXE;.CMD' });
  const go = (...args) => run([cli, 'tier', ...args], { cwd: fx.cwd, env });
  succeed(go('set', 'opencode', 'large', 'good/model'));
  assert.equal(go('set', 'opencode', 'small', 'bad/model').status, 1);
});

// ---------- role presets ----------

const rolesLib = await import(new URL('../bin/lib/roles.mjs', import.meta.url));
const { generatedFiles } = await import(new URL('../scripts/build-roles.mjs', import.meta.url));
const repoRoot = fileURLToPath(new URL('../', import.meta.url));

function installClaudeAgents(fx, transform = text => text) {
  const plugin = path.join(fx.home, '.claude', 'plugins', 'cache', 'herchestra', 'herchestra', '9.9.9');
  mkdirSync(path.join(plugin, 'agents'), { recursive: true });
  for (const role of rolesLib.ROLES) {
    writeFileSync(path.join(plugin, 'agents', `herchestra-${role}.md`), transform(rolesLib.renderClaudeAgent(rolesLib.readRole(role)), role));
  }
  writeFileSync(path.join(fx.home, '.claude', 'plugins', 'installed_plugins.json'),
    JSON.stringify({ version: 2, plugins: { 'herchestra@herchestra': [{ scope: 'user', installPath: plugin }] } }));
  return plugin;
}

function installCodexProfiles(fx) {
  const dir = path.join(fx.home, '.codex');
  mkdirSync(dir, { recursive: true });
  for (const role of rolesLib.ROLES) {
    copyFileSync(path.join(repoRoot, 'roles', 'codex', `herchestra-${role}.config.toml`), path.join(dir, `herchestra-${role}.config.toml`));
  }
  return dir;
}

const spawnJson = (fx, agent, ...options) =>
  JSON.parse(succeed(run([cli, 'spawn', agent, 'demo', '--hidden', ...options, 'task'], fx)));
const lastTask = fx => JSON.parse(readFileSync(fx.hcLog, 'utf8')).at(-1);

test('generated Claude agents and Codex profiles match roles/*.md', () => {
  const files = generatedFiles();
  assert.equal(files.length, rolesLib.ROLES.length * 2);
  for (const { file, text } of files) {
    assert.equal(readFileSync(file, 'utf8').replace(/\r\n/g, '\n'), text, `${path.relative(repoRoot, file)} is stale: run node scripts/build-roles.mjs`);
  }
  assert.deepEqual(readdirSync(path.join(repoRoot, 'roles')).filter(f => f.endsWith('.md')).map(f => f.slice(0, -3)).sort(),
    [...rolesLib.ROLES].sort());
  assert.deepEqual(readdirSync(path.join(repoRoot, 'agents')).sort(), rolesLib.ROLES.map(r => `herchestra-${r}.md`).sort());
  for (const role of rolesLib.ROLES) {
    const agent = readFileSync(path.join(repoRoot, 'agents', `herchestra-${role}.md`), 'utf8').replace(/\r\n/g, '\n');
    const front = agent.match(/^---\n([\s\S]*?)\n---\n/)[1];
    // A preset never adds models or permissions. Read-only roles narrow a subagent to Read, Grep
    // and Glob so an @-mention or the Agent tool cannot edit files or run shell commands.
    const readonly = rolesLib.readRole(role).readonly;
    assert.deepEqual(front.split('\n').filter(l => !l.startsWith('#')).map(l => l.split(':')[0]),
      readonly ? ['name', 'description', 'tools'] : ['name', 'description']);
    if (readonly) assert.match(front, /^tools: Read, Grep, Glob$/m);
    assert.match(front, new RegExp(`^name: ${role}$`, 'm'));
    assert.match(JSON.parse(front.match(/^description: (.*)$/m)[1]), / Use when /);
    const profile = readFileSync(path.join(repoRoot, 'roles', 'codex', `herchestra-${role}.config.toml`), 'utf8');
    assert.deepEqual(profile.split('\n').filter(l => /^\w+\s*=/.test(l)).map(l => l.split(/\s*=/)[0]), ['developer_instructions']);
  }
  assert.deepEqual(rolesLib.ROLES.filter(role => rolesLib.readRole(role).readonly), ['reviewer', 'researcher', 'security']);
});

test('claude --role uses the installed plugin agent, or the role file when it is missing or outdated', t => {
  const fx = fixture(t);
  let spawned = spawnJson(fx, 'claude', '--role', 'worker');
  let argv = JSON.parse(readFileSync(fx.hcLog, 'utf8'));
  assert.equal(argv[argv.indexOf('--append-system-prompt-file') + 1], path.join(repoRoot, 'roles', 'worker.md'));
  assert.ok(!argv.includes('--agent'));
  assert.match(spawned.warning, /herchestra:worker is not usable.*claude plugin update herchestra@herchestra.*missing, plugin not installed/);
  assert.ok(!spawned.warning.includes('herchestra install'));
  assert.equal(spawned.preset, 'worker');
  succeed(run([cli, 'cleanup', 'demo', '--force'], fx));

  installClaudeAgents(fx);
  spawned = spawnJson(fx, 'claude', '--role', 'tester');
  argv = JSON.parse(readFileSync(fx.hcLog, 'utf8'));
  assert.equal(argv[argv.indexOf('--agent') + 1], 'herchestra:tester');
  assert.ok(!argv.includes('--append-system-prompt-file'));
  assert.equal(spawned.warning, undefined);
  // The preset comes before the variadic allowlist so it never becomes a permission.
  assert.ok(argv.indexOf('--agent') < argv.indexOf('--allowedTools'));
  succeed(run([cli, 'cleanup', 'demo', '--force'], fx));

  installClaudeAgents(fx, (text, role) => role === 'docs' ? text + 'local edit\n' : text);
  spawned = spawnJson(fx, 'claude', '--role', 'docs');
  argv = JSON.parse(readFileSync(fx.hcLog, 'utf8'));
  assert.ok(argv.includes('--append-system-prompt-file'));
  assert.match(spawned.warning, /outdated/);
});

test('codex --role layers the installed profile, or prepends the role text when it is missing', t => {
  const fx = fixture(t);
  let spawned = spawnJson(fx, 'codex', '--role', 'frontend', '--tier', 'large');
  let argv = JSON.parse(readFileSync(fx.hcLog, 'utf8'));
  assert.ok(!argv.includes('-p'));
  assert.ok(lastTask(fx).startsWith('[orchestra] You are worker demo'));
  assert.ok(lastTask(fx).includes(rolesLib.readRole('frontend').body + '\n---\n\ntask'));
  assert.match(spawned.warning, /herchestra-frontend is not usable.*run herchestra install/);
  succeed(run([cli, 'cleanup', 'demo', '--force'], fx));

  // Prepended role text: the read-only boundary and the report command come first, so a task
  // shortened for a batch shim still carries them.
  spawnJson(fx, 'codex', '--role', 'security');
  const task = lastTask(fx);
  const body = task.indexOf(rolesLib.readRole('security').body);
  assert.ok(task.startsWith('[orchestra] You are worker demo'));
  for (const part of ['Read-only task: write only under', ' report demo DONE']) {
    assert.ok(task.indexOf(part) >= 0 && task.indexOf(part) < body, part);
  }
  assert.ok(task.trimEnd().endsWith('task'));
  succeed(run([cli, 'cleanup', 'demo', '--force'], fx));

  installCodexProfiles(fx);
  spawned = spawnJson(fx, 'codex', '--role', 'frontend', '--tier', 'large');
  assert.deepEqual(spawnArgvOf(fx), ['codex', '--no-daemon', '-p', 'herchestra-frontend', '-c', 'model_reasoning_effort="high"']);
  assert.ok(lastTask(fx).startsWith('task'));
  assert.ok(!(spawned.warning || '').includes('profile'));
});

function spawnArgvOf(fx) {
  return JSON.parse(readFileSync(fx.hcLog, 'utf8')).slice(7, -1);
}

test('without --role nothing changes for claude and codex', t => {
  const fx = fixture(t);
  installClaudeAgents(fx);
  installCodexProfiles(fx);
  const rules = `Bash(hc send:*),PowerShell(hc send:*),Bash(node "${cli}" report:*),PowerShell(node "${cli}" report:*)`;
  assert.deepEqual(spawnArgv(fx, 'claude'), ['claude', '--allowedTools', rules, '--']);
  succeed(run([cli, 'cleanup', 'demo', '--force'], fx));
  assert.deepEqual(spawnArgv(fx, 'codex'), ['codex', '--no-daemon']);
});

test('opencode --role exits 2 before anything is created; unknown roles and conflicting agent args are refused', t => {
  const fx = fixture(t);
  const refused = run([cli, 'spawn', 'opencode', 'demo', '--hidden', '--role', 'worker', 'task'], fx);
  assert.equal(refused.status, 2);
  assert.match(refused.stderr, /role presets support claude and codex for now/);
  for (const flags of [['claude', '--role', 'boss'], ['claude', '--role', 'worker', '--agent-arg', '--agent=x'],
    ['codex', '--role', 'worker', '--agent-arg', '-p']]) {
    const r = run([cli, 'spawn', flags[0], 'demo', '--hidden', ...flags.slice(1), 'task'], fx);
    assert.equal(r.status, 1, flags.join(' '));
  }
  assert.equal(existsSync(fx.hcLog), false);
  assert.equal(existsSync(path.join(fx.cwd, '.orchestra')), false);
});

for (const role of ['reviewer', 'researcher', 'security']) {
  test(`--role ${role} implies --readonly: enforced for claude, advisory for codex`, t => {
    const fx = fixture(t);
    installClaudeAgents(fx);
    const spawned = spawnJson(fx, 'claude', '--role', role);
    assert.equal(spawned.readonly, 'enforced');
    const argv = spawnArgvOf(fx);
    assert.equal(argv[argv.indexOf('--tools') + 1], 'Read,Grep,Glob,Edit,Write,Bash,PowerShell');
    // Never --agent: the agent's tools allowlist would drop the --readonly git, gh and report permissions.
    assert.ok(!argv.includes('--agent'));
    assert.equal(argv[argv.indexOf('--append-system-prompt-file') + 1], path.join(repoRoot, 'roles', `${role}.md`));
    assert.equal(spawned.warning, undefined);
    assert.ok(lastTask(fx).includes('write only under ' + path.join(fx.cwd, '.orchestra', 'reports')));
    succeed(run([cli, 'cleanup', 'demo', '--force'], fx));
    assert.equal(spawnJson(fx, 'codex', '--role', role).readonly, 'advisory');
    succeed(run([cli, 'cleanup', 'demo', '--force'], fx));
    const strict = run([cli, 'spawn', 'codex', 'demo', '--hidden', '--role', role, '--require-enforced', 'task'], fx);
    assert.equal(strict.status, 1);
    assert.match(strict.stderr, /advisory/);
  });
}

test('a role preset never widens Claude permissions, also with --readonly', t => {
  const fx = fixture(t);
  installClaudeAgents(fx);
  const strip = argv => {
    const i = argv.findIndex(x => x === '--agent' || x === '--append-system-prompt-file');
    return i < 0 ? argv : [...argv.slice(0, i), ...argv.slice(i + 2)];
  };
  const plain = spawnArgv(fx, 'claude', '--readonly');
  const taskOf = fx => lastTask(fx).replace(/demo-\d+-body/g, 'demo-N-body');
  const plainTask = taskOf(fx);
  for (const role of ['worker', 'orchestrator', 'reviewer', 'researcher', 'security']) {
    succeed(run([cli, 'cleanup', 'demo', '--force'], fx));
    assert.deepEqual(strip(spawnArgv(fx, 'claude', '--readonly', '--role', role)), plain, role);
    assert.equal(taskOf(fx), plainTask, role);
  }
  // A read-only role alone equals plain --readonly plus the role file, nothing else.
  for (const role of ['reviewer', 'researcher', 'security']) {
    succeed(run([cli, 'cleanup', 'demo', '--force'], fx));
    const argv = spawnArgv(fx, 'claude', '--role', role);
    assert.deepEqual(argv.slice(argv.indexOf('--append-system-prompt-file'), argv.indexOf('--append-system-prompt-file') + 2),
      ['--append-system-prompt-file', path.join(repoRoot, 'roles', `${role}.md`)]);
    assert.deepEqual(strip(argv), plain, role);
    assert.equal(taskOf(fx), plainTask, role);
  }
  // --role orchestrator alone is a prompt, not the sub-orchestrator tool set.
  succeed(run([cli, 'cleanup', 'demo', '--force'], fx));
  const worker = spawnArgv(fx, 'claude');
  succeed(run([cli, 'cleanup', 'demo', '--force'], fx));
  assert.deepEqual(strip(spawnArgv(fx, 'claude', '--role', 'orchestrator')), worker);
  assert.equal(run([cli, 'spawn', 'claude', 'lead', '--hidden', '--orchestrator', '--role', 'reviewer', 'task'], fx).status, 1);
});

test('--orchestrator implies --role orchestrator unless --role is given', t => {
  const { args, spawned } = orchestratorFixture(t);
  assert.equal(args[args.indexOf('--append-system-prompt-file') + 1], path.join(repoRoot, 'roles', 'orchestrator.md'));
  assert.equal(spawned.preset, 'orchestrator');
  const tools = args[args.indexOf('--allowedTools') + 1].split(',');
  for (const tool of ['Bash', 'PowerShell', 'Edit', 'Skill']) assert.ok(tools.includes(tool));
});

test('roles lists every role with description, use-when and installed copy state', t => {
  const fx = fixture(t);
  let rows = JSON.parse(succeed(run([cli, 'roles', '--json'], fx)));
  assert.deepEqual(rows.map(r => r.role), rolesLib.ROLES);
  for (const r of rows) {
    assert.ok(r.description && r.useWhen);
    assert.equal(r.installed.claude.state, 'missing');
    assert.equal(r.installed.codex.state, 'missing');
    assert.equal(r.installed.codex.name, `herchestra-${r.role}`);
  }
  installClaudeAgents(fx, (text, role) => role === 'worker' ? text.replace('herchestra worker', 'old worker') : text);
  const codex = installCodexProfiles(fx);
  writeFileSync(path.join(codex, 'herchestra-docs.config.toml'), 'developer_instructions = """old"""\n');
  rows = JSON.parse(succeed(run([cli, 'roles', 'list', '--json'], fx)));
  const state = (role, agent) => rows.find(r => r.role === role).installed[agent].state;
  assert.equal(state('worker', 'claude'), 'outdated');
  assert.equal(state('tester', 'claude'), 'ok');
  assert.equal(state('docs', 'codex'), 'outdated');
  assert.equal(state('security', 'codex'), 'ok');
  const text = succeed(run([cli, 'roles'], fx));
  assert.match(text, /^security \(read-only: implies --readonly; as a Claude subagent only Read, Grep, Glob\)$/m);
  assert.match(text, /To install or update the claude copies, update the Claude plugin: claude plugin update herchestra@herchestra/);
  assert.match(text, /To install or update the codex copies, run herchestra install/);
  assert.match(text, /@"herchestra:<role> \(agent\)"/);
  assert.match(text, /Use when a task changes screens/);
  assert.equal(run([cli, 'roles', 'bogus'], fx).status, 1);
});

test('spawn warns when a batch shim it cannot unwrap would cut the task', { skip: !windows }, t => {
  const fx = fixture(t);
  const bin = path.join(fx.root, 'shimbin');
  mkdirSync(bin, { recursive: true });
  writeFileSync(path.join(bin, 'codex.cmd'), '@ECHO off\r\nrem no path herchestra can resolve\r\n');
  const env = { ...fx.env, PATH: [bin, fx.env.PATH].join(path.delimiter), PATHEXT: '.EXE;.CMD' };
  const taskFile = path.join(fx.root, 'long-task.md');
  writeFileSync(taskFile, 'x'.repeat(5000) + '\n');
  const out = run([cli, 'spawn', 'codex', 'demo', '--hidden', '--role', 'security', '--task-file', taskFile], { ...fx, env });
  const spawned = JSON.parse(succeed(out));
  assert.match(spawned.warning, /batch shim.*only the first 7000 reach the agent/);
  // The flattened task keeps the read-only boundary and the report command inside the cut.
  const task = lastTask(fx);
  assert.ok(task.length <= 7000);
  assert.match(task, /Read-only task: write only under/);
  assert.match(task, / report demo DONE/);
  succeed(run([cli, 'cleanup', 'demo', '--force'], fx));

  writeFileSync(taskFile, 'short task\n');
  const short = JSON.parse(succeed(run([cli, 'spawn', 'codex', 'demo', '--hidden', '--task-file', taskFile], { ...fx, env })));
  assert.ok(!(short.warning || '').includes('batch shim'));
});

test('every role source treats task-named files as in scope but read-only roles stay read-only', () => {
  for (const role of rolesLib.ROLES) {
    const body = rolesLib.readRole(role).body;
    if (rolesLib.readRole(role).readonly) assert.match(body, /does not widen this role/, role);
    else if (role === 'product') {
      // product writes only planning documents: named docs are in scope, named code is not.
      assert.match(body, /Planning documents the task or contract names explicitly are in scope/, role);
      assert.match(body, /names such files does not widen this role/, role);
    } else if (role !== 'orchestrator') assert.match(body, /Files the task or contract names explicitly are in scope/, role);
  }
  assert.match(rolesLib.readRole('orchestrator').body, /name that file explicitly in the task/);
});

test('docs role scope rules agree with the named-files rule', () => {
  for (const body of [rolesLib.readRole('docs').body, readFileSync(path.join(testsDir, '..', 'agents', 'herchestra-docs.md'), 'utf8')]) {
    // A blanket rule against other code would contradict the named-files rule just above it.
    assert.doesNotMatch(body, /Do not change other code/);
    assert.doesNotMatch(body, /^- Change only the doc files/m);
    assert.match(body, /Otherwise change only the doc files the task gives you\. Do not change code the task does not name/);
  }
});

test('wait done reports quota when the screen tail shows a provider usage limit', t => {
  const fx = waitFixture(t);
  fx.env.ORCH_TEST_QUOTA_MS = '0';
  fx.env.ORCH_TEST_REPLIES = JSON.stringify({
    ls: JSON.parse(fx.env.ORCH_TEST_REPLIES).ls,
    read: 'working...\n  weekly usage limit reached. It will reset in 1 day [retrying in ~1 day attempt #1]  \n',
  });
  const r = fx.wait('a', '--json');
  assert.equal(r.status, 3, r.stderr);
  const [row] = JSON.parse(r.stdout);
  assert.equal(row.outcome, 'quota');
  assert.match(row.detail, /^weekly usage limit reached/);
  assert.ok(fx.calls().some(c => c[0] === 'read' && c[1] === 't1' && c.join(' ') === 'read t1 --lines 15'));
});

test('wait done stays pending when the screen has no limit text', t => {
  const fx = waitFixture(t);
  fx.env.ORCH_TEST_QUOTA_MS = '0';
  fx.env.ORCH_TEST_REPLIES = JSON.stringify({
    ls: JSON.parse(fx.env.ORCH_TEST_REPLIES).ls, read: 'editing files\nall good\n',
  });
  const r = fx.wait('a', '--timeout', '1');
  assert.equal(r.status, 2, r.stderr);
  assert.match(r.stdout, /a  pending/);
});

test('status --brief shows quota for a working worker whose screen shows a limit', t => {
  const fx = waitFixture(t);
  fx.env.ORCH_TEST_REPLIES = JSON.stringify({
    ls: JSON.parse(fx.env.ORCH_TEST_REPLIES).ls, read: "You've hit your limit - try again at 5pm",
  });
  const out = succeed(run([cli, 'status', '--brief'], fx));
  assert.match(out, /^a  codex  quota  /m);
  fx.env.ORCH_TEST_REPLIES = JSON.stringify({ ls: JSON.parse(fx.env.ORCH_TEST_REPLIES).ls, read: 'fine' });
  assert.match(succeed(run([cli, 'status', '--brief'], fx)), /^a  codex  working  /m);
});

test('wait done checks the screen right away without lowering the 30 s interval', t => {
  const fx = waitFixture(t);
  fx.env.ORCH_TEST_REPLIES = JSON.stringify({
    ls: JSON.parse(fx.env.ORCH_TEST_REPLIES).ls, read: 'weekly usage limit reached. It will reset in 1 day',
  });
  const r = fx.wait('a', '--timeout', '10');
  assert.equal(r.status, 3, r.stderr);
  assert.match(r.stdout, /^a  quota  weekly usage limit reached/);
});

test('quota patterns match real provider limit messages', () => {
  for (const line of [
    'weekly usage limit reached. It will reset in 1 day 21 hours [retrying in ~1 day attempt #1]',
    'Go limit reached',
    "You've hit your limit",
    "You've hit your 5-hour limit \u00b7 resets 3:10pm (Asia/Seoul)",
    "You've hit your weekly limit",
    'You\u2019ve hit your session limit \u00b7 resets 5pm',
    "You've hit your usage limit. Upgrade to Pro",
    'Error: quota exceeded for this project',
  ]) assert.ok(QUOTA_PATTERNS.some(re => re.test(line)), line);
  for (const line of [
    'File size limit reached', '80% of weekly usage limit used', 'FAIL retry limit reached',
    'try again at 5pm', 'rate limit handler added',
  ]) assert.ok(!QUOTA_PATTERNS.some(re => re.test(line)), line);
});

test('status skips the quota read for orchestrator rows', t => {
  const fx = waitFixture(t);
  const state = JSON.parse(readFileSync(path.join(fx.cwd, '.orchestra', 'state.json'), 'utf8'));
  state.workers.a.role = 'orchestrator';
  writeFileSync(path.join(fx.cwd, '.orchestra', 'state.json'), JSON.stringify(state));
  fx.env.ORCH_TEST_REPLIES = JSON.stringify({
    ls: JSON.parse(fx.env.ORCH_TEST_REPLIES).ls, read: "You've hit your limit",
  });
  assert.match(succeed(run([cli, 'status', '--brief'], fx)), /^a  codex \(orch\)  working  /m);
});

test('wait done returns a blocked worker without reading other screens first', t => {
  const fx = waitFixture(t, 'blocked');
  fx.env.ORCH_TEST_QUOTA_MS = '0';
  const r = fx.wait();
  assert.equal(r.status, 3, r.stderr);
  assert.deepEqual(fx.calls().filter(c => c[0] === 'read'), []);
});

test('wait done without names skips the quota read for orchestrator rows', t => {
  const fx = waitFixture(t);
  const file = path.join(fx.cwd, '.orchestra', 'state.json');
  const state = JSON.parse(readFileSync(file, 'utf8'));
  state.workers.a.role = 'orchestrator';
  writeFileSync(file, JSON.stringify(state));
  fx.env.ORCH_TEST_QUOTA_MS = '0';
  fx.env.ORCH_TEST_REPLIES = JSON.stringify({
    ls: JSON.parse(fx.env.ORCH_TEST_REPLIES).ls, read: "You've hit your limit",
  });
  const r = fx.wait('a', '--timeout', '1');
  assert.equal(r.status, 2, r.stderr);
  assert.deepEqual(fx.calls().filter(c => c[0] === 'read'), []);
});

function takeoverEnv(main, terminals) {
  return { ...main, env: { ...main.env, ORCH_TEST_REPLIES: JSON.stringify({ ls: { terminals } }) } };
}
const liveA = { address: 't-worker', state: 'live', status: 'working' };

test('spawn --cwd takes over the worktree of a finished worker and merge works', (t) => {
  const { main, worktree } = workerFixture(t);
  commit(worktree, 'A change', '--allow-empty');
  const fx = takeoverEnv(main, [{ address: 't-worker', state: 'finished', exit_code: 0 }]);
  const out = JSON.parse(succeed(run([cli, 'spawn', 'codex', 'w2', '--cwd', worktree.cwd, '--hidden', 'continue'], fx)));
  assert.equal(out.takeover, 'w1');
  assert.equal(out.takenOverFrom, 'w1');
  assert.equal(out.worktree.path, worktree.cwd);
  assert.equal(out.worktree.branch, 'orch/w1');
  const state = JSON.parse(readFileSync(path.join(main.cwd, '.orchestra', 'state.json'), 'utf8'));
  assert.equal(state.workers.w1.worktree, null);
  assert.equal(state.workers.w2.worktree.branch, 'orch/w1');
  // cleaning up A must not delete the worktree or branch
  succeed(run([cli, 'cleanup', 'w1'], fx));
  assert.equal(existsSync(worktree.cwd), true);
  assert.equal(gitOutput(main, 'branch', '--list', 'orch/w1').includes('orch/w1'), true);
  const merged = succeed(run([cli, 'merge', 'w2'], fx));
  assert.match(merged, /merged orch\/w1 into main/);
});

function takeoverSeq(main, seq) {
  return { ...main, env: { ...main.env, ORCH_TEST_REPLIES: JSON.stringify({ 'ls --json --all': seq.map(terminals => ({ terminals })) }) } };
}
function stateOf(main) { return JSON.parse(readFileSync(path.join(main.cwd, '.orchestra', 'state.json'), 'utf8')); }
function editState(main, fn) {
  const file = path.join(main.cwd, '.orchestra', 'state.json');
  const s = JSON.parse(readFileSync(file, 'utf8'));
  fn(s);
  writeFileSync(file, JSON.stringify(s));
}
function takeoverRefused(fx, worktree, pattern, extra = []) {
  const before = readFileSync(path.join(fx.cwd, '.orchestra', 'state.json'), 'utf8');
  const r = run([cli, 'spawn', 'codex', 'w2', '--cwd', worktree.cwd, ...extra, '--hidden', 'continue'], fx);
  assert.equal(r.status, 1, r.stdout);
  assert.match(r.stderr, pattern);
  assert.equal(readFileSync(path.join(fx.cwd, '.orchestra', 'state.json'), 'utf8'), before);
}

test('spawn --cwd refuses a running worker unless --takeover, which closes its terminal and re-checks', (t) => {
  const { main, worktree } = workerFixture(t);
  takeoverRefused(takeoverSeq(main, [[liveA]]), worktree, /w1 is still running in .*pass --takeover to stop w1 and take over its worktree/);
  const fx = takeoverSeq(main, [[liveA], [liveA], []]); // index 0 was used by the refused call above
  const out = JSON.parse(succeed(run([cli, 'spawn', 'codex', 'w2', '--cwd', worktree.cwd, '--takeover', '--hidden', 'continue'], fx)));
  assert.equal(out.takeover, 'w1');
  const calls = readFileSync(path.join(main.root, 'calls'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.ok(calls.some(c => c[0] === 'kill' && c[1] === 't-worker'));
  assert.ok(calls.some(c => c[0] === 'rm' && c[1] === 't-worker'));
  assert.equal(stateOf(main).workers.w1.worktree, null);
});

test('spawn --takeover refuses and restores the record when the old terminal is still live after kill', (t) => {
  const { main, worktree } = workerFixture(t);
  const fx = takeoverSeq(main, [[liveA], [liveA]]);
  const r = run([cli, 'spawn', 'codex', 'w2', '--cwd', worktree.cwd, '--takeover', '--hidden', 'continue'], fx);
  assert.equal(r.status, 1);
  assert.match(r.stderr, /still live after hc kill; w2 was not started/);
  const s = stateOf(main);
  assert.equal(s.workers.w2, undefined);
  assert.equal(s.workers.w1.worktree.branch, 'orch/w1');
  const calls = readFileSync(path.join(main.root, 'calls'), 'utf8').trim().split('\n').map(l => JSON.parse(l));
  assert.equal(calls.some(c => c[0] === 'run'), false);
});

test('spawn --cwd fails closed when hc ls fails', (t) => {
  const { main, worktree } = workerFixture(t);
  const fx = { ...main, env: { ...main.env, ORCH_TEST_REPLIES: JSON.stringify({ 'ls --json --all': [] }) } };
  takeoverRefused(fx, worktree, /hc ls failed, so its terminal state is unknown/, ['--takeover']);
});

test('spawn --cwd refuses another live owner, a sub-orchestrator, a terminal-less record and a branch mismatch', (t) => {
  const { main, worktree } = workerFixture(t);
  const fin = [{ address: 't-worker', state: 'finished', exit_code: 0 }];
  const fx = takeoverSeq(main, [fin]);
  editState(main, s => { s.workers.w1.owner = 't-other'; });
  takeoverRefused(takeoverSeq(main, [[...fin, { address: 't-other', state: 'live', status: 'working' }]]), worktree, /owned by live terminal t-other/, ['--takeover']);
  editState(main, s => { s.workers.w1.owner = 't-test'; s.workers.w1.role = 'orchestrator'; });
  takeoverRefused(fx, worktree, /sub-orchestrator/);
  editState(main, s => { delete s.workers.w1.role; s.workers.w1.terminal = null; });
  takeoverRefused(fx, worktree, /has no terminal/, ['--takeover']);
  editState(main, s => { s.workers.w1.terminal = 't-worker'; });
  gitOutput(worktree, 'checkout', '-q', '-b', 'elsewhere');
  takeoverRefused(fx, worktree, /is on elsewhere, but w1 recorded orch\/w1/);
});

test('spawn --cwd refuses a worktree another worker already holds', (t) => {
  const { main, worktree } = workerFixture(t);
  const fin = [{ address: 't-worker', state: 'finished', exit_code: 0 }];
  succeed(run([cli, 'spawn', 'codex', 'w2', '--cwd', worktree.cwd, '--hidden', 'continue'], takeoverSeq(main, [fin])));
  // w2 now owns it; a third worker cannot take it from a record whose terminal is the same stale one
  editState(main, s => { s.workers.w1.worktree = { ...s.workers.w2.worktree }; });
  const r = run([cli, 'spawn', 'codex', 'w3', '--cwd', worktree.cwd, '--hidden', 'continue'], takeoverSeq(main, [fin]));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /changed hands|nothing was changed/);
  assert.equal(stateOf(main).workers.w3, undefined);
});

test('cleanup --keep-worktree tells how to hand the worktree over', (t) => {
  const { main, worktree } = workerFixture(t);
  assert.match(succeed(run([cli, 'cleanup', 'w1', '--keep-worktree'], main)), /take it over with spawn --cwd .* BEFORE cleanup/);
});

test('spawn --cwd matches the worktree path by its real on-disk spelling', (t) => {
  const { main, worktree } = workerFixture(t);
  const odd = worktree.cwd.replace('repo-wt-w1', 'REPO-WT-W1');
  if (!existsSync(odd)) { t.skip('case-sensitive filesystem'); return; }
  const fin = [{ address: 't-worker', state: 'finished', exit_code: 0 }];
  const out = JSON.parse(succeed(run([cli, 'spawn', 'codex', 'w2', '--cwd', odd, '--hidden', 'continue'], takeoverSeq(main, [fin]))));
  assert.equal(out.takeover, 'w1');
});

test('cleanup skips a takeover reservation that has no terminal yet, even with --force', (t) => {
  const { main, worktree } = workerFixture(t);
  editState(main, s => {
    s.workers.w2 = { agent: 'codex', owner: 't-test', reserved: true, takenOverFrom: 'w1', worktree: s.workers.w1.worktree };
    s.workers.w1.worktree = null;
  });
  const r = run([cli, 'cleanup', 'w2', '--force'], main);
  assert.equal(r.status, 1);
  assert.match(r.stdout, /takeover in progress/);
  assert.equal(existsSync(worktree.cwd), true);
  assert.ok(stateOf(main).workers.w2);
});

test('cleanup --force removes a launch-unknown takeover record', (t) => {
  const { main } = workerFixture(t);
  editState(main, s => {
    s.workers.w2 = { agent: 'codex', owner: 't-test', status: 'launch-unknown', reserved: true, takenOverFrom: 'w1', worktree: s.workers.w1.worktree };
    s.workers.w1.worktree = null;
  });
  const out = succeed(run([cli, 'cleanup', 'w2', '--force'], main));
  assert.doesNotMatch(out, /takeover in progress/);
  assert.equal(stateOf(main).workers.w2, undefined);
});

test('cleanup of a taken-over record never removes its worktree or branch, even with --force', (t) => {
  const { main, worktree } = workerFixture(t);
  editState(main, s => {
    s.workers.w2 = { agent: 'codex', owner: 't-test', terminal: 't-x', takenOverFrom: 'w1', worktree: s.workers.w1.worktree };
    s.workers.w1.worktree = null;
  });
  const out = succeed(run([cli, 'cleanup', 'w2', '--force'], main));
  assert.match(out, /worktree kept \(taken over from w1\)/);
  assert.equal(existsSync(worktree.cwd), true);
  assert.equal(stateOf(main).workers.w2, undefined);
});

test('cleanup skipping a takeover reservation exits non-zero', (t) => {
  const { main } = workerFixture(t);
  editState(main, s => {
    s.workers.w2 = { agent: 'codex', owner: 't-test', reserved: true, takenOverFrom: 'w1', worktree: s.workers.w1.worktree };
    s.workers.w1.worktree = null;
  });
  assert.equal(run([cli, 'cleanup', 'w2', '--force'], main).status, 1);
});

test('takeover refuses a recorded branch that does not resolve to a commit', (t) => {
  const { main, worktree } = workerFixture(t);
  const fin = [{ address: 't-worker', state: 'finished', exit_code: 0 }];
  editState(main, s => { s.workers.w1.worktree.branch = 'orch/ghost'; });
  git(worktree, 'symbolic-ref', 'HEAD', 'refs/heads/orch/ghost');
  const r = run([cli, 'spawn', 'codex', 'w2', '--cwd', worktree.cwd, '--hidden', 'continue'], takeoverSeq(main, [fin]));
  assert.equal(r.status, 1);
  assert.match(r.stderr, /does not resolve to a commit/);
});

test('a launch exception during takeover rolls back the reservation and restores the old worktree record', (t) => {
  const { main, worktree } = workerFixture(t);
  const taskFile = path.join(main.root, 'nul.txt');
  writeFileSync(taskFile, 'bad\0task');
  const fin = [{ address: 't-worker', state: 'finished', exit_code: 0 }];
  const r = run([cli, 'spawn', 'codex', 'w2', '--cwd', worktree.cwd, '--hidden', '--task-file', taskFile], takeoverSeq(main, [fin]));
  assert.equal(r.status, 1);
  const s = stateOf(main);
  assert.equal(s.workers.w2, undefined);
  assert.equal(s.workers.w1.worktree.branch, 'orch/w1');
});

test('takeover refuses a detached HEAD and is not confused by a tag named like the branch', (t) => {
  const { main, worktree } = workerFixture(t);
  const fin = [{ address: 't-worker', state: 'finished', exit_code: 0 }];
  gitOutput(worktree, 'checkout', '-q', '--detach');
  takeoverRefused(takeoverSeq(main, [fin]), worktree, /detached or unreadable HEAD/);
  gitOutput(worktree, 'checkout', '-q', 'orch/w1');
  gitOutput(worktree, 'tag', 'orch/w1');
  const out = JSON.parse(succeed(run([cli, 'spawn', 'codex', 'w2', '--cwd', worktree.cwd, '--hidden', 'continue'], takeoverSeq(main, [fin, fin]))));
  assert.equal(out.takeover, 'w1');
});
