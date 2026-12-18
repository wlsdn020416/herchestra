import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';

// Record the GPUI calls from a render without opening a window.
function renderMod(name, host) {
  const source = readFileSync(new URL(`../herdr/mods/herchestra-${name}/main.js`, import.meta.url), 'utf8');
  const calls = [];
  function element() {
    return new Proxy({}, {
      get: (_, method, el) => (...args) => {
        calls.push([method, ...args]);
        if (method === 'when' && args[0]) args[1](el);
        return el;
      },
    });
  }
  const Mod = runInNewContext(source.replace(/^import .*;$/gm, '').replace('export default ', 'Mod = '), {
    View: class {}, div: element, v_flex: element, h_flex: element, theme: () => ({}),
    image: path => { calls.push(['image', path]); return element(); },
    ...host,
  });
  const view = new Mod();
  return () => {
    calls.length = 0;
    view.render();
    return method => calls.filter(([key]) => key === method).map(([, value]) => value);
  };
}

test('conductor fits live sizes at zoom, shows only a tooltip and focuses blocked before done', () => {
  const list = [{ address: 't1', status: 'done' }, { address: 't2', status: 'blocked' }];
  const focused = [];
  const render = renderMod('conductor', {
    agents: () => list, terminals: () => [], settings: () => ({ zoom: 1.5 }),
    run: (action, args) => focused.push([action, args.terminal]),
  });
  const [resize] = render()('on_size_change');
  for (const width of [268, 44, 160, 480]) {
    resize({ width: width * 1.5, height: 108 * 1.5 }, { notify() {} });
    const calls = render();
    assert.ok(calls('w').every(w => w <= width));
    assert.ok(calls('h').every(h => h <= 108));
    assert.equal(calls('image').length, width < 160 ? 1 : 2);
    assert.deepEqual(calls('tooltip'), ['페르마타 · 1명 확인 필요']);
    assert.ok(calls('child').every(child => typeof child !== 'string'));
  }
  render()('on_click')[0]();
  list[1].status = 'working';
  render()('on_click')[0]();
  assert.deepEqual(focused, [['agent.focus', 't2'], ['agent.focus', 't1']]);
});

test('conductor includes live pane-less workers, peeks blocked workers and ignores their completions', () => {
  const worker = { address: 'remote/t2', parent: 't1', state: 'live', status: 'working' };
  const kept = { address: 't3', parent: 't1', state: 'live', status: 'error' };
  const listed = [{ address: 't1', status: 'idle' }, { address: 't3', status: 'idle' }];
  const opened = [];
  const render = renderMod('conductor', {
    agents: () => listed, settings: () => ({ zoom: 1 }),
    terminals: () => [
      worker, kept,
      { address: 't4', parent: 't1', state: 'finished', status: 'blocked' },
      { address: 't5', parent: null, state: 'live', status: 'error' },
    ],
    run: (action, args) => opened.push([action, args.terminal]),
  });
  render()('on_size_change')[0]({ width: 268, height: 108 }, { notify() {} });
  assert.deepEqual(render()('tooltip'), ['연주 중 · 1']);
  assert.ok(render()('image').some(path => path.endsWith('/working.svg')));
  assert.deepEqual(render()('loop'), ['opacity']);
  kept.status = listed[1].status = 'working';
  assert.deepEqual(render()('tooltip'), ['연주 중 · 2']);
  for (const status of ['error', 'blocked']) {
    worker.status = status;
    assert.deepEqual(render()('tooltip'), ['페르마타 · 1명 확인 필요']);
    render()('on_click')[0]();
    assert.deepEqual(opened.pop(), ['terminal.peek', 'remote/t2']);
  }
  worker.status = kept.status = listed[1].status = 'done';
  assert.deepEqual(render()('tooltip'), ['피날레 · 1']);
  render()('on_click')[0]();
  assert.deepEqual(opened.pop(), ['agent.focus', 't3']);
  listed[1].status = 'idle';
  assert.deepEqual(render()('tooltip'), ['쉼표']);
  assert.deepEqual(render()('on_click'), []);
});

test('only a navigation action to a live agent gets a conductor toast', () => {
  const p = { title: 'Build finished', body: 'details', icon: 'custom.svg',
    action: { name: 'pane.focus', args: { terminal: 'shell' } } };
  const render = renderMod('toast', { agents: () => [{ address: 't1' }], props: () => p });
  const plain = render();
  assert.deepEqual(plain('image'), ['custom.svg']);
  assert.deepEqual(plain('child').filter(x => typeof x === 'string'), ['Build finished', 'details']);
  p.action.args.terminal = 't1';
  p.title = 'Codex finished';
  assert.ok(render()('child').includes('피날레 — 연주를 마쳤어요'));
  p.title = 'Codex needs you';
  assert.ok(render()('child').includes('페르마타 — 확인이 필요해요'));
});
