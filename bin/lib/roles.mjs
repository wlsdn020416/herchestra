// Role presets. roles/<role>.md is the single source; the Claude plugin agents (agents/) and the
// Codex profiles (roles/codex/) are generated from it by scripts/build-roles.mjs.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { checkHelp, readText } from './util.mjs';

export const ROLES = ['orchestrator', 'worker', 'frontend', 'reviewer', 'tester', 'docs', 'researcher', 'security', 'product'];
export const ROLE_AGENTS = ['claude', 'codex'];
export const ROLES_DIR = fileURLToPath(new URL('../../roles/', import.meta.url));
export const PLUGIN_ID = 'herchestra@herchestra';

const lf = s => s.replace(/\r\n/g, '\n');

export function readRole(role, dir = ROLES_DIR) {
  const file = path.join(dir, `${role}.md`);
  const text = lf(fs.readFileSync(file, 'utf8')).replace(/^\uFEFF/, '');
  const m = text.match(/^---\n([\s\S]*?)\n---\n+([\s\S]*)$/);
  if (!m) throw new Error(`${file}: missing front matter`);
  const meta = {};
  for (const line of m[1].split('\n')) {
    const kv = line.match(/^(\w+):\s*(.*)$/);
    if (kv) meta[kv[1]] = kv[2];
  }
  if (meta.name !== role || !meta.description || !meta.use_when) throw new Error(`${file}: front matter needs name: ${role}, description and use_when`);
  return { file, name: role, description: meta.description, useWhen: meta.use_when, readonly: meta.readonly === 'true',
    body: m[2].replace(/\s+$/, '') + '\n' };
}

// Claude Code plugin agent: the plugin namespace gives it the name herchestra:<role>, used by
// --agent and by @-mentions (@"herchestra:<role> (agent)"). The description says when to use it.
// No model or permission keys. Read-only roles get a tools allowlist so a subagent started with an
// @-mention or the Agent tool cannot edit files or run shell commands, whatever the parent allows;
// it returns its findings as its final message. An agent tools list also narrows a session started
// with --agent, so spawn never passes --agent for read-only roles (see roleLaunch).
export const READONLY_AGENT_TOOLS = ['Read', 'Grep', 'Glob'];
export function renderClaudeAgent(r) {
  const tools = r.readonly ? `tools: ${READONLY_AGENT_TOOLS.join(', ')}\n` : '';
  return `---\nname: ${r.name}\ndescription: ${JSON.stringify(`${r.description} Use when ${r.useWhen}`)}\n${tools}# Generated from roles/${r.name}.md by scripts/build-roles.mjs. Do not edit.\n---\n\n${r.body}`;
}

// Codex profile layered with -p herchestra-<role>: only developer_instructions, so the person's
// model, sandbox and approval settings and herchestra's tier flags still apply.
export function renderCodexProfile(r) {
  if (r.body.includes("'''")) throw new Error(`roles/${r.name}.md cannot contain ''' (TOML literal string)`);
  return `# Generated from roles/${r.name}.md by herchestra. herchestra install overwrites this file.\ndeveloper_instructions = '''\n${r.body}'''\n`;
}

export const claudeAgentName = role => `herchestra:${role}`;
export const claudeAgentFile = role => `herchestra-${role}.md`;
export const codexProfileName = role => `herchestra-${role}`;
export const codexProfileFile = role => `herchestra-${role}.config.toml`;

export function codexHome() {
  return process.env.CODEX_HOME || path.join(os.homedir(), '.codex');
}

function claudeHome() {
  return process.env.CLAUDE_CONFIG_DIR || path.join(os.homedir(), '.claude');
}

// The installed herchestra plugin folder, or null when it is not installed or disabled.
export function claudePluginPath() {
  const home = claudeHome();
  let installed;
  try { installed = JSON.parse(readText(path.join(home, 'plugins', 'installed_plugins.json')) || 'null'); }
  catch { return null; }
  const entry = [].concat(installed?.plugins?.[PLUGIN_ID] || [])[0];
  if (!entry?.installPath) return null;
  try {
    const settings = JSON.parse(readText(path.join(home, 'settings.json')) || '{}');
    if (settings?.enabledPlugins?.[PLUGIN_ID] === false) return null;
  } catch { /* unreadable settings: keep the plugin */ }
  return entry.installPath;
}

