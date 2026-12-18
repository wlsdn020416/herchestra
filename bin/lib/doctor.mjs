// herchestra doctor: environment checks.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

import { CLI_COMMAND, AGENTS, OPENCODE_HINT } from './constants.mjs';
import { statePath } from './state.mjs';
import { findOnPath, readText, run } from './util.mjs';
import { opencodeTiersUnset, readJsonSafe, repoConfigPath, userConfigReadPath } from './config.mjs';

export function cmdDoctor() {
  const check = (label, ok, detail) => console.log(`${ok ? 'ok  ' : 'warn'}  ${label}${detail ? ': ' + detail : ''}`);
  check('node', true, process.version);
  check('inside Herdr (HC_TERMINAL_ID)', !!process.env.HC_TERMINAL_ID, process.env.HC_TERMINAL_ID || 'not set');
  const hcv = run('hc', ['--version'], { allowFail: true });
  check('hc', hcv.ok, hcv.ok ? hcv.out : 'not found');
  const st = run('herdr-app', ['status'], { allowFail: true });
  check('herdr-app window', st.ok, st.ok ? 'reachable' : 'not reachable');
  for (const ag of AGENTS) {
    const p = findOnPath(ag);
    check(`agent ${ag}`, !!p, p || 'not on PATH');
  }
  const codexCfg = readText(path.join(os.homedir(), '.codex', 'config.toml')) || '';
  const ap = (codexCfg.match(/^\s*approval_policy\s*=\s*"([^"]+)"/m) || [])[1] || 'default';
  const sb = (codexCfg.match(/^\s*sandbox_mode\s*=\s*"([^"]+)"/m) || [])[1] || 'default';
  check('codex approvals', true, `approval_policy=${ap}, sandbox_mode=${sb}`);
  const oc = readText(path.join(os.homedir(), '.config', 'opencode', 'opencode.jsonc'))
    || readText(path.join(os.homedir(), '.config', 'opencode', 'opencode.json')) || '';
  const perm = (oc.match(/"permission"\s*:\s*"([a-z]+)"/) || [])[1] || (oc.includes('"permission"') ? 'custom' : 'default');
  check('opencode permission', true, perm);
  const ocPlugin = ['plugin', 'plugins'].map(d => path.join(os.homedir(), '.config', 'opencode', d, 'orch-status.js')).find(p => fs.existsSync(p));
  check('opencode status plugin', !!ocPlugin, ocPlugin || 'not installed: hc cannot tell when OpenCode finishes (run the install script)');
  const cfgErr = [userConfigReadPath(), repoConfigPath()].map(p => readJsonSafe(p).error).find(Boolean);
  if (cfgErr) check('tier config', false, cfgErr);
  else if (opencodeTiersUnset()) console.log(`hint  ${OPENCODE_HINT}`);
  check('model tiers', true, `${CLI_COMMAND} tier (${fs.existsSync(userConfigReadPath()) ? userConfigReadPath() : 'defaults'})`);
  console.log(`state: ${statePath()}`);
}
