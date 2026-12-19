// Shared constants for herchestra.

import { fileURLToPath } from 'node:url';

// argv[1] may be an npm bin symlink or a wrapper. Use the real entry in worker commands.
export const CLI_PATH = fileURLToPath(new URL('../herchestra.mjs', import.meta.url));
export const CLI_COMMAND = `node "${CLI_PATH}"`;

export const VERSION = '0.9.4';
export const AGENTS = ['claude', 'codex', 'opencode'];
export const TIERS = ['small', 'medium', 'large'];

// Model tiers. A tier entry is a model string, or { model, effort }.
// effort is passed to Codex as model_reasoning_effort. null = the agent's own default.
// Override in ~/.herchestra/config.json (user) or orch.config.json at the repo root.
export const DEFAULT_CONFIG = {
  tiers: {
    claude: { small: 'haiku', medium: 'sonnet', large: 'opus' },
    codex: { small: { effort: 'low' }, medium: { effort: 'medium' }, large: { effort: 'high' } },
    opencode: { small: null, medium: null, large: null },
  },
};
export const NAME_RE = /^[a-z0-9][a-z0-9_-]{0,31}$/;
export const ORCH_TAB = 'orch';

export const OPENCODE_HINT = `opencode tiers are unset: --tier uses OpenCode's default model; set them with ${CLI_COMMAND} tier set opencode <tier> <provider/model>`;

// Provider usage-limit messages seen on a worker screen (matched case-insensitively against
// the last lines only, so a task text that mentions them higher up does not count).
export const QUOTA_PATTERNS = [
  /weekly usage limit/i,
  /usage limit (reached|exceeded)/i,
  /(hit|reached) (your|the) (usage |rate |weekly |daily |monthly )?limit/i,
  /rate limit(ed| reached| exceeded)/i,
  /limit reached/i,
  /quota (exceeded|reached|exhausted)/i,
  /exceeded your .{0,30}quota/i,
  /out of (usage|credits)/i,
  /try again at/i,
];
export const QUOTA_LINES = 15;
export const QUOTA_CHECK_MS = 30000;
