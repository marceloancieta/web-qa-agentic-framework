// A gate that judged nothing never passes (GATE-37): no thresholds, or every check skipped. What each
// check does with its data is tested in container-lanes, mutation and web-vitals-comparison.
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { configErrors, configWarnings } from '../config-check.mjs';
import { REPO_ROOT } from '../lib/cli.mjs';
import { gateChecks, STARTER_GATE } from '../lib/qa-config.mjs';
import { evaluate } from '../quality-gate.mjs';
import { configAdvice, planOptions } from '../scaffold-app.mjs';

const example = () => JSON.parse(readFileSync(join(REPO_ROOT, 'qa-config.example.json'), 'utf8'));
const script = (name) => join(REPO_ROOT, 'scripts', name);

/** A root whose qa-config.json is `config`, with a run report of `passed` and `failed` cases. */
function rootWith(config, { passed = 0, failed = 0 } = {}) {
  const root = mkdtempSync(join(tmpdir(), 'quality-gate-'));
  writeFileSync(join(root, 'qa-config.json'), JSON.stringify(config));
  const spec = (status) => (_, index) => ({
    title: `TC-X-${index} ${status}`,
    tests: [{ projectName: 'x', status, results: [{ attachments: [] }] }],
  });
  const specs = [
    ...Array.from({ length: passed }, spec('expected')),
    ...Array.from({ length: failed }, spec('unexpected')),
  ];
  writeFileSync(
    join(root, 'report.json'),
    JSON.stringify({ suites: [{ title: 'x.spec.ts', specs }] }),
  );
  return root;
}

function gate(root) {
  const env = { ...process.env };
  delete env.QA_RUN_ID;
  const summary = join(root, 'gate.md');
  const args = ['--root', root, '--report', join(root, 'report.json'), '--summary', summary];
  return spawnSync(process.execPath, [script('quality-gate.mjs'), ...args], {
    encoding: 'utf8',
    env,
  });
}

test('without thresholds the gate exits 2 and names the key, whatever the run did', () => {
  for (const config of [{}, { quality_gate: {} }]) {
    for (const run of [{ passed: 3 }, { failed: 17 }]) {
      const result = gate(rootWith(config, run));
      assert.equal(result.status, 2, result.stdout);
      assert.match(
        result.stderr,
        /qa-config\.json has no thresholds.*add `quality_gate`.*quality_gate\.pass_rate/,
      );
      assert.doesNotMatch(result.stdout, /PASS/);
    }
  }
});

test('a gate whose checks were all skipped says so, is not a PASS and exits 1', () => {
  // Only a mutation threshold, and a run without a mutation report: nothing to judge.
  const root = rootWith({ quality_gate: { mutation: { fail_below_pct: 65 } } }, { failed: 17 });
  const result = gate(root);
  assert.equal(result.status, 1);
  assert.match(result.stdout, /quality-gate: mutation +SKIPPED/);
  assert.match(result.stdout, /quality-gate: SKIPPED/);
  assert.match(result.stderr, /every check was skipped, so nothing was judged: not a PASS/);
  assert.match(readFileSync(join(root, 'gate.md'), 'utf8'), /^# Quality gate: SKIPPED/);
  // A run in which no case ran leaves every check of the starting thresholds without data.
  assert.equal(gate(rootWith({ quality_gate: STARTER_GATE })).status, 1);
});

test('one check that judged is enough: the others may be skipped', () => {
  const passing = gate(rootWith({ quality_gate: STARTER_GATE }, { passed: 3 }));
  assert.equal(passing.status, 0, passing.stderr);
  assert.match(passing.stdout, /visual +SKIPPED/);
  assert.match(passing.stdout, /quality-gate: PASS/);
  const failing = gate(rootWith({ quality_gate: STARTER_GATE }, { passed: 3, failed: 17 }));
  assert.equal(failing.status, 1);
  assert.match(failing.stdout, /quality-gate: FAIL/);
  assert.equal(evaluate({ suites: [] }, STARTER_GATE).overall, 'SKIPPED');
});

test('config:check warns about a configuration without thresholds, and still accepts it', () => {
  const config = example();
  assert.deepEqual(configWarnings(config), []);
  delete config.quality_gate;
  assert.deepEqual(configErrors(config), []);
  assert.match(configWarnings(config).join('\n'), /quality_gate has no thresholds/);
  assert.equal(configWarnings({ ...config, quality_gate: {} }).length, 1);

  const check = (content) =>
    spawnSync(
      process.execPath,
      [script('config-check.mjs'), join(rootWith(content), 'qa-config.json')],
      { encoding: 'utf8' },
    );
  const warned = check(config);
  assert.equal(warned.status, 0, warned.stderr);
  assert.match(warned.stderr, /config-check: warning: .*quality_gate has no thresholds/);
  assert.equal(check(example()).stderr, '');
});

test('scaffold:app hands out valid thresholds when the configuration has none, and only then', () => {
  const plan = planOptions({ name: 'book-store', 'base-url': 'http://localhost:8080' });
  const without = example();
  delete without.quality_gate;
  const advice = configAdvice(plan, rootWith(without));
  assert.match(advice, /"book-store"/);
  assert.match(advice, /qa-config\.json has no quality gate thresholds/);
  const printed = JSON.parse(advice.slice(advice.indexOf('{\n  "quality_gate"')));
  assert.deepEqual(printed, { quality_gate: STARTER_GATE });
  assert.deepEqual(configErrors({ ...without, ...printed }), []);
  assert.doesNotMatch(configAdvice(plan, rootWith(example())), /quality_gate/);
});

test('a generated project starts with thresholds: the example it ships holds the starting ones', () => {
  // create-package.test.mjs checks that the package ships qa-config.example.json.
  const { quality_gate: shipped } = example();
  for (const [name, thresholds] of Object.entries(STARTER_GATE))
    assert.deepEqual(shipped[name], thresholds, name);
  assert.ok(gateChecks(example()).length >= Object.keys(STARTER_GATE).length);
});
