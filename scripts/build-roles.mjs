// Regenerate the Claude plugin agents (agents/) and the Codex profiles (roles/codex/) from roles/*.md.
// Usage: node scripts/build-roles.mjs [--check]   (--check exits 1 when a generated file is stale)
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import { ROLES, claudeAgentFile, codexProfileFile, readRole, renderClaudeAgent, renderCodexProfile } from '../bin/lib/roles.mjs';

const root = fileURLToPath(new URL('../', import.meta.url));

export function generatedFiles() {
  return ROLES.flatMap(role => {
    const r = readRole(role);
    return [
      { file: path.join(root, 'agents', claudeAgentFile(role)), text: renderClaudeAgent(r) },
      { file: path.join(root, 'roles', 'codex', codexProfileFile(role)), text: renderCodexProfile(r) },
    ];
  });
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const check = process.argv.includes('--check');
  let stale = 0;
  for (const { file, text } of generatedFiles()) {
    let current = null;
    try { current = fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n'); } catch { /* missing */ }
    if (current === text) continue;
    if (check) { console.error(`stale: ${path.relative(root, file)}`); stale++; continue; }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
    console.log(`wrote ${path.relative(root, file)}`);
  }
  if (stale) { console.error('run: node scripts/build-roles.mjs'); process.exit(1); }
}
