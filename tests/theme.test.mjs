import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../bin/herchestra.mjs', import.meta.url));

const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));

function fixture(t) {
  const home = fs.mkdtempSync(path.join(path.dirname(cli), '../tests/.theme-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const app = path.join(home, 'app');
  const env = { ...process.env, HOME: home, USERPROFILE: home, HERDR_APP_HOME: app };
  for (const key of Object.keys(env)) if (key.toUpperCase() === 'PATH') delete env[key];
  env.PATH = home;
  function theme(action, status = 0) {
    const result = spawnSync(process.execPath, [cli, 'theme', action], { cwd: home, env, encoding: 'utf8' });
    assert.equal(result.status, status, result.stderr);
    return result.stdout + result.stderr;
  }
  assert.match(theme('bad', 1), /usage/);
  assert.match(theme('status', 1), /not installed.*herchestra install/);
  for (const file of ['layouts/herchestra.json', 'themes/herchestra.json',
    ...['violin', 'trumpet', 'cello', 'snare'].map(icon => 'herchestra-icons/' + icon + '.svg'),
    ...['conductor', 'toast'].flatMap(mod => ['mod.json', 'main.js'].map(f => 'mods/herchestra-' + mod + '/' + f))]) {
    const target = path.join(app, file);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, '{}');
  }
  assert.match(theme('on', 1), /herdr-app/);

  // On Windows preload the fake into a renamed Node executable (no shell).
  fs.writeFileSync(path.join(home, 'fake.cjs'), String.raw`
const fs = require('node:fs');
const path = require('node:path');
const windows = process.platform === 'win32';
if (!windows || path.basename(process.execPath) === 'herdr-app.exe') {
  const args = process.argv.slice(windows ? 1 : 2);
  if (windows) args[0] = path.basename(args[0]);
  if (args[0] === 'status') fs.writeSync(1, JSON.stringify({ layout: fs.readFileSync('layout', 'utf8') }));
  else if (args.slice(0, 3).join(' ') === 'do layout.switch --name') fs.writeFileSync('layout', args[3]);
  else process.exit(1);
  process.exit(0);
}
`);
  if (process.platform === 'win32') {
    fs.copyFileSync(process.execPath, path.join(home, 'herdr-app.exe'));
    env.NODE_OPTIONS = '--require=./fake.cjs';
  } else {
    env.TEST_NODE = process.execPath;
    fs.writeFileSync(path.join(home, 'herdr-app'), '#!/bin/sh\nexec "$TEST_NODE" ./fake.cjs "$@"\n', { mode: 0o755 });
  }
  const layout = path.join(home, 'layout');
  fs.writeFileSync(layout, 'main');
  return { theme, layout, file: path.join(app, 'programs.json'), memory: path.join(home, '.herchestra/theme.json') };
}

test('theme status, activation, repeated activation, restoration and fallback', t => {
  const { theme, layout, file, memory } = fixture(t);
  fs.writeFileSync(layout, '');
  assert.match(theme('status', 1), /cannot read layout/);
  theme('on');
  assert.equal(fs.readFileSync(layout, 'utf8'), 'herchestra');
  theme('off');
  assert.equal(fs.readFileSync(layout, 'utf8'), 'main');
  fs.writeFileSync(layout, 'my layout');
  assert.match(theme('status'), /installed: yes\s+active: no\s+icons: no/);
  theme('on');
  theme('on');
  assert.match(theme('status'), /active: yes\s+icons: yes/);
  assert.deepEqual(readJson(file), { programs: {
    claude: { icon: 'herchestra-icons/violin.svg' },
    codex: { icon: 'herchestra-icons/trumpet.svg' },
    opencode: { icon: 'herchestra-icons/cello.svg', tint: false },
    shell: { icon: 'herchestra-icons/snare.svg', tint: false },
  } });
  theme('off');
  assert.ok(!fs.existsSync(file));
  assert.equal(fs.readFileSync(layout, 'utf8'), 'my layout');
  theme('on');
  fs.writeFileSync(layout, 'sheet-side');
  assert.match(theme('off'), /not on/);
  assert.ok(!fs.existsSync(file));
  assert.equal(fs.readFileSync(layout, 'utf8'), 'sheet-side');
  fs.writeFileSync(layout, '');
  assert.match(theme('off', 1), /unchanged/);
  assert.equal(fs.readFileSync(layout, 'utf8'), '');
  theme('on');
  assert.ok(!Object.hasOwn(readJson(memory), 'previous'));
  theme('off');
  assert.equal(fs.readFileSync(layout, 'utf8'), 'main');
});

test('theme preserves user icons, existing fields, empty entries and edits between on and off', t => {
  const { theme, file, memory } = fixture(t);
  const original = { shells: ['xonsh'], programs: {
    claude: { icon: 'custom.svg', tint: true, match: ['cc'] },
    codex: {},
    opencode: { name: 'Custom', tint: false },
    other: { tile: '#334455' },
  } };
  fs.writeFileSync(file, JSON.stringify(original));
  assert.match(theme('on'), /Keeping existing claude icon/);
  theme('on');
  assert.match(theme('status'), /icons: partial \(3\/4\)/);
  const data = readJson(file);
  assert.deepEqual(data.programs.claude, original.programs.claude);
  assert.deepEqual(data.programs.opencode, { ...original.programs.opencode, icon: 'herchestra-icons/cello.svg' });
  assert.deepEqual(readJson(memory).icons[file].entries, {
    codex: { created: false, icon: 'herchestra-icons/trumpet.svg' },
    opencode: { created: false, icon: 'herchestra-icons/cello.svg' },
    shell: { created: true, icon: 'herchestra-icons/snare.svg', tint: false },
  });
  data.programs.shell = { icon: 'new.svg', tint: true, name: 'New' };
  fs.writeFileSync(file, JSON.stringify(data));
  theme('off');
  original.programs.shell = data.programs.shell;
  assert.deepEqual(readJson(file), original);
  assert.ok(!readJson(memory).icons);
  for (const existing of [{}, { programs: {} }, { interpreters: ['custom'] }]) {
    fs.writeFileSync(file, JSON.stringify(existing));
    theme('on');
    theme('off');
    assert.deepEqual(readJson(file), existing);
  }
});

test('invalid programs.json is untouched and cleanup can be retried after repair', t => {
  const { theme, file } = fixture(t);
  const invalid = '{"programs":';
  fs.writeFileSync(file, invalid);
  assert.match(theme('on'), /Invalid JSON in .*programs.json/);
  assert.match(theme('status'), /icons: unknown/);
  assert.equal(fs.readFileSync(file, 'utf8'), invalid);
  fs.unlinkSync(file);
  theme('on');
  const valid = readJson(file);
  fs.writeFileSync(file, invalid);
  assert.match(theme('off'), /Invalid JSON in .*programs.json/);
  assert.equal(fs.readFileSync(file, 'utf8'), invalid);
  valid.shells = ['custom'];
  fs.writeFileSync(file, JSON.stringify(valid));
  theme('off');
  assert.deepEqual(readJson(file), { shells: ['custom'] });
});