// Where each role is installed for an agent, and whether that copy matches the source.
export function roleStatus(role, agent) {
  const source = readRole(role);
  if (agent === 'claude') {
    const plugin = claudePluginPath();
    const file = plugin ? path.join(plugin, 'agents', claudeAgentFile(role)) : null;
    return status(file, renderClaudeAgent(source), claudeAgentName(role), plugin ? null : 'plugin not installed');
  }
  const file = path.join(codexHome(), codexProfileFile(role));
  return status(file, renderCodexProfile(source), codexProfileName(role));
}

function status(file, expected, name, why) {
  const text = file ? readText(file) : null;
  const state = text === null || text === undefined ? 'missing' : lf(text) === expected ? 'ok' : 'outdated';
  return { name, file, state, ...(why && { note: why }) };
}

// How to bring an installed copy up to date. Claude agents ship in the plugin; install.ps1 and
// install.sh also update the plugin. Codex profiles come from herchestra install.
export function roleFix(agent) {
  return agent === 'claude'
    ? 'update the Claude plugin: claude plugin update herchestra@herchestra (install.ps1 or install.sh also do this), then restart Claude Code'
    : 'run herchestra install (or install.ps1 / install.sh)';
}

// The argv and task changes that apply a role. An installed copy that matches the source is
// used by name; otherwise the role text is passed directly and a warning says how to install it.
// Read-only Claude roles always pass the role file: their agent's tools allowlist would also drop
// the git, gh and report-folder permissions spawn --readonly grants.
export function roleLaunch(agent, role) {
  const source = readRole(role);
  if (agent === 'claude' && source.readonly) return { args: ['--append-system-prompt-file', source.file] };
  const st = roleStatus(role, agent);
  const fix = `${roleFix(agent)} (${st.state}${st.note ? ', ' + st.note : ''})`;
  if (agent === 'claude') {
    if (st.state === 'ok') return { args: ['--agent', st.name] };
    return { args: ['--append-system-prompt-file', source.file],
      warning: `claude agent ${st.name} is not usable; passed roles/${role}.md with --append-system-prompt-file instead. To use the agent, ${fix}` };
  }
  if (st.state === 'ok') return { args: ['-p', st.name] };
  return { args: [], prepend: source.body,
    warning: `codex profile ${st.name} is not usable; prepended roles/${role}.md to the task instead. To use the profile, ${fix}` };
}

export function listRoles() {
  return ROLES.map(role => {
    const r = readRole(role);
    return { role, description: r.description, useWhen: r.useWhen, readonly: r.readonly, source: r.file,
      installed: Object.fromEntries(ROLE_AGENTS.map(agent => [agent, roleStatus(role, agent)])) };
  });
}

export function cmdRoles(argv) {
  checkHelp(argv);
  const sub = argv[0] && !argv[0].startsWith('--') ? argv[0] : 'list';
  if (sub !== 'list' || argv.some(x => x.startsWith('--') && x !== '--json')) {
    process.stderr.write('herchestra: usage: herchestra roles [list] [--json]\n');
    process.exit(1);
  }
  const roles = listRoles();
  if (argv.includes('--json')) { console.log(JSON.stringify(roles, null, 2)); return; }
  console.log('Pick one role per task: herchestra spawn <claude|codex> <name> --role <role> ...');
  console.log('In a Claude Code session: @"herchestra:<role> (agent)". OpenCode: not supported yet.');
  for (const r of roles) {
    console.log(`\n${r.role}${r.readonly ? ` (read-only: implies --readonly; as a Claude subagent only ${READONLY_AGENT_TOOLS.join(', ')})` : ''}`);
    console.log(`  ${r.description}`);
    console.log(`  Use when ${r.useWhen}`);
    for (const [agent, s] of Object.entries(r.installed)) {
      console.log(`  ${agent.padEnd(6)} ${s.name.padEnd(24)} ${s.state.padEnd(8)} ${s.file || '-'}${s.note ? ` (${s.note})` : ''}`);
    }
  }
  const stale = ROLE_AGENTS.filter(agent => roles.some(r => r.installed[agent].state !== 'ok'));
  if (stale.length) console.log('');
  for (const agent of stale) console.log(`To install or update the ${agent} copies, ${roleFix(agent)}.`);
}
