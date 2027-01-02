// What the pipelines run (CI-18, ADR 0020): the work of each pack from qa-config, the forms the two
// pipelines read it in, and the reports the quality gate then has to find.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { githubOutputs, planText } from '../ci-plan.mjs';
import { LANES } from '../lanes.mjs';
import {
  CHANGE_LANES,
  ciPlan,
  ciProblems,
  plannedReports,
  SCAN_LANE,
  WEEKLY_LANES,
} from '../lib/ci-plan.mjs';
import { REPO_ROOT } from '../lib/cli.mjs';
import { readPreviousOf } from '../quality-gate.mjs';

const root = mkdtempSync(join(tmpdir(), 'ci-plan-'));
after(() => rmSync(root, { recursive: true, force: true }));

const PACKS = {
  shop: {
    ci: { shards: 2, lanes: ['destructive', 'zap', 'a11y'], weekly: ['flake', 'lighthouse'] },
  },
  site: {},
  desk: { ci: { lanes: ['a11y', 'web-vitals'] } },
};
writeFileSync(
  join(root, 'qa-config.json'),
  JSON.stringify({ app: { environments: { ci: { packs: PACKS }, none: { packs: {} } } } }),
);

test('each pack gives its shards and lanes; one that says nothing runs its specs once', () => {
  const plan = ciPlan(PACKS);
  assert.deepEqual(plan.suite, [
    { pack: 'shop', shard: 1, total: 2 },
    { pack: 'shop', shard: 2, total: 2 },
    { pack: 'site', shard: 1, total: 1 },
    { pack: 'desk', shard: 1, total: 1 },
  ]);
  // The lane that restarts an application goes last, whatever order the configuration has.
  assert.deepEqual(plan.lane, [
    { pack: 'shop', lane: 'a11y' },
    { pack: 'desk', lane: 'a11y' },
    { pack: 'desk', lane: 'web-vitals' },
    { pack: 'shop', lane: 'destructive' },
  ]);
  assert.deepEqual([plan.zap, plan.flake, plan.lighthouse], Array(3).fill([{ pack: 'shop' }]));
  assert.deepEqual(plan.report, [
    'reports/playwright.json',
    'reports/lanes/a11y-shop.json',
    'reports/lanes/a11y-desk.json',
    'reports/lanes/web-vitals-desk.json',
    'reports/lanes/destructive-shop.json',
  ]);
});

test('an environment without packs plans nothing, in every form', () => {
  const plan = ciPlan({});
  assert.ok(Object.values(plan).every((entries) => entries.length === 0));
  assert.match(githubOutputs(plan), /^suite=\[\]\nlane=\[\]\n/);
  assert.equal(planText(plan, 'suite'), '');
  assert.throws(() => plannedReports('.', root, { QA_ENV: 'none' }), /plans no run/);
});

test('a job is listed one entry per line, and an unknown one is refused', () => {
  const plan = ciPlan(PACKS);
  assert.equal(planText(plan, 'suite'), 'shop 1/2\nshop 2/2\nsite 1/1\ndesk 1/1');
  assert.equal(planText(plan, 'zap'), 'shop');
  assert.throws(() => planText(plan, 'suites'), /no job "suites"/);
  const outputs = Object.fromEntries(
    githubOutputs(plan)
      .trim()
      .split('\n')
      .map((line) => line.split(/=(.*)/s).slice(0, 2)),
  );
  assert.deepEqual(JSON.parse(outputs.lane), plan.lane);
});

test('the reports are looked for under the folder given, and only when one is', () => {
  const env = { QA_ENV: 'ci' };
  assert.equal(plannedReports(undefined, root, env), null);
  assert.equal(plannedReports('main', root, env)[1], join('main', 'reports/lanes/a11y-shop.json'));
});

test('a lane its pack cannot run is a problem, one it can is not', () => {
  const at = 'app.environments.ci.packs.shop';
  assert.equal(ciProblems(at, 'shop', PACKS.shop).length, 3);
  const ready = {
    ...PACKS.shop,
    recovery: { command: 'restart' },
    performance: { lighthouse: { routes: ['/'] } },
  };
  assert.deepEqual(ciProblems(at, 'shop', ready, { services: { 'shop-scan': {} } }), []);
  assert.deepEqual(ciProblems(at, 'site', PACKS.site), []);
});

test('the lanes a configuration may name are the ones that exist', () => {
  const { ci } = JSON.parse(
    readFileSync(join(REPO_ROOT, 'schemas', 'qa-config.schema.json'), 'utf8'),
  ).$defs.pack.properties;
  const allowed = (list) => [...ci.properties[list].items.enum].sort();
  assert.deepEqual(allowed('lanes'), [...CHANGE_LANES, SCAN_LANE].sort());
  assert.deepEqual(allowed('weekly'), [...WEEKLY_LANES].sort());
  // `visual`, `zap`, `lighthouse` and `zap-active` have a script of their own.
  const own = ['visual', 'lighthouse', 'zap-active'];
  for (const lane of [...CHANGE_LANES, ...WEEKLY_LANES])
    assert.ok(own.includes(lane) || Object.hasOwn(LANES, lane), lane);
});

test('the command writes the outputs a workflow step reads, and refuses without their file', () => {
  const file = join(root, 'output');
  const run = (env) =>
    spawnSync(process.execPath, [join(REPO_ROOT, 'scripts', 'ci-plan.mjs'), '--github'], {
      encoding: 'utf8',
      env: { ...process.env, QA_ENV: 'ci', GITHUB_OUTPUT: '', ...env },
    });
  assert.equal(run({ GITHUB_OUTPUT: file }).status, 0);
  // One line per job, whichever packs the project configures.
  const lines = readFileSync(file, 'utf8').trim().split('\n');
  assert.ok(lines.length > 0);
  for (const line of lines)
    assert.ok(Array.isArray(JSON.parse(/^[a-z]+=(.*)$/.exec(line)[1])), line);
  const without = run({});
  assert.equal(without.status, 2);
  assert.match(without.stderr, /needs GITHUB_OUTPUT/);
});

test('the earlier reports of several packs are one comparison, and a missing one takes none away', () => {
  const folder = join(root, 'previous');
  mkdirSync(folder);
  assert.match(readPreviousOf([folder]).reason, /no report in/);
  writeFileSync(join(folder, 'web-vitals-desk.json'), '{"unavailable":"no earlier run on main"}');
  writeFileSync(join(folder, 'web-vitals-shop.json'), '{"unavailable":"no earlier run on main"}');
  assert.equal(readPreviousOf([folder]).reason, 'no earlier run on main');
});
