import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import {
  CATEGORIES,
  classify,
  hookAt,
  triage,
  triageMarkdown,
  unexpectedTests,
} from '../triage.mjs';

const SCRIPT = join(import.meta.dirname, '..', 'triage.mjs');
const run = (...args) => spawnSync(process.execPath, [SCRIPT, ...args], { encoding: 'utf8' });

const failure = (message, extra = {}) => ({
  status: 'failed',
  errors: [{ message, ...extra }],
  attachments: [],
});

/** A test as `unexpectedTests` returns it. */
const shape = ({
  results,
  project = 'shop-desktop-chromium',
  expectedStatus = 'passed',
  ...rest
}) => ({
  file: 'apps/shop/specs/cart/cart.spec.ts',
  title: 'TC-CART-01 a case @regression',
  tags: ['@regression'],
  project,
  status: 'unexpected',
  expectedStatus,
  annotations: [],
  results,
  ...rest,
});

const category = (test) => {
  const { category: c, rule } = classify(shape(test));
  return `${c}/${rule}`;
};

const axe = (fresh) => ({
  name: 'axe /#/basket',
  contentType: 'application/json',
  body: Buffer.from(JSON.stringify({ comparison: { new: fresh, known: [] } })).toString('base64'),
});

test('environment: a preflight project, a connection error, a page that never loaded', () => {
  assert.equal(
    category({ project: 'preflight-shop', results: [failure('expect(received).toBe(expected)')] }),
    'environment/preflight-failed',
  );
  assert.equal(
    category({ results: [failure('apiRequestContext.get: connect ECONNREFUSED 127.0.0.1:3000')] }),
    'environment/connection',
  );
  assert.equal(
    category({ results: [failure('page.goto: net::ERR_CONNECTION_REFUSED at http://x/')] }),
    'environment/page-never-loaded',
  );
  assert.equal(
    category({ results: [failure('page.goto: NS_ERROR_NET_EMPTY_RESPONSE\nCall log:')] }),
    'environment/page-never-loaded',
  );
});

test('test error: several elements, a locator never found, a fixture or a hook', () => {
  assert.equal(
    category({
      results: [failure("Error: strict mode violation: getByRole('row') resolved to 2 elements")],
    }),
    'test-error/strict-mode',
  );
  assert.equal(
    category({
      results: [
        failure(
          "locator.click: Timeout 10000ms exceeded.\nCall log:\n  - waiting for getByRole('button')",
        ),
      ],
    }),
    'test-error/locator-never-found',
  );
  assert.equal(
    category({
      results: [failure('Fixture "customer" timeout of 30000ms exceeded during setup.')],
    }),
    'test-error/fixture-or-hook',
  );
  assert.equal(
    category({ results: [failure('"beforeEach" hook timeout of 30000ms exceeded.')] }),
    'test-error/fixture-or-hook',
  );
  const inFixture = failure('Error: the API refused the account', {
    location: { file: 'C:\\repo\\apps\\shop\\fixtures.ts', line: 40, column: 3 },
  });
  assert.equal(category({ results: [inFixture] }), 'test-error/fixture-or-hook');
  const inCoreFixture = failure('Error: no session', {
    location: { file: '/repo/fixtures/index.ts', line: 9, column: 1 },
  });
  assert.equal(category({ results: [inCoreFixture] }), 'test-error/fixture-or-hook');
});

test("a core check's report is read before the fixture rule; any other error there is a fixture's", () => {
  const location = { file: '/repo/fixtures/index.ts', line: 9, column: 1 };
  const health = failure(
    'Error: The page health guard found 1 problem(s):\n  console-error: strict mode violation, ECONNREFUSED',
    { location },
  );
  // What the page logged is quoted, not read as an error of the run.
  assert.equal(category({ results: [health] }), 'defect-candidate/page-health');
  assert.equal(
    classify(shape({ results: [health] })).why,
    'console-error',
    'the kinds the report lists',
  );
  const both = { ...health, errors: [{ message: 'connect ECONNREFUSED ::1' }, ...health.errors] };
  assert.equal(category({ results: [both] }), 'environment/connection');
  const screenshot = failure('Error: expect(page).toHaveScreenshot(expected) failed', { location });
  assert.equal(category({ results: [screenshot] }), 'visual/screenshot-differs');
  // The findings are attached, and the fixture that broke is what failed the case.
  const broken = {
    ...failure('Error: The anonymous actor has no account.', { location }),
    attachments: [axe([{ id: 'color-contrast' }]), { name: 'page-health', body: 'W10=' }],
  };
  assert.equal(category({ results: [broken] }), 'test-error/fixture-or-hook');
});

