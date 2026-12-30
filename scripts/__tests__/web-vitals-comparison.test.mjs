// The web vitals of a run against an earlier one (GATE-19, ADR 0018): what is compared with what,
// when a growth counts, and that a comparison only ever adds a REVIEW to the quality gate.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT } from '../lib/cli.mjs';
import { compareVitals, gotWorse, vitalsCheck } from '../lib/web-vitals-comparison.mjs';
import { evaluate, readPrevious } from '../quality-gate.mjs';

const SETTINGS = {
  review_above_pct: 100,
  min_change: { lcp_ms: 400, cls: 0.07, inp_ms: 16 },
};
const BUDGET = { lcp_ms: 1500, cls: 0.1, inp_ms: 100 };

/** A measurement of the product list on desktop, with what a test changes in it. */
const measured = (medians = {}, changes = {}) => ({
  environment: 'ci',
  pack: 'shop',
  route: '/list',
  role: 'anonymous',
  project: 'shop-desktop-chromium',
  passed: true,
  medians: { lcpMs: 500, cls: 0.02, inpMs: 24, ...medians },
  budget: BUDGET,
  ...changes,
});

/** The lane's JSON report with one test per measurement, as Playwright writes it. */
function laneReport(measurements, { runId = 'run-1', named = true } = {}) {
  const attachment = ({ environment, pack, role, route, medians, budget }) => ({
    name: `web vitals ${route}`,
    contentType: 'application/json',
    body: Buffer.from(
      JSON.stringify({
        ...(named ? { environment, pack, role, route } : {}),
        device: 'desktop-chromium',
        budget,
        medians,
      }),
    ).toString('base64'),
  });
  return {
    config: { metadata: { runId } },
    stats: { startTime: '2026-01-02T00:00:00.000Z', duration: 1000 },
    suites: [
      {
        title: 'web-vitals.spec.ts',
        specs: measurements.map((m) => ({
          title: m.route,
          tags: ['web-vitals'],
          tests: [
            {
              projectName: m.project,
              status: m.passed ? 'expected' : 'unexpected',
              results: [{ attachments: [attachment(m)] }],
            },
          ],
        })),
      },
    ],
  };
}

const temp = () => mkdtempSync(join(tmpdir(), 'vitals-comparison-'));

/** The file of a report or of any text, in a folder of its own. */
function fileOf(content) {
  const file = join(temp(), 'web-vitals.json');
  writeFileSync(file, typeof content === 'string' ? content : JSON.stringify(content));
  return file;
}

test('a growth counts when it is over the share and over the smallest change, never at them', () => {
  const lcp = { sharePct: 100, minChange: 400 };
  assert.equal(gotWorse(500, 1001, lcp), true);
  assert.equal(gotWorse(500, 1000, lcp), false, 'exactly the share');
  assert.equal(gotWorse(100, 500, lcp), false, 'five times as much, but only the smallest change');
  assert.equal(gotWorse(100, 501, lcp), true);
  assert.equal(gotWorse(1000, 1900, lcp), false, 'over the smallest change, under the share');
  assert.equal(gotWorse(1000, 200, lcp), false, 'an improvement');
  const cls = { sharePct: 100, minChange: 0.07 };
  assert.equal(gotWorse(0.001, 0.002, cls), false, 'a doubled CLS near zero means nothing');
  assert.equal(gotWorse(0, 0.0616, cls), false);
  assert.equal(gotWorse(0, 0.08, cls), true, 'from zero the smallest change alone decides');
  assert.equal(gotWorse(0.01, 0.08, cls), false, '0.08 - 0.01 is 0.07, whatever the arithmetic');
});

test('a metric that got worse within its budget is a REVIEW with both values and the change', () => {
  const previous = { run: 'gh-1', measurements: [measured()] };
  assert.deepEqual(vitalsCheck([measured({ lcpMs: 1200 })], previous, SETTINGS), {
    name: 'web_vitals',
    verdict: 'REVIEW',
    detail:
      '3 metric(s) compared with run gh-1; worse by more than 100%: ' +
      '/list [shop-desktop-chromium] LCP 500 ms → 1200 ms (+140%, budget 1500 ms)',
  });
  const fromZero = vitalsCheck(
    [measured({ cls: 0.09 })],
    { run: 'gh-1', measurements: [measured({ cls: 0 })] },
    SETTINGS,
  );
  assert.equal(fromZero.verdict, 'REVIEW');
  assert.match(fromZero.detail, /CLS 0 → 0\.09 \(from 0, budget 0\.1\)/);
});

