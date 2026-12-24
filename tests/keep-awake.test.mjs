import assert from 'node:assert/strict';
import { test } from 'node:test';
import { keepAwake } from '../bin/lib/util.mjs';

const mk = () => { const calls = []; return { calls, spawn: (...a) => { calls.push(a); return { on() {}, unref() {} }; } }; };

test('darwin spawns caffeinate once', () => {
  const m = mk();
  keepAwake({ platform: 'darwin', env: {}, spawn: m.spawn, pid: 42 });
  assert.equal(m.calls.length, 1);
  assert.equal(m.calls[0][0], 'caffeinate');
  assert.deepEqual(m.calls[0][1], ['-i', '-w', '42']);
});
test('other platforms do nothing', () => {
  for (const platform of ['linux', 'win32']) {
    const m = mk();
    keepAwake({ platform, env: {}, spawn: m.spawn });
    assert.equal(m.calls.length, 0);
  }
});
test('env opt-out', () => {
  const m = mk();
  keepAwake({ platform: 'darwin', env: { HERCHESTRA_NO_KEEP_AWAKE: '1' }, spawn: m.spawn });
  assert.equal(m.calls.length, 0);
});
test('spawn throwing is ignored', () => {
  keepAwake({ platform: 'darwin', env: {}, spawn: () => { throw new Error('ENOENT'); } });
});
