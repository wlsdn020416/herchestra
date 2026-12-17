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

const MIN_WORKER_COLS = 80;

function visibleCols(pane) {
  // Even in the visible tab an adopted hc run terminal can retain its headless size.
  if (!pane || pane.pane?.startsWith('adopt:')) return null;
  const size = runJson('hc', ['get', pane.terminal, '--json'], { allowFail: true });
  if (size?.cols === 200 && size.rows === 120) return null;
  return Number.isInteger(size?.cols) && size.cols > 0 ? size.cols : null;
}

function splitCheck(visible, root) {
  const panes = visible?.terminals || [];
  // Estimate a chain of half splits of the latest pane. The original pane
  // keeps its half after the first split. Manual layouts can differ.
  const windowCols = root && root * (panes.length > 1 ? 2 : 1);
  return tab => {
    const count = tab.terminals?.length || 0;
    if (!count) return true;
    if (tab === visible && count > 1) {
      const latest = visibleCols(panes.at(-1));
      if (latest) return latest >= 2 * MIN_WORKER_COLS;
    }
    // Include the pending split. Never probe an inactive tab for its width.
    return windowCols ? windowCols / 2 ** count >= MIN_WORKER_COLS : count === 1;
  };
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
  if (here && tabOpt === 'here') return { space: space.id, tab: here.tab.id };
  const visibleSpace = l.spaces.find(s => s.active) ?? (space.active !== false ? space : null);
  const visible = visibleSpace?.tabs?.find(t => t.active);
  const root = visibleCols(visible?.terminals?.[0]);
  // Only an unsplit visible terminal measures the whole window directly.
  // Even a new tab starts with a shell that the first worker would split.
  if (visible?.terminals?.length === 1 && root && root < 2 * MIN_WORKER_COLS) {
    if (tabOpt === 'here') {
      throw new Error(`window too narrow for two ${MIN_WORKER_COLS}-column panes: widen it or use --hidden, --tab here or a tab ID`);
    }
    return { tab: null, warning: `window ${root} cols is too narrow; started hidden, view it with hc read / orch read` };
  }
  const canSplit = splitCheck(visible, root);
  if (!forceNew) {
    if (here && tabOpt !== 'new' && canSplit(here.tab)) {
      return { space: space.id, tab: here.tab.id };
    }
    const existing = (space.tabs || []).find(t =>
      t.name === tabName && (tabOpt === 'new' || t !== here?.tab) && canSplit(t));
    if (existing) return { space: space.id, tab: existing.id };
  }
  const made = runJson('herdr-app', ['do', 'tab.new', '--name', tabName, '--space', space.id, '--folder', cwd, '--focus', 'false'], { allowFail: true });
  if (!made || !made.tab) throw new Error('could not create the orch tab');
  state.tabs[made.tab] = { space: space.id, rootTerminal: made.terminal, createdBy: 'orch' };
  return { space: space.id, tab: made.tab };
}
