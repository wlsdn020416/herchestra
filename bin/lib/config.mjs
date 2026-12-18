// Config files and model tiers.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { DEFAULT_CONFIG, TIERS } from './constants.mjs';
import { stateRoot, statePath, stripBom } from './state.mjs';
import { die } from './util.mjs';

export function userConfigPath() { return path.join(os.homedir(), '.herchestra', 'config.json'); }
export function userConfigReadPath() {
  const current = userConfigPath();
  const legacy = path.join(os.homedir(), '.herdr-orchestra', 'config.json');
  return !fs.existsSync(current) && fs.existsSync(legacy) ? legacy : current;
}
export function repoConfigPath() { return path.join(stateRoot(), 'orch.config.json'); }

export function readJsonSafe(p) {
  try { return { value: JSON.parse(stripBom(fs.readFileSync(p, 'utf8'))) }; }
  catch (e) { return e.code === 'ENOENT' ? { value: null } : { value: null, error: `cannot parse ${p}: ${e.message}` }; }
}
export function readJsonFile(p) {
  const r = readJsonSafe(p);
  if (r.error) die(r.error);
  return r.value;
}

export function loadConfig() {
  const cfg = JSON.parse(JSON.stringify(DEFAULT_CONFIG));
  for (const p of [userConfigReadPath(), repoConfigPath()]) {
    const c = readJsonFile(p);
    if (!c || !c.tiers) continue;
    for (const [agent, tiers] of Object.entries(c.tiers)) {
      cfg.tiers[agent] = { ...(cfg.tiers[agent] || {}), ...tiers };
    }
  }
  return cfg;
}

// returns { model, effort } for an agent and tier (fields may be null)
export function resolveTier(agent, tier) {
  if (!TIERS.includes(tier)) die(`--tier must be one of ${TIERS.join(', ')}`);
  return tierEntry(agent, tier);
}

export function tierEntry(agent, tier) {
  return resolveTierEntry((loadConfig().tiers[agent] || {})[tier]);
}
export function resolveTierEntry(entry) {
  if (entry == null) return { model: null, effort: null };
  if (typeof entry === 'string') return { model: entry, effort: null };
  return { model: entry.model || null, effort: entry.effort || null };
}

// where each tier value comes from: default, user or repo (the last file that mentions the key wins)
export function tierSource(agent, tier) {
  let src = 'default';
  for (const [label, p] of [['user', userConfigReadPath()], ['repo', repoConfigPath()]]) {
    const c = readJsonFile(p);
    if (c && c.tiers && c.tiers[agent] && Object.hasOwn(c.tiers[agent], tier)) src = label;
  }
  return src;
}

export function opencodeTiersUnset() {
  return TIERS.every(t => !tierEntry('opencode', t).model);
}

export function worker(state, name) {
  const w = state.workers[name];
  if (!w) die(`no worker named ${name} in ${statePath()}`);
  return w;
}