test('a known gap that passes, and an expected failure that passes with no gap', () => {
  const passed = [{ status: 'passed', errors: [], attachments: [] }];
  assert.equal(
    category({
      expectedStatus: 'failed',
      annotations: [{ type: 'issue', description: 'LOCAL-12' }, { type: 'fail' }],
      results: passed,
    }),
    'known-gap-passes/known-gap-passes',
  );
  assert.equal(
    category({ expectedStatus: 'failed', annotations: [{ type: 'fail' }], results: passed }),
    'test-error/expected-failure-passed',
  );
});

test('visual, accessibility, then a failed assertion', () => {
  assert.equal(
    category({
      results: [failure('Error: expect(page).toHaveScreenshot(expected) failed\n 120 pixels')],
    }),
    'visual/screenshot-differs',
  );
  const diff = {
    ...failure('Error: something'),
    attachments: [{ name: 'basket-diff.png', path: '/x/basket-diff.png' }],
  };
  assert.equal(category({ results: [diff] }), 'visual/screenshot-differs');
  const scan = {
    ...failure('Error: new accessibility violations'),
    attachments: [axe([{ id: 'color-contrast' }])],
  };
  assert.equal(category({ results: [scan] }), 'accessibility/new-violations');
  // An axe scan with nothing new does not make the failure an accessibility one.
  const quiet = {
    ...failure('Error: expect(locator).toBeVisible() failed\nError: element(s) not found'),
    attachments: [axe([])],
  };
  assert.equal(category({ results: [quiet] }), 'defect-candidate/assertion-failed');
});

test('defect candidate: an assertion of the case failed on a page that loaded', () => {
  for (const message of [
    "Error: expect(locator).toBeVisible() failed\n\nLocator: getByRole('alert')\nError: element(s) not found",
    'Error: the API refuses another basket\n\nexpect(received).toBe(expected) // Object.is equality',
    'Error: expect.soft(locator).not.toHaveText(expected) failed',
    // page.goto worked: the URL it landed on is the case's claim.
    'Error: expect(page).toHaveURL(expected) failed\nExpected: /basket/',
  ]) {
    assert.equal(
      category({ results: [failure(message)] }),
      'defect-candidate/assertion-failed',
      message,
    );
  }
});

test('undetermined: a timeout with nothing else, or no error at all', () => {
  assert.equal(
    category({ results: [failure('Test timeout of 30000ms exceeded.')] }),
    'undetermined/no-rule',
  );
  assert.equal(
    category({ results: [{ status: 'interrupted', errors: [], attachments: [] }] }),
    'undetermined/no-rule',
  );
});

test('terminal colours do not hide a rule', () => {
  assert.equal(
    category({ results: [failure('\u001b[31mlocator.fill: Timeout 5000ms exceeded.\u001b[39m')] }),
    'test-error/locator-never-found',
  );
});

/** A one-spec Playwright JSON report with the given tests. */
const report = (tests) => ({
  suites: [
    {
      title: 'apps/shop/specs/cart/cart.spec.ts',
      specs: tests.map(({ title, tests: t }) => ({
        title,
        file: 'apps/shop/specs/cart/cart.spec.ts',
        tags: ['regression'],
        tests: t,
      })),
    },
  ],
});

const pwTest = (status, results, extra = {}) => ({
  projectName: 'shop-desktop-chromium',
  status,
  expectedStatus: 'passed',
  annotations: [],
  results,
  ...extra,
});

const sample = report([
  { title: 'TC-CART-01 passes @regression', tests: [pwTest('expected', [{ status: 'passed' }])] },
  { title: 'TC-CART-02 skipped @regression', tests: [pwTest('skipped', [{ status: 'skipped' }])] },
  {
    title: 'TC-CART-03 flaky | piped @regression',
    tests: [
      pwTest('flaky', [
        failure('read ECONNRESET'),
        { status: 'passed', errors: [], attachments: [] },
      ]),
    ],
  },
  {
    title: 'TC-CART-04 fails @regression',
    tests: [
      pwTest('unexpected', [
        {
          ...failure('Error: expect(locator).toHaveText(expected) failed', {
            location: { file: '/repo/apps/shop/specs/cart/cart.spec.ts', line: 12, column: 5 },
          }),
          attachments: [
            { name: 'trace', path: '/repo/test-results/a/trace.zip' },
            { name: 'Allure Metadata (metadata)', path: '/repo/x.json' },
          ],
        },
      ]),
    ],
  },
  {
    title: 'a harness smoke with no id',
    tests: [pwTest('unexpected', [failure('Test timeout of 1ms exceeded.')])],
  },
]);

test('only failed, flaky and unexpectedly passing tests are triaged', () => {
  assert.deepEqual(
    unexpectedTests(sample).map((t) => t.title.slice(0, 10)),
    ['TC-CART-03', 'TC-CART-04', 'a harness '],
  );
});

