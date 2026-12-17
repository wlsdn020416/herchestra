#!/usr/bin/env node
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { VERSION } from './bin/lib/constants.mjs';

const help = `herdr-orchestra ${VERSION}

Usage:
  herdr-orchestra install [--full-access] [--skip-plugin]
  herdr-orchestra help
  herdr-orchestra --version

  --full-access  Run Codex and OpenCode without approval prompts.
  --skip-plugin  Skip Claude Code plugin registration.`;

function install(flags) {
  for (const flag of flags) {
    if (flag !== '--full-access' && flag !== '--skip-plugin') {
      console.error(`Unknown install option: ${flag}`);
      return 2;
    }
  }

  const windows = process.platform === 'win32';
  const args = windows
    ? ['-NoProfile', '-ExecutionPolicy', 'RemoteSigned', '-File', './install.ps1']
    : ['./install.sh', ...flags];
  if (windows) {
    if (flags.includes('--full-access')) args.push('-FullAccess');
    if (flags.includes('--skip-plugin')) args.push('-SkipPlugin');
    if (process.env.TARGET_HOME) args.push('-TargetHome', process.env.TARGET_HOME);
  }
  const result = spawnSync(windows ? 'powershell.exe' : 'sh', args, {
    cwd: fileURLToPath(new URL('.', import.meta.url)),
    stdio: 'inherit',
  });
  if (result.error) console.error(result.error.message);
  return result.status ?? 1;
}

const [command, ...flags] = process.argv.slice(2);
switch (command) {
  case 'install': process.exitCode = install(flags); break;
  case '--version': case 'version': console.log(VERSION); break;
  case undefined: case 'help': case '--help': case '-h': console.log(help); break;
  default:
    console.error(`Unknown command: ${command}. See herdr-orchestra help.`);
    process.exitCode = 2;
}
