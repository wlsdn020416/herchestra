import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const workflow = readFileSync(new URL('../.github/workflows/release.yml', import.meta.url), 'utf8')
  .replaceAll('\r\n', '\n');

test('CI runs on main pushes, pull requests and release workflow calls', () => {
  const ci = readFileSync(new URL('../.github/workflows/ci.yml', import.meta.url), 'utf8')
    .replaceAll('\r\n', '\n');
  // Ignore comments and event ordering, but reject extra triggers and PR filters.
  const triggers = ci.replace(/[ \t]*#.*$/gm, '').replace(/[ \t]+$/gm, '').replace(/^\n/gm, '')
    .match(/^on:\n((?: .*(?:\n|$))+)/m);
  assert.ok(triggers, 'Expected a CI on: block');
  const events = triggers[1].trimEnd().split(/\n(?=  \S)/).sort();
  assert.equal(events.length, 3);
  assert.equal(events[0].trim(), 'pull_request:');
  assert.match(events[1], /^  push:\n    branches:\s*\[\s*(['"]?)main\1\s*\]$/);
  assert.equal(events[2].trim(), 'workflow_call:');
  assert.match(workflow, /^  checks:\n    uses: \.\/\.github\/workflows\/ci\.yml$/m);
});

test('release checks a stable matching tag and emits only its changelog section', t => {
  const cwd = mkdtempSync(fileURLToPath(new URL('./.release-', import.meta.url)));
  t.after(() => rmSync(cwd, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }));
  const output = path.join(cwd, 'output');
  const notes = '- First "change"\n- Second `change`\npublish=false';
  writeFileSync(path.join(cwd, 'CHANGELOG.md'),
    `## Unreleased\n\nLater\n\n## 1.2.3 (2026-12-18)\n\n${notes}\n\n## 1.2.2\n\nEarlier\n`);
  // Run the workflow's own Node block without invoking npm publish or gh.
  const input = workflow.match(/node --input-type=module <<'NODE'\n([\s\S]+?)\n +NODE\n/)[1];
  function prepare(version, tag = 'v' + version) {
    writeFileSync(path.join(cwd, 'package.json'), JSON.stringify({ version }));
    return spawnSync(process.execPath, ['--input-type=module'], {
      cwd, input, encoding: 'utf8',
      env: { ...process.env, GITHUB_REF_NAME: tag, GITHUB_OUTPUT: output },
    });
  }
  assert.match(prepare('1.2.3-rc.1').stderr, /Expected a stable/);
  assert.match(prepare('1.2.3', 'v1.2.4').stderr, /Expected tag/);
  assert.match(prepare('1.2.4').stderr, /Missing CHANGELOG/);
  const result = prepare('1.2.3');
  assert.equal(result.status, 0, result.stderr);
  assert.equal(readFileSync(output, 'utf8'), 'notes=' + JSON.stringify(notes) + '\n');
});

test('release publishes through npm trusted publishing and waits for optional publication', () => {
  const [prepare, publish, release] = workflow.split(/^  (?:publish|release):\n/m);
  assert.match(prepare, /fetch-depth: 0/);
  assert.match(prepare, /git merge-base --is-ancestor "\$GITHUB_SHA" origin\/main/);
  assert.match(prepare, /publish: \$\{\{ vars\.NPM_PUBLISH == 'true' \}\}/);
  assert.doesNotMatch(workflow, /NPM_TOKEN|NODE_AUTH_TOKEN/);
  assert.match(publish, /if: needs\.prepare\.outputs\.publish == 'true'/);
  assert.match(publish, /id-token: write/);
  assert.match(publish, /npm publish --provenance/);
  assert.doesNotMatch(publish, /registry-url/);
  assert.doesNotMatch(prepare + release, /id-token: write|NODE_AUTH_TOKEN/);
  assert.match(release, /needs: \[prepare, publish\]/);
  assert.match(release, /needs\.prepare\.result == 'success'/);
  assert.match(release, /needs\.publish\.result == 'success' \|\|\s+\(needs\.prepare\.outputs\.publish == 'false' && needs\.publish\.result == 'skipped'\)/);
  assert.match(release, /gh release create/);
});
