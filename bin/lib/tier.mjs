// Model tier commands: herchestra models, herchestra tier.

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

import { AGENTS, TIERS } from './constants.mjs';
import { withStateLock } from './state.mjs';
import { die, findOnPath, parseArgs, resolveProgram, run } from './util.mjs';
import {
  loadConfig, readJsonFile, repoConfigPath, resolveTierEntry, tierEntry, tierSource, userConfigPath, userConfigReadPath,
} from './config.mjs';

export function cmdModels() {
  const cfg = loadConfig();
  console.log(`config: ${userConfigReadPath()} (user), ${repoConfigPath()} (repo); repo wins`);
  for (const ag of AGENTS) {
    const parts = TIERS.map(t => {
      const e = (cfg.tiers[ag] || {})[t];
      const v = e == null ? 'default' : typeof e === 'string' ? e : [e.model, e.effort && `effort=${e.effort}`].filter(Boolean).join(' ');
      return `${t}=${v}`;
    });
    console.log(`${ag.padEnd(9)} ${parts.join('  ')}`);
  }
}

function tierValue(e) {
  const { model, effort } = resolveTierEntry(e);
  return [model || 'default', effort && `effort=${effort}`].filter(Boolean).join(' ');
}

// exclusive temp file that keeps the mode of the file it replaces; rename over the target
function writeJsonAtomic(p, obj, source) {
  fs.mkdirSync(path.dirname(p), { recursive: true });
  let mode = 0o666;
  try { mode = fs.statSync(source).mode & 0o777; } catch { /* new file */ }
  const tmp = `${p}.${process.pid}.${randomUUID().slice(0, 8)}.tmp`;
  const fd = fs.openSync(tmp, 'wx', mode);
  try {
    fs.writeFileSync(fd, JSON.stringify(obj, null, 2) + '\n');
  } catch (e) {
    fs.closeSync(fd);
    try { fs.unlinkSync(tmp); } catch { /* ok */ }
    throw e;
  }
  fs.closeSync(fd);
  try { fs.chmodSync(tmp, mode); } catch { /* ok */ }
  fs.renameSync(tmp, p);
}

const isPlainObject = v => v !== null && typeof v === 'object' && !Array.isArray(v);

// check an OpenCode model id against `opencode models`; returns a warning string when it cannot check
function checkOpencodeModel(model) {
  const { prefix, batch } = resolveProgram('opencode');
  if (batch || !findOnPath('opencode')) return 'could not run opencode models: model id not checked';
  const r = run(prefix[0], [...prefix.slice(1), 'models'], { allowFail: true, timeout: 20000 });
  if (!r.ok) return 'could not run opencode models: model id not checked';
  const ids = r.out.split(/\r?\n/).map(l => l.trim()).filter(Boolean);
  if (!ids.includes(model)) {
    die(`unknown OpenCode model ${model}: run opencode models to list the ids (or pass --no-check)`);
  }
  return null;
}

export function cmdTier(argv) {
  const a = parseArgs(argv, { flags: ['repo', 'no-check'], opts: ['effort'] });
  const [sub, agent, tier, model, ...extra] = a._;
  if (!sub) {
    const unrelated = a.effort !== undefined || a.repo || a['no-check'];
    if (unrelated) die('usage: herchestra tier | herchestra tier set <agent> <tier> <model> [...] | herchestra tier unset <agent> <tier> [--repo]');
    console.log(`config: ${userConfigReadPath()} (user), ${repoConfigPath()} (repo); repo wins`);
    const cfg = loadConfig();
    for (const ag of AGENTS) for (const t of TIERS) {
      console.log(`${ag.padEnd(9)} ${t.padEnd(7)} ${tierValue((cfg.tiers[ag] || {})[t]).padEnd(28)} (${tierSource(ag, t)})`);
    }
    return;
  }
  if (sub !== 'set' && sub !== 'unset') die(`unknown tier command ${sub}; use: herchestra tier, herchestra tier set, herchestra tier unset`);
  if (!AGENTS.includes(agent)) die(`unknown agent ${agent || ''} (use ${AGENTS.join(', ')})`);
  if (!TIERS.includes(tier)) die(`tier must be one of ${TIERS.join(', ')}`);
  const file = a.repo ? repoConfigPath() : userConfigPath();
  let warning = null;
  let entry;
  if (sub === 'unset') {
    if (model !== undefined || a.effort !== undefined || a['no-check']) die('usage: herchestra tier unset <agent> <tier> [--repo]');
  } else {
    if (!model || extra.length) die('usage: herchestra tier set <agent> <tier> <model> [--effort low|medium|high|xhigh] [--repo] [--no-check]');
    if (a.effort !== undefined) {
      if (!['low', 'medium', 'high', 'xhigh'].includes(a.effort)) die('--effort must be one of low, medium, high, xhigh');
      if (agent !== 'codex') die('--effort only applies to codex');
    }
    if (model === 'none') {
      if (a.effort !== undefined) die('model none cannot be combined with --effort');
      entry = null;
    } else if (model === '-') {
      if (agent !== 'codex') die('model - (keep the default model) only applies to codex');
      if (!a.effort) die('model - needs --effort');
      entry = { effort: a.effort };
    } else {
      // validate before taking the lock: opencode models can be slow
      if (agent === 'opencode' && !a['no-check']) warning = checkOpencodeModel(model);
      entry = a.effort ? { model, effort: a.effort } : model;
    }
  }
  // one lock for both scopes: read, change and rename happen under it
  const changed = withStateLock(() => {
    // Resolve the fallback under the lock so concurrent edits build on the first migration.
    const user = userConfigReadPath();
    const source = a.repo ? file : user;
    readJsonFile(a.repo ? user : repoConfigPath()); // reject a broken file in the other scope
    const cfgFile = readJsonFile(source) ?? {};
    if (!isPlainObject(cfgFile)) die(`${source} must contain a JSON object`);
    if (cfgFile.tiers !== undefined && !isPlainObject(cfgFile.tiers)) die(`${source}: "tiers" must be an object`);
    if (cfgFile.tiers?.[agent] !== undefined && !isPlainObject(cfgFile.tiers[agent])) die(`${source}: "tiers.${agent}" must be an object`);
    if (sub === 'unset') {
      if (!cfgFile.tiers?.[agent] || !Object.hasOwn(cfgFile.tiers[agent], tier)) return false;
      delete cfgFile.tiers[agent][tier];
      if (!Object.keys(cfgFile.tiers[agent]).length) delete cfgFile.tiers[agent];
    } else {
      cfgFile.tiers = cfgFile.tiers || {};
      cfgFile.tiers[agent] = cfgFile.tiers[agent] || {};
      cfgFile.tiers[agent][tier] = entry;
    }
    writeJsonAtomic(file, cfgFile, source);
    return true;
  }, path.join(path.dirname(userConfigPath()), 'config.lock'));
  if (warning) process.stderr.write(`herchestra: warning: ${warning}\n`);
  if (!changed) { console.log(`nothing to unset: ${agent} ${tier} is not set in ${file}`); return; }
  const now = tierValue(tierEntry(agent, tier));
  console.log(`${sub} ${agent} ${tier} in ${file}; effective: ${now} (${tierSource(agent, tier)})`);
}
