// Herdr layout: find terminals, tabs and spaces.

import { ORCH_TAB } from './constants.mjs';
import { die, me, runJson } from './util.mjs';

export function layout() {
  const l = runJson('herdr-app', ['ls'], { allowFail: true });
  if (!l) die('herdr-app ls failed: is the Herdr window open?');
  return l;
}

export function locate(l, terminal) {
  for (const sp of l.spaces || []) for (const tb of sp.tabs || [])
    for (const t of tb.terminals || []) if (t.terminal === terminal) return { space: sp, tab: tb };
  return null;
}

// hc run targets a tab, then Herdr splits its latest pane roughly in half.
const MIN_WORKER_COLS = 80;
function canSplit(tab) {
  const panes = tab.terminals || [];
  const last = panes.at(-1);
  if (!last) return true;
  // Background terminals can still report the headless width (normally 200).
  if (!tab.active && panes.length > 1) return false;
  const cols = runJson('hc', ['get', last.terminal, '--json'], { allowFail: true })?.cols;
  return Number.isInteger(cols) ? cols >= 2 * MIN_WORKER_COLS : panes.length === 1;
}

// tabName: the overflow tab to reuse or create. forceNew: always make a new tab with that name
// (a sub-orchestrator gets its own tab).
export function chooseTab(tabOpt, cwd, state, l = layout(), { tabName = ORCH_TAB, forceNew = false } = {}) {
  const here = locate(l, me());
  const space = here ? here.space : (l.spaces || []).find(s => s.active) || (l.spaces || [])[0];
  if (!space) throw new Error('no Herdr space found');
  if (tabOpt && tabOpt !== 'auto' && tabOpt !== 'here' && tabOpt !== 'new') {
    return { space: space.id, tab: tabOpt };
  }
  // Honor explicit placement even when the next split would be narrow.
  if (!forceNew && here && tabOpt !== 'new' && (tabOpt === 'here' || canSplit(here.tab))) {
    return { space: space.id, tab: here.tab.id };
  }
  // reuse or create the overflow tab in this space
  const existing = forceNew ? null : (space.tabs || []).find(t =>
    t.name === tabName && (tabOpt === 'new' || t !== here?.tab) && canSplit(t));
  if (existing) return { space: space.id, tab: existing.id };
  const made = runJson('herdr-app', ['do', 'tab.new', '--name', tabName, '--space', space.id, '--folder', cwd, '--focus', 'false'], { allowFail: true });
  if (!made || !made.tab) throw new Error('could not create the orch tab');
  state.tabs[made.tab] = { space: space.id, rootTerminal: made.terminal, createdBy: 'orch' };
  return { space: space.id, tab: made.tab };
}
