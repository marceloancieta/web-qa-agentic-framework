// No package of the lockfile runs code when it is installed unless that version was reviewed (CI-16).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { installScriptFindings, packagesWithInstallScripts } from '../lint-install-scripts.mjs';

const SCRIPT = join(import.meta.dirname, '..', 'lint-install-scripts.mjs');

/** A lockfile with install scripts in a package, a scoped nested one and an alias. */
const LOCK = {
  lockfileVersion: 3,
  packages: {
    // The project's own hooks are not a dependency's.
    '': { name: 'project', version: '0.0.0', hasInstallScript: true },
    'node_modules/native': { version: '1.0.0', hasInstallScript: true },
    'node_modules/a/node_modules/@scope/tool': { version: '2.1.0', hasInstallScript: true },
    'node_modules/alias': { name: 'real', version: '3.0.0', hasInstallScript: true },
    // Look-alikes: no mark, a mark that says no, and a name that only mentions it.
    'node_modules/plain': { version: '1.0.0' },
    'node_modules/said-no': { version: '1.0.0', hasInstallScript: false },
    'node_modules/postinstall': { version: '1.0.0', bin: { postinstall: 'x.js' } },
  },
};
const CLEAN = { packages: { 'node_modules/plain': { version: '1.0.0' } } };
const entry = (name, version) => ({ package: name, version, reason: 'builds its binding' });
const REVIEWED = [entry('native', '1.0.0'), entry('@scope/tool', '2.1.0'), entry('real', '3.0.0')];
const rulesOf = (findings) => findings.map((f) => `${f.package} ${f.rule}`);

test('the packages with an install script are found by name and version, and only those', () => {
  assert.deepEqual(packagesWithInstallScripts(LOCK), [
    '@scope/tool@2.1.0',
    'native@1.0.0',
    'real@3.0.0',
  ]);
  assert.throws(() => packagesWithInstallScripts({ dependencies: {} }), /no packages section/);
});

test('each one is a finding until that exact version is reviewed', () => {
  assert.deepEqual(rulesOf(installScriptFindings(LOCK, [])), [
    '@scope/tool@2.1.0 install-script',
    'native@1.0.0 install-script',
    'real@3.0.0 install-script',
  ]);
  assert.deepEqual(installScriptFindings(LOCK, REVIEWED), []);
  assert.deepEqual(installScriptFindings(CLEAN, []), []);
  // The next version of a reviewed package is a new review.
  const older = [entry('native', '0.9.0'), ...REVIEWED.slice(1)];
  assert.deepEqual(rulesOf(installScriptFindings(LOCK, older)), [
    'native@1.0.0 install-script',
    'native@0.9.0 stale',
  ]);
});

test('an entry without a package, an exact version or a reason is a finding and excuses nothing', () => {
  const broken = [
    { ...entry('native', '1.0.0'), reason: ' ' },
    entry('@scope/tool', '^2.1.0'),
    { version: '3.0.0', reason: 'x' },
  ];
  const rules = rulesOf(installScriptFindings(LOCK, broken));
  assert.equal(rules.filter((rule) => rule.endsWith(' malformed')).length, 3);
  assert.equal(rules.filter((rule) => rule.endsWith(' install-script')).length, 3);
  assert.deepEqual(rulesOf(installScriptFindings(CLEAN, {})), ['- malformed']);
});

test('the CLI: exit 0 for the repository, 1 with findings, 2 when the lockfile cannot be read', () => {
  const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
  const own = run();
  assert.equal(own.status, 0, own.stdout);
  const dir = mkdtempSync(join(tmpdir(), 'install-scripts-'));
  const lock = join(dir, 'package-lock.json');
  writeFileSync(lock, JSON.stringify(LOCK));
  const red = run('--lock', lock);
  assert.equal(red.status, 1);
  assert.match(red.stdout, /^native@1\.0\.0 {2}install-script /m);
  assert.equal(run('--lock', join(dir, 'missing.json')).status, 2);
});
