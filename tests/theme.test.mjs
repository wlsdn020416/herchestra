import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const cli = fileURLToPath(new URL('../bin/herchestra.mjs', import.meta.url));

test('theme status, activation, repeated activation, restoration and fallback', t => {
  const home = fs.mkdtempSync(path.join(path.dirname(cli), '../tests/.theme-'));
  t.after(() => fs.rmSync(home, { recursive: true, force: true }));
  const app = path.join(home, 'app');
  const env = { ...process.env, HOME: home, USERPROFILE: home, HERDR_APP_HOME: app };
  for (const key of Object.keys(env)) if (key.toUpperCase() === 'PATH') delete env[key];
  env.PATH = home;
  function theme(action, status = 0) {
    const result = spawnSync(process.execPath, [cli, 'theme', action], { cwd: home, env, encoding: 'utf8' });
    assert.equal(result.status, status, result.stderr);
    return status ? result.stderr : result.stdout;
  }
  assert.match(theme('bad', 1), /usage/);
  assert.match(theme('status', 1), /not installed.*herchestra install/);
  for (const file of ['layouts/herchestra.json', 'themes/herchestra.json',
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
  fs.writeFileSync(layout, '');
  assert.match(theme('status', 1), /cannot read layout/);
  theme('on');
  assert.equal(fs.readFileSync(layout, 'utf8'), 'herchestra');
  theme('off');
  assert.equal(fs.readFileSync(layout, 'utf8'), 'main');
  fs.writeFileSync(layout, 'my layout');
  assert.match(theme('status'), /installed: yes\s+active: no/);
  theme('on');
  theme('on');
  assert.match(theme('status'), /active: yes/);
  theme('off');
  assert.equal(fs.readFileSync(layout, 'utf8'), 'my layout');
  theme('on');
  fs.writeFileSync(layout, 'sheet-side');
  assert.match(theme('off'), /not on/);
  assert.equal(fs.readFileSync(layout, 'utf8'), 'sheet-side');
  fs.writeFileSync(layout, '');
  assert.match(theme('off'), /unchanged/);
  assert.equal(fs.readFileSync(layout, 'utf8'), '');
  theme('on');
  theme('off');
  assert.equal(fs.readFileSync(layout, 'utf8'), 'main');
});