test('an entry names the case, its registry row, the rule, the error and the evidence', () => {
  const registries = [
    {
      pack: 'shop',
      file: 'apps/shop/registry/cart.md',
      cases: [{ id: 'TC-CART-04', line: 30, status: 'published' }],
    },
  ];
  const { counts, entries } = triage([sample], { root: '/repo', registries });
  assert.deepEqual(
    entries.map((e) => [e.case, e.category, e.status]),
    [
      ['TC-CART-03', 'environment', 'flaky'],
      ['TC-CART-04', 'defect-candidate', 'unexpected'],
      [null, 'undetermined', 'unexpected'],
    ],
  );
  assert.equal(counts.environment, 1);
  assert.deepEqual(Object.keys(counts), CATEGORIES);
  const four = entries[1];
  assert.deepEqual(four.row, { registry: 'apps/shop/registry/cart.md:30', status: 'published' });
  assert.deepEqual(four.error, {
    message: 'Error: expect(locator).toHaveText(expected) failed',
    at: 'apps/shop/specs/cart/cart.spec.ts:12',
  });
  assert.deepEqual(four.evidence, [{ name: 'trace', path: 'test-results/a/trace.zip' }]);
  assert.equal(entries[0].row, null, 'a case the registries do not hold has no row');
  assert.equal(entries[0].attempts, 2);
});

test('the Markdown lists each category with entries and escapes table cells', () => {
  const markdown = triageMarkdown(triage([sample], { root: '/repo', registries: [] }));
  assert.match(markdown, /^# Triage: 3 case\(s\) to explain/);
  assert.match(markdown, /\| environment \| 1 \|/);
  assert.match(markdown, /## environment\n/);
  assert.doesNotMatch(markdown, /## visual\n/);
  assert.match(
    markdown,
    /TC-CART-03 \(flaky\) \| shop-desktop-chromium \| connection \| ECONNRESET/,
  );
});

test('the CLI writes triage.json and triage.md and exits 0; 1 with no report, 2 unreadable', () => {
  const dir = mkdtempSync(join(tmpdir(), 'triage-'));
  const file = join(dir, 'playwright.json');
  writeFileSync(file, JSON.stringify(sample));
  const ok = run('--report', file, '--out', dir, '--root', dir);
  assert.equal(ok.status, 0, ok.stderr);
  assert.match(ok.stdout, /triage: 3 case\(s\): environment 1, defect-candidate 1, undetermined 1/);
  assert.equal(JSON.parse(readFileSync(join(dir, 'triage.json'), 'utf8')).entries.length, 3);
  assert.match(readFileSync(join(dir, 'triage.md'), 'utf8'), /# Triage/);

  assert.equal(run('--report', join(dir, 'missing.json'), '--out', dir).status, 1);
  const broken = join(dir, 'broken.json');
  writeFileSync(broken, '{ not json');
  assert.equal(run('--report', broken, '--out', dir).status, 2);
  assert.equal(run('--no-such-option').status, 2);
});

test('a backslash in a cell is escaped before the pipe, so the table keeps its columns', () => {
  const entry = {
    case: 'TC-CART-09',
    title: 'TC-CART-09',
    project: 'p',
    status: 'unexpected',
    category: 'undetermined',
    rule: 'no-rule',
    why: 'C:\\path\\| end',
    row: null,
    evidence: [],
  };
  const markdown = triageMarkdown({
    counts: Object.fromEntries(CATEGORIES.map((c) => [c, c === 'undetermined' ? 1 : 0])),
    entries: [entry],
  });
  assert.match(markdown, /\| C:\\\\path\\\\\\| end \|/);
});

test('hookAt finds the hook whose callback holds a line of the spec', () => {
  const dir = mkdtempSync(join(tmpdir(), 'triage-hook-'));
  const spec = [
    "import { test } from '@playwright/test';",
    'test.beforeEach(async () => {',
    "  throw new Error('no data');",
    '});',
    "test('TC-X-01 a case', async () => {",
    "  throw new Error('a body');",
    '});',
    'test.describe(() => {',
    '  test.afterAll(() => {',
    "    throw new Error('cleanup');",
    '  });',
    '});',
  ].join('\n');
  writeFileSync(join(dir, 'a.spec.ts'), spec);
  assert.equal(hookAt('a.spec.ts', 3, dir), 'beforeEach');
  assert.equal(hookAt('a.spec.ts', 6, dir), null, 'a test body is not a hook');
  assert.equal(hookAt(join(dir, 'a.spec.ts'), 10, '/elsewhere'), 'afterAll');
  assert.equal(hookAt('missing.spec.ts', 3, dir), null);
  const hookError = failure('Error: no data', {
    location: { file: 'a.spec.ts', line: 3, column: 9 },
  });
  assert.equal(classify(shape({ results: [hookError] }), { root: dir }).rule, 'fixture-or-hook');
});
