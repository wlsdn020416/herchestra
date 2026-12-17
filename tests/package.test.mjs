import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../bin/lib/constants.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));

test('npm, orch and the Claude Code plugin use the same version', () => {
  const plugin = JSON.parse(readFileSync(path.join(root, '.claude-plugin/plugin.json'), 'utf8'));
  assert.equal(manifest.version, VERSION);
  assert.equal(plugin.version, VERSION);
});

test('npm entry installs from a package directory into a temporary home', t => {
  const cwd = mkdtempSync(path.join(root, 'tests', '.npm test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const pkg = path.join(cwd, 'node_modules', manifest.name);
  mkdirSync(pkg, { recursive: true });
  for (const file of ['package.json', ...manifest.files]) {
    cpSync(path.join(root, file), path.join(pkg, file), { recursive: true });
  }

  checkPackage(cwd, pkg);
});

test('npm tarball excludes development files and installs into a temporary home', t => {
  const cwd = mkdtempSync(path.join(root, 'tests', '.pack-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const args = ['pack', '--ignore-scripts', '--offline', '--json', '--pack-destination', cwd];
  // Windows Node distributions ship npm.cmd alongside node.exe. Run its JS entry directly.
  const windows = process.platform === 'win32';
  const npm = path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
  if (windows && !existsSync(npm)) return t.skip('npm unavailable');
  const pack = spawnSync(windows ? process.execPath : 'npm', windows ? [npm, ...args] : args,
    { cwd: root, encoding: 'utf8' });
  if (pack.error?.code === 'ENOENT') return t.skip('npm unavailable');
  assert.equal(pack.status, 0, pack.stderr || pack.error?.message);
  const [{ filename }] = JSON.parse(pack.stdout);
  execFileSync('tar', ['-xzf', filename], { cwd });
  const pkg = path.join(cwd, 'package');
  for (const dir of ['tests', '.github', '.orchestra']) {
    assert.ok(!existsSync(path.join(pkg, dir)), `Unexpected tarball entry: ${dir}`);
  }
  checkPackage(cwd, pkg);
});

function checkPackage(cwd, pkg) {
  const home = path.join(cwd, 'fake home');
  mkdirSync(home);
  const env = { ...process.env, HOME: home, USERPROFILE: home, TARGET_HOME: home };
  const { bin } = JSON.parse(readFileSync(path.join(pkg, 'package.json'), 'utf8'));
  const entry = path.join(pkg, bin.herchestra);
  function run(script, args, status = 0) {
    const result = spawnSync(process.execPath, [script, ...args], { cwd, env, encoding: 'utf8' });
    assert.equal(result.status, status, result.stderr || result.error?.message);
    return (status === 0 ? result.stdout : result.stderr).trim();
  }
  assert.equal(run(entry, ['--version']), VERSION);
  const help = run(entry, ['help']);
  assert.equal(help.split('\n')[0], `herchestra ${VERSION}`);
  for (const command of ['install', 'help', '--version']) {
    assert.ok(help.includes(`herchestra ${command}`));
  }
  assert.doesNotMatch(help, /herdr-orchestra/);
  assert.match(run(entry, ['unknown'], 2), /See herchestra help\./);
  run(entry, ['install', '--full-access', '--unknown'], 2);
  assert.ok(!existsSync(path.join(home, '.codex')));

  assert.match(run(entry, ['install', '--skip-plugin']), /Claude Code plugin: skipped/);
  for (const dir of ['.codex/skills', '.config/opencode/skills']) {
    for (const skill of ['herdr-app', 'orchestrate']) {
      assert.deepEqual(readFileSync(path.join(home, dir, skill, 'SKILL.md')),
        readFileSync(path.join(root, 'skills', skill, 'SKILL.md')));
    }
  }
  assert.deepEqual(readFileSync(path.join(home, '.config/opencode/plugin/orch-status.js')),
    readFileSync(path.join(root, 'opencode-plugin/orch-status.js')));
  assert.equal(run(path.join(pkg, bin.orch), ['--version']), VERSION);
  assert.equal(run(path.join(home, '.herdr-orchestra/bin/orch.mjs'), ['--version']), VERSION);

  const codex = path.join(home, '.codex/config.toml');
  const opencode = path.join(home, '.config/opencode/opencode.jsonc');
  assert.ok(!existsSync(codex) && !existsSync(opencode));
  run(entry, ['install', '--full-access', '--skip-plugin']);
  assert.match(readFileSync(codex, 'utf8'), /approval_policy = "never"/);
  assert.equal(JSON.parse(readFileSync(opencode, 'utf8')).permission, 'allow');

  // Exercise the actual npm entry and platform installer without touching Claude Code.
  const windows = process.platform === 'win32';
  const pathKey = Object.keys(env).find(key => key.toUpperCase() === 'PATH');
  env[pathKey] = cwd + path.delimiter + env[pathKey];
  writeFileSync(path.join(cwd, windows ? 'claude.cmd' : 'claude'), windows
    ? '@echo %*\r\n'
    : '#!/bin/sh\necho "$@"\n', { mode: 0o755 });
  const log = run(entry, ['install']);
  assert.match(log, /^plugin marketplace add wlsdn020416\/herdr-orchestra$/m);
  assert.match(log, /^plugin install herdr-orchestra@herdr-orchestra$/m);
}
