import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { after, before, test } from 'node:test';

const cli = fileURLToPath(new URL('../bin/orch.mjs', import.meta.url));
const testsDir = path.dirname(fileURLToPath(import.meta.url));
const windows = process.platform === 'win32';
let tools;

function run(args, { cwd, env = process.env } = {}) {
  const result = spawnSync(process.execPath, args, {
    cwd, env, encoding: 'utf8', timeout: 10_000, windowsHide: true,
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
if (name === 'hc' || name === 'herdr-app') {
  const args = process.argv.slice(windows ? 1 : 3);
  // Node resolves its script argument before the Windows preload runs.
  if (windows) args[0] = path.relative(process.cwd(), args[0]);
  fs.writeFileSync(path.join(process.env.ORCH_TEST_LOG_DIR, name + '-argv.json'), JSON.stringify(args));
  const reply = name === 'herdr-app' ? { spaces: [] }
    : args[0] === 'ls' ? { terminals: [] } : { address: 't-worker' };
  fs.writeSync(1, JSON.stringify(reply));
  process.exit(0);
}
`);
  for (const name of ['hc', 'herdr-app']) {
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
  if (tools) rmSync(tools, { recursive: true, force: true });
});

function fixture(t, { useGit = false } = {}) {
  const root = mkdtempSync(path.join(testsDir, '.orch-v03-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const home = path.join(root, 'home');
  const cwd = path.join(root, 'repo');
  mkdirSync(home);
  mkdirSync(cwd);

  const pathKey = Object.keys(process.env).find((key) => key.toUpperCase() === 'PATH');
  const env = { ...process.env };
  for (const key of Object.keys(env)) {
    if (/^(PATH|HOME|USERPROFILE|NODE_OPTIONS|GIT_.*)$/i.test(key)) delete env[key];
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
    cwd, env, encoding: 'utf8', timeout: 10_000, windowsHide: true,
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
  const userConfigDir = path.join(fx.home, '.herdr-orchestra');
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
  const userConfigDir = path.join(fx.home, '.herdr-orchestra');
  mkdirSync(userConfigDir);
  writeFileSync(path.join(userConfigDir, 'config.json'), JSON.stringify({
    tiers: { codex: { small: { model: 'tier-model', effort: 'low' } } },
  }));
  assert.deepEqual(spawnArgv(fx, 'codex', '--tier', 'small', '--model', 'x'), [
    'codex', '--no-daemon', '-m', 'x', '-c', 'model_reasoning_effort="low"',
  ]);
});

test('Claude spawn allows the hc send Bash command', (t) => {
  const fx = fixture(t);
  assert.deepEqual(spawnArgv(fx, 'claude'), ['claude', '--allowedTools', 'Bash(hc send:*),PowerShell(hc send:*)']);
});

test('Claude --readonly spawn pre-approves read-only tools and .orchestra writes', (t) => {
  const fx = fixture(t);
  const argv = spawnArgv(fx, 'claude', '--readonly');
  assert.equal(argv[0], 'claude');
  assert.equal(argv[1], '--allowedTools');
  const tools = argv[2].split(',');
  for (const tool of ['Bash(hc send:*)', 'PowerShell(hc send:*)', 'Read', 'Grep', 'Bash(git diff:*)', 'PowerShell(git diff:*)', 'Write(.orchestra/**)']) {
    assert.ok(tools.includes(tool), `missing ${tool}`);
  }
  assert.ok(!tools.some(tool => tool === 'Write' || tool === 'Bash'), 'no unrestricted Write or Bash');
});

test('a config file with a UTF-8 BOM still parses', (t) => {
  const fx = fixture(t);
  const userConfigDir = path.join(fx.home, '.herdr-orchestra');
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
  assert.match(blocked.stderr, /orch: git push is blocked/);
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
  assert.match(output, /^check passed$/m);
  assert.equal(gitOutput(main, 'log', '-1', '--format=%P'), `${base} ${workerHead}`);
  assert.equal(gitOutput(main, 'show', 'HEAD:worker.txt'), 'worker output');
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

test('cleanup removes the registered worktree and keeps its branch', (t) => {
  const { main, worktree } = workerFixture(t);
  const head = gitOutput(worktree, 'rev-parse', 'HEAD');
  succeed(run([cli, 'cleanup', 'w1'], main));
  assert.equal(existsSync(worktree.cwd), false);
  assert.doesNotMatch(gitOutput(main, 'worktree', 'list', '--porcelain'), /^branch refs\/heads\/orch\/w1$/m);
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
  const { sub, spawned, args } = orchestratorFixture(t);
  assert.equal(spawned.role, 'orchestrator');
  assert.equal(spawned.worktree.branch, 'orch/lead');
  assert.equal(gitOutput(sub, 'branch', '--show-current'), 'orch/lead');
  const parent = JSON.parse(readFileSync(path.join(sub.cwd, '.orchestra', 'parent.json'), 'utf8'));
  assert.equal(parent.name, 'lead');
  assert.equal(parent.parentTerminal, 't-test');
  const tools = args[args.indexOf('--allowedTools') + 1].split(',');
  for (const tool of ['Bash', 'PowerShell', 'Edit', 'Skill']) assert.ok(tools.includes(tool), `missing ${tool}`);
  const task = args.at(-1);
  assert.match(task, /You are sub-orchestrator lead/);
  assert.match(task, /one level only/);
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
  succeed(run([cli, 'spawn', 'opencode', 'w2', '--worktree', '--hidden', 'task'], sub));
  assert.match(succeed(run([cli, 'status'], main)), /claude \(orch\)/);
  const out = succeed(run([cli, 'cleanup', 'lead'], main));
  assert.match(out, /lead\/w2: .*worktree removed/);
  assert.match(out, /its workers cleaned up/);
  assert.equal(existsSync(path.join(sub.root, 'repo-wt-lead-wt-w2')), false);
  assert.equal(existsSync(sub.cwd), false);
});
