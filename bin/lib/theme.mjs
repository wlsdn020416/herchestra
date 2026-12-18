import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { die, run, runJson } from './util.mjs';

const appHome = process.env.HERDR_APP_HOME || path.join(os.homedir(), '.config', 'herdr-app');
const memory = path.join(os.homedir(), '.herchestra', 'theme.json');
const files = [
  'layouts/herchestra.json', 'themes/herchestra.json',
  'mods/herchestra-conductor/mod.json', 'mods/herchestra-conductor/main.js',
  'mods/herchestra-toast/mod.json', 'mods/herchestra-toast/main.js',
];

function previousLayout() {
  try {
    const { previous } = JSON.parse(fs.readFileSync(memory, 'utf8'));
    if (typeof previous === 'string' && previous && previous !== 'herchestra') return previous;
  } catch { /* No readable history, including layouts selected in Herdr itself. */ }
  return 'main';
}

export function cmdTheme(args) {
  const [action] = args;
  if (args.length !== 1 || !['on', 'off', 'status'].includes(action)) {
    die('usage: herchestra theme on|off|status');
  }
  for (const file of files) {
    const target = path.join(appHome, file);
    if (!fs.statSync(target, { throwIfNoEntry: false })?.isFile()) {
      die(`Herdr theme not installed: missing ${target}. Run herchestra install.`);
    }
  }
  const layout = runJson('herdr-app', ['status'], { allowFail: true })?.layout;
  const readable = typeof layout === 'string' && layout.length > 0;
  if (action === 'off') {
    if (layout === 'herchestra') run('herdr-app', ['do', 'layout.switch', '--name', previousLayout()]);
    else console.log(readable ? 'Herchestra theme is not on.' : 'Cannot read layout from herdr-app status. Layout unchanged.');
    return;
  }
  if (action === 'status') {
    console.log('installed: yes');
    if (!readable) die('cannot read layout from herdr-app status. Check PATH and open Herdr.');
    console.log(`active: ${layout === 'herchestra' ? 'yes' : 'no'}`);
    return;
  }
  if (layout === 'herchestra') return;
  try {
    fs.mkdirSync(path.dirname(memory), { recursive: true });
    fs.writeFileSync(memory, JSON.stringify(readable ? { previous: layout } : {}) + '\n');
  } catch (err) {
    die(`cannot remember previous layout: ${err.message}`);
  }
  run('herdr-app', ['do', 'layout.switch', '--name', 'herchestra']);
}
