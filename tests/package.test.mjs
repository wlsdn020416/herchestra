import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { cpSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, renameSync, rmSync, symlinkSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { VERSION } from '../bin/lib/constants.mjs';

const timeout = 60_000;
const root = fileURLToPath(new URL('../', import.meta.url));
const manifest = JSON.parse(readFileSync(path.join(root, 'package.json'), 'utf8'));

test('npm exposes herchestra and its orch alias and matches the Claude Code manifests', () => {
  const plugin = JSON.parse(readFileSync(path.join(root, '.claude-plugin/plugin.json'), 'utf8'));
  const marketplace = JSON.parse(readFileSync(path.join(root, '.claude-plugin/marketplace.json'), 'utf8'));
  for (const dir of ['layouts', 'themes', 'mods', 'icons/herchestra']) assert.ok(manifest.files.includes('herdr/' + dir + '/'));
  assert.equal(manifest.name, 'herchestra');
  assert.deepEqual(manifest.bin, { herchestra: 'bin/herchestra.mjs', orch: 'bin/orch.mjs' });
  assert.equal(manifest.repository.url, 'git+https://github.com/wlsdn020416/herchestra.git');
  assert.equal(plugin.name, manifest.name);
  assert.equal(marketplace.name, manifest.name);
  assert.equal(marketplace.plugins[0].name, manifest.name);
  assert.equal(manifest.version, VERSION);
  assert.equal(plugin.version, VERSION);
});

test('npm entry installs from a package directory into a temporary home', t => {
  const cwd = mkdtempSync(path.join(root, 'tests', '.npm test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const pkg = path.join(cwd, 'node_modules', manifest.name);
  mkdirSync(pkg, { recursive: true });
  for (const file of ['package.json', ...manifest.files]) {
    if (file.startsWith('herdr/') && !file.startsWith('herdr/icons/')) continue;
    cpSync(path.join(root, file), path.join(pkg, file), { recursive: true });
  }

  checkPackage(cwd, pkg);
});

test('npm tarball excludes development files and installs into a temporary home', t => {
  const cwd = mkdtempSync(path.join(root, 'tests', '.pack test-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const args = ['pack', '--ignore-scripts', '--offline', '--json', '--pack-destination', cwd];
  // Windows Node distributions ship npm.cmd alongside node.exe. Run its JS entry directly.
  const windows = process.platform === 'win32';
  const npm = path.join(path.dirname(process.execPath), 'node_modules/npm/bin/npm-cli.js');
  if (windows && !existsSync(npm)) return t.skip('npm unavailable');
  const env = { ...process.env };
  // Windows treats environment keys case-insensitively, including inherited NPM_CONFIG_*.
  for (const key of Object.keys(env)) {
    if (/^npm_config_(cache|userconfig|update_notifier)$/i.test(key)) delete env[key];
  }
  env.npm_config_cache = path.join(cwd, 'npm-cache');
  env.npm_config_userconfig = path.join(cwd, '.npmrc');
  env.npm_config_update_notifier = 'false';
  const pack = spawnSync(windows ? process.execPath : 'npm', windows ? [npm, ...args] : args,
    { cwd: root, env, timeout, encoding: 'utf8' });
  if (pack.error?.code === 'ENOENT') return t.skip('npm unavailable');
  assert.equal(pack.status, 0, pack.error?.message || pack.stderr);
  const [{ filename }] = JSON.parse(pack.stdout);
  const tar = spawnSync('tar', ['-xzf', filename], { cwd, timeout, encoding: 'utf8' });
  if (tar.error?.code === 'ENOENT') return t.skip('tar unavailable');
  assert.equal(tar.status, 0, tar.error?.message || tar.stderr);
  const pkg = path.join(cwd, 'package');
  for (const dir of ['tests', '.github', '.orchestra', 'herdr/art', 'herdr/preview.png']) {
    assert.ok(!existsSync(path.join(pkg, dir)), `Unexpected tarball entry: ${dir}`);
  }
  checkPackage(cwd, pkg);
});

function themeFixture(pkg) {
  for (const file of ['layouts/herchestra.json', 'themes/herchestra.json', 'mods/herchestra-test/main.js',
    'layouts/main.json', 'themes/main.json', 'mods/other/main.js', 'icons/other/other.svg', 'art/make-art.mjs', 'preview.png', 'RECIPE.md']) {
    const target = path.join(pkg, 'herdr', file);
    mkdirSync(path.dirname(target), { recursive: true });
    writeFileSync(target, 'fixture');
  }
}

function checkPackage(cwd, pkg) {
  themeFixture(pkg);
  const app = path.join(cwd, 'Herdr home');
  const home = path.join(cwd, 'fake home');
  mkdirSync(home);
  const env = { ...process.env, HOME: home, USERPROFILE: home, TARGET_HOME: home, HERDR_APP_HOME: app };
  for (const key of Object.keys(env)) if (/^(CODEX_HOME|CLAUDE_CONFIG_DIR)$/i.test(key)) delete env[key];
  const { bin } = JSON.parse(readFileSync(path.join(pkg, 'package.json'), 'utf8'));
  const entry = path.join(pkg, bin.herchestra);
  function run(script, args, status = 0) {
    const result = spawnSync(process.execPath, [script, ...args], { cwd, env, timeout, encoding: 'utf8' });
    assert.equal(result.status, status, result.error?.message || result.stderr);
    return (status === 0 ? result.stdout : result.stderr).trim();
  }
  assert.equal(run(entry, ['--version']), VERSION);
  const help = run(entry, ['help']);
  assert.equal(help.split('\n')[0], `herchestra ${VERSION}`);
  for (const command of ['install', 'spawn', 'tier', 'help', '--version']) {
    assert.ok(help.includes(`herchestra ${command}`));
  }
  assert.doesNotMatch(help, /herdr-orchestra/);
  assert.equal(run(path.join(pkg, bin.orch), ['help']), help);
  assert.equal(run(path.join(pkg, 'install.mjs'), ['help']), help);
  assert.match(run(entry, ['unknown'], 1), /^herchestra: unknown command unknown; see herchestra help/);
  assert.match(run(entry, ['install', '--full-access', '--unknown'], 2), /unknown install option/);
  assert.ok(!existsSync(path.join(home, '.codex')));

  const legacy = path.join(home, '.herdr-orchestra/config.json');
  const current = path.join(home, '.herchestra/config.json');
  mkdirSync(path.dirname(legacy));
  writeFileSync(legacy, '{"legacy":true}');
  const first = run(entry, ['install', '--skip-plugin']);
  assert.match(first, /Herdr theme skipped/);
  assert.ok(!existsSync(app));
  mkdirSync(path.join(app, 'layouts'), { recursive: true });
  writeFileSync(path.join(app, 'layouts/main.json'), 'keep');
  writeFileSync(path.join(app, 'layouts/herchestra.json'), 'old');
  writeFileSync(path.join(app, 'programs.json'), 'keep');
  assert.match(first, /Claude Code plugin: skipped/);
  assert.match(first, /\.herdr-orchestra can be removed/);
  assert.equal(readFileSync(current, 'utf8'), '{"legacy":true}');
  writeFileSync(current, '{"keep":true}');
  for (const dir of ['.codex/skills', '.config/opencode/skills']) {
    for (const skill of ['herdr-app', 'orchestrate']) {
      assert.deepEqual(readFileSync(path.join(home, dir, skill, 'SKILL.md')),
        readFileSync(path.join(root, 'skills', skill, 'SKILL.md')));
    }
  }
  assert.deepEqual(readFileSync(path.join(home, '.config/opencode/plugin/orch-status.js')),
    readFileSync(path.join(root, 'opencode-plugin/orch-status.js')));
  for (const role of ['worker', 'orchestrator']) {
    assert.deepEqual(readFileSync(path.join(home, '.herchestra/roles', role + '.md')), readFileSync(path.join(root, 'roles', role + '.md')));
  }
  assert.equal(run(path.join(pkg, bin.orch), ['--version']), VERSION);
  const installed = path.join(home, '.herchestra', bin.herchestra);
  assert.equal(run(installed, ['--version']), VERSION);
  assert.equal(run(path.join(home, '.herchestra', bin.orch), ['models']), run(installed, ['models']));

  // Node resolves the CLI path through the link before invoking the installer.
  const physical = path.join(cwd, 'physical install');
  renameSync(path.dirname(current), physical);
  symlinkSync(physical, path.dirname(current), 'junction');

  const codex = path.join(home, '.codex/config.toml');
  const opencode = path.join(home, '.config/opencode/opencode.jsonc');
  assert.ok(!existsSync(codex) && !existsSync(opencode));
  run(installed, ['install', '--full-access', '--skip-plugin']);
  assert.equal(run(installed, ['--version']), VERSION);
  for (const file of ['layouts/herchestra.json', 'themes/herchestra.json', 'mods/herchestra-test/main.js']) {
    assert.equal(readFileSync(path.join(app, file), 'utf8'), 'fixture');
  }
  assert.equal(readFileSync(path.join(app, 'layouts/main.json'), 'utf8'), 'keep');
  assert.equal(readFileSync(path.join(app, 'programs.json'), 'utf8'), 'keep');
  for (const icon of ['violin', 'trumpet', 'cello', 'snare']) {
    assert.deepEqual(readFileSync(path.join(app, 'herchestra-icons', icon + '.svg')),
      readFileSync(path.join(root, 'herdr/icons/herchestra', icon + '.svg')));
  }
  for (const file of ['themes/main.json', 'mods/other', 'icons', 'herchestra-icons/other.svg', 'art', 'preview.png', 'RECIPE.md']) {
    assert.ok(!existsSync(path.join(app, file)), file);
  }
  assert.equal(readFileSync(current, 'utf8'), '{"keep":true}');
  assert.equal(readFileSync(legacy, 'utf8'), '{"legacy":true}');
  assert.match(readFileSync(codex, 'utf8'), /approval_policy = "never"/);
  assert.equal(JSON.parse(readFileSync(opencode, 'utf8')).permission, 'allow');

  // Exercise the actual npm entry and platform installer without touching Claude Code.
  const windows = process.platform === 'win32';
  const pathKey = Object.keys(env).find(key => key.toUpperCase() === 'PATH');
  env[pathKey] = cwd + path.delimiter + env[pathKey];
  env.PLUGINS = '[{"id":"herdr-orchestra@herdr-orchestra"},{"id":"herchestra@herchestra"}]';
  writeFileSync(path.join(cwd, windows ? 'claude.cmd' : 'claude'), windows
    ? '@echo off\r\nif "%2"=="list" (echo %PLUGINS%) else echo %*\r\nif "%2"=="install" exit /b 1\r\nexit /b 0\r\n'
    : '#!/bin/sh\nif [ "$2" = list ]; then echo "$PLUGINS"; else echo "$@"; fi\nif [ "$2" = install ]; then exit 1; fi\n', { mode: 0o755 });
  writeFileSync(path.join(cwd, windows ? 'codex.cmd' : 'codex'), windows ? '@echo off\r\nexit /b 0\r\n' : '#!/bin/sh\nexit 0\n', { mode: 0o755 });
  const codexDir = path.join(home, '.codex');
  writeFileSync(path.join(codexDir, 'mine.config.toml'), 'keep');
  writeFileSync(path.join(codexDir, 'herchestra-worker.config.toml'), 'old');
  const configBefore = readFileSync(codex, 'utf8');
  const log = run(entry, ['install']);
  assert.match(log, /Codex role profiles/);
  const profiles = readdirSync(codexDir).filter(f => f.endsWith('.config.toml')).sort();
  assert.deepEqual(profiles, [...readdirSync(path.join(root, 'roles/codex')), 'mine.config.toml'].sort());
  for (const file of readdirSync(path.join(root, 'roles/codex'))) {
    assert.deepEqual(readFileSync(path.join(codexDir, file)), readFileSync(path.join(root, 'roles/codex', file)));
  }
  assert.equal(readFileSync(path.join(codexDir, 'mine.config.toml'), 'utf8'), 'keep');
  assert.equal(readFileSync(codex, 'utf8'), configBefore);
  const roles = JSON.parse(run(installed, ['roles', '--json']));
  assert.ok(roles.every(r => r.installed.codex.state === 'ok'));
  assert.match(log, /^plugin marketplace add wlsdn020416\/herchestra$/m);
  assert.match(log, /^plugin install herchestra@herchestra$/m);
  assert.match(log, /already installed/);
  assert.match(log, /^plugin uninstall herdr-orchestra@herdr-orchestra$/m);
  assert.match(log, /^plugin marketplace remove herdr-orchestra$/m);
  env.PLUGINS = '[{"id":"herdr-orchestra@herdr-orchestra"}]';
  assert.doesNotMatch(run(entry, ['install']), /plugin (uninstall|marketplace remove)/);
}
