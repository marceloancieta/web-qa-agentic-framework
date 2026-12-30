import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { REPO_ROOT } from '../lib/cli.mjs';
import { compareWithMarkers } from '../lib/lint.mjs';
import { FIXTURES, lintFile, lintHarness, RULES } from '../lint-harness.mjs';

const SCRIPT = join(import.meta.dirname, '..', 'lint-harness.mjs');
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });
const rules = (findings) => findings.map((f) => f.rule);

test('self-test: the fixture tree yields exactly its marked findings, for every rule', () => {
  const findings = lintHarness(FIXTURES);
  assert.deepEqual(compareWithMarkers(FIXTURES, findings), { missed: [], unexpected: [] });
  assert.deepEqual([...new Set(rules(findings))].sort(), [...RULES].sort());
  const selfTest = run('--self-test');
  assert.equal(selfTest.status, 0, selfTest.stdout);
});

test('the repository has no findings', () => {
  assert.deepEqual(lintHarness(REPO_ROOT), []);
});

test('each rule keeps to its layers', () => {
  const css = "export const x = (page) => page.locator('.card');\n";
  assert.deepEqual(rules(lintFile(css, 'apps/shop/pages/a.ts')), ['css-without-reason']);
  assert.deepEqual(rules(lintFile(css, 'apps/shop/flows/a.ts')), ['css-without-reason']);
  assert.deepEqual(lintFile(css, 'apps/shop/mocks/a.ts'), [], 'mocks do not locate for specs');
  assert.deepEqual(lintFile(css, 'helpers/a.ts'), [], 'the core is not a pack layer');

  const wait = 'export const w = (page) => page.waitForTimeout(100);\n';
  assert.deepEqual(rules(lintFile(wait, 'apps/shop/specs/a.spec.ts')), ['fixed-wait']);
  assert.deepEqual(lintFile(wait, 'apps/shop/mocks/a.ts'), []);

  const untagged = "test('no layer', async () => {});\n";
  assert.deepEqual(rules(lintFile(untagged, 'apps/shop/specs/a.spec.ts')), ['layer-tag']);
  assert.deepEqual(lintFile(untagged, 'apps/shop/specs/helpers.ts'), [], 'not a spec file');
});

test('a navigation is known by what the pack declares, not by the name of a method', () => {
  const spec = (receiver) =>
    `const x = new ${receiver}(page);\nexport const f = () => expect(async () => { await x.open(); }).toPass();\n`;
  const known = new Set(['CatalogPage.open']);
  const file = 'apps/shop/pages/a.ts';
  assert.deepEqual(rules(lintFile(spec('CatalogPage'), file, known)), ['repeated-navigation']);
  assert.deepEqual(lintFile(spec('Menu'), file, known), []);
  assert.deepEqual(lintFile(spec('CatalogPage'), 'apps/shop/mocks/a.ts', known), []);
});

test('a // inside a string or a pattern is not a reason', () => {
  const use = (list, comment = '') =>
    `test.use({ pageHealth: { allowRequests: [${list}] } });${comment}\n`;
  const file = 'apps/shop/specs/a.spec.ts';
  assert.deepEqual(rules(lintFile(use("'https://shop.test/x'"), file)), ['wide-allowance']);
  assert.deepEqual(rules(lintFile(use('/api\\//'), file)), ['wide-allowance']);
  assert.deepEqual(lintFile(use('/api/', ' // LOCAL-3'), file), []);
});

test('the claims a title makes, and what only looks like one', () => {
  const claims = (title) =>
    rules(
      lintFile(
        `// a reason\ntest.use({ pageHealth: { allowConsole: [/x/] } });\ntest('${title} @smoke', async () => {});\n`,
        'apps/shop/specs/a.spec.ts',
      ),
    ).includes('allowance-hides-claim');
  for (const title of [
    'loads without a console error',
    'loads with no failed request or console errors',
    'loads with no broken image, failed request, console error or uncaught exception',
    'leaves no errors in the console',
  ])
    assert.equal(claims(title), true, title);
  for (const title of [
    'shows a console error to the developer',
    'without a session a console error names the login',
    'loads without a failed request',
  ])
    assert.equal(claims(title), false, title);
});

test('--root lints another tree and exits 1 on findings', () => {
  assert.equal(run('--root', FIXTURES).status, 1);
});
