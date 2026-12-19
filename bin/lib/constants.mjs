// Shared constants for herchestra.

import { fileURLToPath } from 'node:url';

// argv[1] may be an npm bin symlink or a wrapper. Use the real entry in worker commands.
export const CLI_PATH = fileURLToPath(new URL('../herchestra.mjs', import.meta.url));
export const CLI_COMMAND = `node "${CLI_PATH}"`;

export const VERSION = '0.9.5';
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

// Provider "limit exhausted" messages, matched case-insensitively against the last screen lines
// only. Keep them narrow: generic text such as "limit reached", "try again at" or remaining-amount
// notes ("80% of weekly usage limit used") also appears in healthy tool output.
export const QUOTA_PATTERNS = [
  // OpenCode: "weekly usage limit reached. It will reset in 1 day 21 hours ... [retrying in ~1 day attempt #1]"
  /weekly usage limit reached/i,
  // Claude Code / OpenCode: "5-hour usage limit reached", "Claude usage limit reached"
  /usage limit reached/i,
  // OpenCode Go: "Go limit reached"
  /\bGo limit reached/i,
  // Claude Code: "You've hit your limit", "You\u2019ve hit your 5-hour limit \u00b7 resets 3:10pm (Asia/Seoul)", "You\u2019ve hit your session limit \u00b7 resets 5pm", "...weekly limit"
  /you['\u2019]ve hit your ((usage|session|daily|weekly|monthly|\d+-hours?) )?limit/i,
  // Codex: "You've hit your usage limit. Upgrade to Pro ... or try again at ..."
  /you['\u2019]ve (hit|reached) your usage limit/i,
  // API style: "quota exceeded", "You exceeded your current quota"
  /\bquota exceeded/i,
  /exceeded your (current )?quota/i,
];
export const QUOTA_LINES = 15;
export const QUOTA_CHECK_MS = 30000;
export const QUOTA_READ_MS = 5000;
