import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

export function install(flags) {
  for (const flag of flags) {
    if (flag !== '--full-access' && flag !== '--skip-plugin') {
      console.error(`herchestra: unknown install option: ${flag}`);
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
    cwd: fileURLToPath(new URL('../../', import.meta.url)),
    stdio: 'inherit',
  });
  if (result.error) console.error(result.error.message);
  return result.status ?? 1;
}