test('noise and an improvement pass', () => {
  const previous = { run: 'gh-1', measurements: [measured({ lcpMs: 800, inpMs: 40 })] };
  for (const medians of [
    { lcpMs: 1100, inpMs: 48 },
    { lcpMs: 200, cls: 0, inpMs: 16 },
  ]) {
    const check = vitalsCheck([measured(medians)], previous, SETTINGS);
    assert.equal(check.verdict, 'PASS', check.detail);
  }
});

test('only the same environment, pack, route, role and device project are compared', () => {
  const now = measured({ lcpMs: 1400 });
  for (const [field, value] of [
    ['environment', 'local'],
    ['pack', 'other'],
    ['route', '/login'],
    ['role', 'customer'],
    ['project', 'shop-mobile-chrome'],
    ['session', 'simulated'],
  ]) {
    const result = compareVitals([now], [measured({}, { [field]: value })], SETTINGS);
    assert.equal(result.compared, 0, field);
    assert.deepEqual(result.worse, [], field);
    assert.equal(result.fresh.length, 1, field);
    assert.equal(result.gone.length, 1, field);
  }
});

test('a new route or metric is reported as new, and one that is gone is named', () => {
  const check = vitalsCheck(
    [measured(), measured({ lcpMs: 1490 }, { route: '/new' })],
    { run: 'gh-1', measurements: [measured({ inpMs: null }), measured({}, { route: '/old' })] },
    SETTINGS,
  );
  assert.equal(check.verdict, 'PASS');
  assert.match(check.detail, /^2 metric\(s\) compared/);
  assert.match(
    check.detail,
    /new, not compared: \/list \[shop-desktop-chromium\] INP, \/new \[shop-desktop-chromium\]/,
  );
  assert.match(check.detail, /no longer measured: \/old \[shop-desktop-chromium\]/);
});

test('a previous measurement whose test failed is no baseline, nor is one made twice', () => {
  const now = [measured({ lcpMs: 1400 })];
  const failed = vitalsCheck(
    now,
    { run: 'gh-1', measurements: [measured({}, { passed: false })] },
    SETTINGS,
  );
  assert.equal(failed.verdict, 'SKIPPED');
  assert.match(failed.detail, /its test failed in the previous run/);
  const twice = vitalsCheck(now, { run: 'gh-1', measurements: [measured(), measured()] }, SETTINGS);
  assert.equal(twice.verdict, 'SKIPPED');
  assert.match(twice.detail, /measured more than once in a run/);
});

const GATE = { pass_rate: { fail_below_pct: 90 }, web_vitals: SETTINGS };
const judge = (now, previous, gate = GATE) => evaluate(laneReport(now), gate, '.', { previous });

test('the comparison adds a REVIEW, never a FAIL, and never softens one', () => {
  const previous = { run: 'gh-1', measurements: [measured()] };
  assert.equal(judge([measured({ lcpMs: 1499 })], previous).overall, 'REVIEW');
  // Over its budget: the test failed, as it does without a comparison, and that decides.
  const over = judge([measured({ lcpMs: 1600 }, { passed: false })], previous);
  assert.equal(over.overall, 'FAIL');
  assert.deepEqual(
    over.checks.map(({ name, verdict }) => [name, verdict]),
    [
      ['pass_rate', 'FAIL'],
      ['web_vitals', 'REVIEW'],
    ],
  );
  assert.match(over.checks[1].detail, /over its budget of 1500 ms/);
  // Faster than before and still over the budget: the comparison changes nothing.
  const slowBefore = { run: 'gh-1', measurements: [measured({ lcpMs: 9000 })] };
  assert.equal(judge([measured({ lcpMs: 1600 }, { passed: false })], slowBefore).overall, 'FAIL');
});

