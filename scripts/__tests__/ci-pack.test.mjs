// One pack's run on a CI agent (ADR 0020): what the arguments select, and the command each plan runs.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { runCommand, runPlan } from '../ci-pack.mjs';

const root = mkdtempSync(join(tmpdir(), 'ci-pack-'));
after(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(join(root, 'apps', 'shop', 'service'), { recursive: true });
writeFileSync(join(root, 'qa-config.json'), JSON.stringify({ project: { name: 'store' } }));
writeFileSync(
  join(root, 'apps', 'shop', 'service', 'compose.yml'),
  "services:\n  shop:\n    ports: ['127.0.0.1:4000:3000']\n",
);

test("the run selects the pack's projects and passes the caller's options on", () => {
  assert.deepEqual(runPlan(['--pack', 'shop', '--workers=2']), {
    pack: 'shop',
    lane: null,
    args: ['test', '--project=shop-*', '--workers=2'],
    report: null,
  });
});

test("--lane runs that lane over the pack's projects, with a report of its own", () => {
  const expected = {
    pack: 'shop',
    lane: 'a11y',
    args: ['--project=shop-*', '--workers=2'],
    report: 'reports/lanes/a11y-shop.json',
  };
  assert.deepEqual(runPlan(['--pack', 'shop', '--lane', 'a11y', '--workers=2']), expected);
  assert.deepEqual(runPlan(['--lane=a11y', '--pack=shop', '--workers=2']), expected);
});

test('a missing pack, a name that is none, or a selection after the options is refused', () => {
  assert.match(runPlan(['--workers=2']).refusal, /name the pack/);
  assert.match(runPlan(['--pack', 'shop', '--lane']).refusal, /--lane needs a name, got ""/);
  assert.match(runPlan(['--pack', '--lane', 'a11y']).refusal, /--pack needs a name/);
  assert.match(runPlan(['--pack', 'shop', '-x', '--lane=a11y']).refusal, /must come first/);
  // An option that only starts like one of them is Playwright's.
  assert.deepEqual(runPlan(['--pack', 'shop', '--lanes']).args.at(-1), '--lanes');
});

const packs = { shop: { actors: { admin: { username_env: 'SHOP_USER' } } } };
const command = (args, env = {}) => runCommand(root, runPlan(args), { env, packs });

test('the specs and the lanes run here, and a lane keeps the report the caller names', () => {
  assert.match(command(['--pack', 'shop']).args.join(' '), /cli\.js test --project=shop-\*$/);
  const lane = command(['--pack', 'shop', '--lane', 'a11y']);
  assert.match(lane.args.join(' '), /lanes\.mjs a11y --project=shop-\*$/);
  assert.equal(lane.env.QA_JSON_REPORT, 'reports/lanes/a11y-shop.json');
  const named = command(['--pack', 'shop', '--lane', 'a11y'], { QA_JSON_REPORT: 'mine.json' });
  assert.equal(named.env.QA_JSON_REPORT, 'mine.json');
});

test("an agent's workers reach the runs that leave them open, and Lighthouse has none", () => {
  const env = { QA_CI_WORKERS: '2' };
  const lane = (name) => command(['--pack', 'shop', '--lane', name], env).args;
  assert.equal(command(['--pack', 'shop'], env).args.at(-1), '--workers=2');
  assert.equal(lane('a11y').at(-1), '--workers=2');
  assert.equal(lane('visual').at(-1), '--workers=2');
  for (const name of ['destructive', 'web-vitals', 'lighthouse'])
    assert.ok(!lane(name).some((arg) => arg.startsWith('--workers')), name);
  assert.match(lane('lighthouse').join(' '), /lighthouse-lane\.mjs --pack shop$/);
});

test('the visual lane runs in the container, which reaches the application by its service', () => {
  const {
    command: program,
    args,
    env,
  } = command(['--pack', 'shop', '--lane', 'visual', '-x'], {
    SHOP_USER: 'someone',
  });
  assert.equal(program, 'docker');
  assert.equal(env.QA_SHOP_BASE_URL, 'http://shop:3000');
  assert.equal(env.QA_JSON_REPORT, 'reports/lanes/visual-shop.json');
  const run = args.slice(args.indexOf('run'));
  for (const name of ['QA_SHOP_BASE_URL', 'SHOP_USER', 'QA_JSON_REPORT'])
    assert.ok(run.includes(name));
  assert.ok(!run.some((arg) => arg.includes('someone') || arg.includes('http')), 'no value passed');
  assert.deepEqual(run.slice(-3), ['scripts/visual-lane.mjs', '--project=shop-*', '-x']);
});
