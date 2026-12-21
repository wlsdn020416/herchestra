import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { withStateLock } from './state.mjs';
import { checkHelp, die, run, runJson } from './util.mjs';

const appHome = process.env.HERDR_APP_HOME || path.join(os.homedir(), '.config', 'herdr-app');
const memory = path.join(os.homedir(), '.herchestra', 'theme.json');
const programsFile = path.resolve(appHome, 'programs.json');
const instruments = {
  claude: 'herchestra-icons/violin.svg',
  codex: 'herchestra-icons/trumpet.svg',
  opencode: 'herchestra-icons/cello.svg',
  shell: 'herchestra-icons/snare.svg',
};
const files = [
  'layouts/herchestra.json', 'themes/herchestra.json',
  'mods/herchestra-conductor/mod.json', 'mods/herchestra-conductor/main.js',
  'mods/herchestra-toast/mod.json', 'mods/herchestra-toast/main.js',
];

function isObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function readHistory() {
  try {
    const history = JSON.parse(fs.readFileSync(memory, 'utf8'));
    if (isObject(history)) return history;
  } catch (err) {
    if (err.code !== 'ENOENT' && !(err instanceof SyntaxError)) throw err;
  }
  return {};
}

function writeJson(file, value) {
  const target = fs.existsSync(file) ? fs.realpathSync(file) : file;
  const tmp = `${target}.${process.pid}.tmp`;
  try {
    fs.writeFileSync(tmp, JSON.stringify(value, null, 2) + '\n', {
      mode: fs.statSync(target, { throwIfNoEntry: false })?.mode, flag: 'wx',
    });
    fs.renameSync(tmp, target);
  } catch (err) {
    if (err.code !== 'EEXIST') fs.rmSync(tmp, { force: true });
    throw err;
  }
}

// Missing (undefined) can be created. Unusable (null) must never be overwritten.
function readPrograms() {
  try {
    const data = JSON.parse(fs.readFileSync(programsFile, 'utf8'));
    if (isObject(data) && (!Object.hasOwn(data, 'programs') || isObject(data.programs))) return data;
    console.warn(`Expected an object with an optional programs object in ${programsFile}. File unchanged.`);
  } catch (err) {
    if (err.code === 'ENOENT') return undefined;
    if (!(err instanceof SyntaxError)) throw err;
    console.warn(`Invalid JSON in ${programsFile}. File unchanged. Fix it and retry.`);
  }
  return null;
}

function iconStatus(data) {
  if (data === null) return 'unknown';
  const entries = Object.entries(instruments);
  const count = entries.filter(([key, icon]) => data?.programs?.[key]?.icon === icon).length;
  return count === 0 ? 'no' : count === entries.length ? 'yes' : `partial (${count}/${entries.length})`;
}

function applyIcons(history, data) {
  const config = data ?? {};
  const previous = data && history.icons?.[programsFile];
  const record = structuredClone(previous) ?? {
    createdFile: !data, createdPrograms: !config.programs, entries: {},
  };
  const programs = config.programs ??= {};
  let changed = false;
  for (const [key, icon] of Object.entries(instruments)) {
    const created = !Object.hasOwn(programs, key);
    if (created) programs[key] = {};
    const entry = programs[key];
    if (!isObject(entry) || Object.hasOwn(entry, 'icon')) {
      if (!record.entries[key] || entry?.icon !== icon) console.log(`Keeping existing ${key} icon in programs.json.`);
      continue;
    }
    const added = record.entries[key] ?? { created, icon };
    added.created ||= created;
    record.entries[key] = added;
    entry.icon = icon;
    // Herdr's OpenCode and shell icons default to monochrome masks.
    if ((key === 'opencode' || key === 'shell') && !Object.hasOwn(entry, 'tint')) {
      entry.tint = added.tint = false;
    }
    changed = true;
  }
  if (!changed) return;
  // Persist ownership first so an interrupted command can still be undone.
  writeJson(memory, { ...history, icons: { ...history.icons, [programsFile]: record } });
  try {
    writeJson(programsFile, config);
  } catch (err) {
    writeJson(memory, history);
    throw err;
  }
}

function removeIcons(history, data) {
  const record = history.icons?.[programsFile];
  if (!record) return;
  const programs = data?.programs;
  let changed = false;
  for (const key of Object.keys(instruments)) {
    const added = record.entries[key];
    const entry = programs?.[key];
    if (!added || !isObject(entry)) continue;
    for (const field of ['icon', 'tint']) {
      if (Object.hasOwn(added, field) && entry[field] === added[field]) {
        delete entry[field];
        changed = true;
      }
    }
    if (added.created && !Object.keys(entry).length) {
      delete programs[key];
      changed = true;
    }
  }
  if (changed) {
    if (record.createdPrograms && !Object.keys(programs).length) delete data.programs;
    if (record.createdFile && !Object.keys(data).length) fs.unlinkSync(programsFile);
    else writeJson(programsFile, data);
  }
  delete history.icons[programsFile];
  if (!Object.keys(history.icons).length) delete history.icons;
  writeJson(memory, history);
}

export function cmdTheme(args) {
  checkHelp(args);
  const [action] = args;
  if (args.length !== 1 || !['on', 'off', 'status'].includes(action)) {
    die('usage: herchestra theme on|off|status');
  }
  for (const file of action === 'off' ? files : [...files, ...Object.values(instruments)]) {
    const target = path.join(appHome, file);
    if (!fs.statSync(target, { throwIfNoEntry: false })?.isFile()) {
      die(`Herdr theme not installed: missing ${target}. Run herchestra install.`);
    }
  }
  try {
    if (action === 'status') {
      const layout = runJson('herdr-app', ['status'], { allowFail: true })?.layout;
      console.log('installed: yes');
      if (typeof layout !== 'string' || !layout) die('cannot read layout from herdr-app status. Check PATH and open Herdr.');
      console.log(`active: ${layout === 'herchestra' ? 'yes' : 'no'}`);
      console.log(`icons: ${iconStatus(readPrograms())}`);
      return;
    }
    withStateLock(() => switchTheme(action), memory + '.lock');
  } catch (err) {
    die(`cannot ${action === 'status' ? 'read' : 'update'} theme: ${err.message}`);
  }
}

function switchTheme(action) {
  const layout = runJson('herdr-app', ['status'], { allowFail: true })?.layout;
  const readable = typeof layout === 'string' && layout.length > 0;
  const history = readHistory();
  if (action === 'off') {
    const data = readPrograms();
    if (data !== null) removeIcons(history, data);
    if (layout === 'herchestra') {
      const { previous } = history;
      const restore = typeof previous === 'string' && previous && previous !== 'herchestra' ? previous : 'main';
      run('herdr-app', ['do', 'layout.switch', '--name', restore]);
    } else if (readable) {
      console.log('Herchestra theme is not on.');
    } else {
      die('cannot read layout from herdr-app status. Layout unchanged. Check PATH and open Herdr.');
    }
    return;
  }
  if (layout !== 'herchestra') {
    if (readable) history.previous = layout;
    else delete history.previous;
    writeJson(memory, history);
    run('herdr-app', ['do', 'layout.switch', '--name', 'herchestra']);
  }
  const data = readPrograms();
  if (data !== null) applyIcons(history, data);
}