test('without the setting the gate judges as before, whatever --previous gives', () => {
  const previous = { run: 'gh-1', measurements: [measured()] };
  const result = judge([measured({ lcpMs: 1499 })], previous, {
    pass_rate: { fail_below_pct: 90 },
  });
  assert.deepEqual(
    result.checks.map((check) => check.name),
    ['pass_rate'],
  );
  assert.equal(result.overall, 'PASS');
});

test('a previous file that gives nothing to compare with says why and changes no verdict', () => {
  const absent = join(temp(), 'absent.json');
  for (const [file, reason] of [
    [absent, /no file at .*absent\.json/],
    [fileOf('{ "suites": ['), /cannot read .*web-vitals\.json/],
    [fileOf('null'), /is not a Playwright JSON report/],
    [fileOf({ files: {} }), /is not a Playwright JSON report/],
    [fileOf({ suites: [null] }), /cannot read/],
    [fileOf({ suites: [] }), /holds no web vitals measurement/],
    [fileOf({ unavailable: 'no earlier run on main' }), /^no earlier run on main$/],
    [fileOf(laneReport([measured()], { runId: 'run-0', named: false })), /older format/],
    [fileOf(laneReport([measured()], { runId: 'run-1' })), /this same run, run-1/],
  ]) {
    const previous = readPrevious(file, ['run-1']);
    assert.match(previous.reason, reason);
    const result = judge([measured({ lcpMs: 1499 })], previous);
    assert.equal(result.overall, 'PASS');
    assert.equal(result.checks[1].verdict, 'SKIPPED');
    assert.match(result.checks[1].detail, /^no comparison: /);
  }
  const other = { run: 'gh-1', measurements: [measured({}, { environment: 'local' })] };
  assert.match(
    judge([measured()], other).checks[1].detail,
    /previous run measured environment local, this one ci/,
  );
  assert.match(judge([measured()], undefined).checks[1].detail, /no earlier run given/);
  assert.equal(
    evaluate({ suites: [] }, GATE).checks[1].detail,
    'no web vitals measurement in the run',
  );
});

/** Run the gate's command line over a current and a previous report. */
function runGate({ now, previous, gate = GATE }) {
  const root = temp();
  writeFileSync(join(root, 'qa-config.json'), JSON.stringify({ quality_gate: gate }));
  const env = { ...process.env };
  delete env.QA_RUN_ID;
  const summary = join(root, 'gate.md');
  const result = spawnSync(
    process.execPath,
    [
      join(REPO_ROOT, 'scripts', 'quality-gate.mjs'),
      ...['--root', root, '--summary', summary],
      ...['--report', fileOf(laneReport(now, { runId: 'run-2' })), '--previous', previous],
    ],
    { encoding: 'utf8', env },
  );
  return { ...result, summary: result.status === null ? '' : readFileSync(summary, 'utf8') };
}

test('--previous: the command shows both values, and its exit code stays the verdict of the run', () => {
  const previous = fileOf(laneReport([measured()]));
  const worse = runGate({ now: [measured({ inpMs: 80 })], previous });
  assert.equal(worse.status, 0, worse.stderr);
  assert.match(worse.stdout, /web_vitals +REVIEW +3 metric\(s\) compared with run run-1/);
  assert.match(worse.summary, /^# Quality gate: REVIEW/);
  assert.match(worse.summary, /INP 24 ms → 80 ms \(\+233%, budget 100 ms\)/);

  const missing = runGate({ now: [measured()], previous: join(temp(), 'absent.json') });
  assert.equal(missing.status, 0, missing.stderr);
  assert.match(missing.stdout, /web_vitals +SKIPPED no comparison: no file at/);
  assert.match(missing.stdout, /quality-gate: PASS/);

  const failed = runGate({ now: [measured({ lcpMs: 1600 }, { passed: false })], previous });
  assert.equal(failed.status, 1);

  const unset = runGate({
    now: [measured({ inpMs: 80 })],
    previous,
    gate: { pass_rate: { fail_below_pct: 90 } },
  });
  assert.equal(unset.status, 0, unset.stderr);
  assert.match(unset.stdout, /--previous is not read/);
  assert.match(unset.stdout, /quality-gate: PASS/);
});
