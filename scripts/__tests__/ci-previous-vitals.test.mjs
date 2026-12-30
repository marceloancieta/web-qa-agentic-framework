// The search for the run the quality gate compares web vitals with (GATE-19, ADR 0018): which run
// on `main` is taken, and that a search that fails leaves its reason and never fails the job.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  candidateRuns,
  findPrevious,
  laneOf,
  machineIo,
  writePrevious,
} from '../ci-previous-vitals.mjs';

const REPOSITORY = 'owner/shop';
const LANE = laneOf('shop');
const HERE = { repository: REPOSITORY, runNumber: 50, pack: 'shop' };

const ciRun = (number, changes = {}) => ({
  id: 1000 + number,
  run_number: number,
  event: 'push',
  head_branch: 'main',
  head_sha: `sha${number}`,
  head_repository: { full_name: REPOSITORY },
  conclusion: 'success',
  ...changes,
});

/** GitHub with these runs: `lanes` and `artifacts` by run id, a passed lane and an artifact each. */
function github(runs, { lanes = {}, artifacts = {} } = {}) {
  const saved = [];
  const log = [];
  return {
    saved,
    log: (line) => log.push(line),
    lines: log,
    save: (run) => saved.push(run.id),
    api(path) {
      if (path.includes('/workflows/ci.yml/runs?')) return { workflow_runs: runs };
      const id = Number(/\/runs\/(\d+)\//.exec(path)[1]);
      if (path.includes('/jobs?')) {
        const conclusion = Object.hasOwn(lanes, id) ? lanes[id] : 'success';
        return {
          jobs: [
            // Another pack's lane, and another lane of this one, decide nothing.
            { name: 'lane (other, web-vitals)', conclusion: 'success' },
            { name: 'lane (shop, a11y)', conclusion: 'success' },
            ...(conclusion ? [{ name: LANE.job, conclusion }] : []),
          ],
        };
      }
      return { artifacts: artifacts[id] ?? [{ name: LANE.artifact, expired: false }] };
    },
  };
}

test("only this repository's earlier runs on main from a push or on demand are candidates", () => {
  const runs = [
    ciRun(40),
    ciRun(49, { event: 'workflow_dispatch' }),
    ciRun(48, { event: 'schedule' }),
    ciRun(47, { event: 'pull_request', head_repository: { full_name: 'someone/shop' } }),
    ciRun(46, { head_repository: { full_name: 'someone/shop' } }),
    ciRun(45, { event: 'pull_request' }),
    ciRun(44, { head_branch: 'feature' }),
    ciRun(43, { head_repository: null }),
    ciRun(50),
    ciRun(51),
  ];
  assert.deepEqual(
    candidateRuns(runs, HERE).map((run) => run.run_number),
    [49, 40],
  );
});

test('the latest run whose web vitals lane passed is taken; the others are passed over by name', () => {
  const lanes = { 1049: 'failure', 1048: 'cancelled', 1047: null };
  // A run cancelled after its lane passed still measured; its lane is what counts.
  const runs = [ciRun(49), ciRun(48), ciRun(47), ciRun(46, { conclusion: 'cancelled' }), ciRun(45)];
  const io = github(runs, { lanes });
  assert.equal(findPrevious(HERE, io).run.id, 1046);
  assert.deepEqual(io.saved, [1046]);
  assert.deepEqual(io.lines, [
    'run 1049 passed over: its web vitals lane is failure',
    'run 1048 passed over: its web vitals lane is cancelled',
    'run 1047 passed over: its web vitals lane is not run',
  ]);
});

test('no run, no passing lane, no artifact and an expired one each give their reason', () => {
  const reasonOf = (io) => {
    const found = findPrevious(HERE, io);
    assert.deepEqual(io.saved, []);
    return found.reason;
  };
  assert.equal(reasonOf(github([])), 'no earlier run on main');
  assert.equal(
    reasonOf(github([ciRun(49)], { lanes: { 1049: 'failure' } })),
    'none of the last 1 run(s) on main passed the web vitals lane',
  );
  assert.equal(
    reasonOf(github([ciRun(49)], { artifacts: { 1049: [] } })),
    'run 1049 has no lane-web-vitals-shop',
  );
  assert.equal(
    reasonOf(github([ciRun(49), ciRun(48)], { artifacts: { 1049: [{ expired: true }] } })),
    'the lane-web-vitals-shop of run 1049 has expired',
  );
});

const ENV = { GITHUB_REPOSITORY: REPOSITORY, GITHUB_RUN_NUMBER: '50' };
const outFile = () => join(mkdtempSync(join(tmpdir(), 'previous-out-')), 'previous', 'v.json');
const written = (out) => JSON.parse(readFileSync(out, 'utf8'));

/** A `gh` over `github(...)`, whose download writes `report` where the lane's artifact has it. */
const ghOf =
  (io, report = '{"suites":[]}') =>
  (command, args) => {
    assert.equal(command, 'gh');
    if (args[0] === 'api') return { status: 0, stdout: JSON.stringify(io.api(args[1])) };
    assert.deepEqual(args.slice(0, 7), [
      ...['run', 'download', '1049', '--repo', REPOSITORY],
      ...['--name', LANE.artifact],
    ]);
    if (report !== null) {
      const file = join(args[8], LANE.report);
      mkdirSync(dirname(file), { recursive: true });
      writeFileSync(file, report);
    }
    return { status: 0, stdout: '' };
  };

test("the lane's report is copied to the output file", () => {
  const out = outFile();
  const run = ghOf(github([ciRun(49)]));
  assert.equal(
    writePrevious(out, 'shop', ENV, (options) => machineIo({ ...options, run })),
    null,
  );
  assert.deepEqual(written(out), { suites: [] });
});

test('a search that fails leaves its reason in the file, never an earlier report', () => {
  const failing = (run, extra = {}) => {
    const out = outFile();
    mkdirSync(dirname(out), { recursive: true });
    writeFileSync(out, '{"suites":["stale"]}');
    const reason = writePrevious(out, 'shop', ENV, (options) =>
      machineIo({ ...options, run, ...extra }),
    );
    assert.deepEqual(written(out), { unavailable: reason });
    return reason;
  };
  assert.match(
    failing(() => ({ status: 1, stderr: 'HTTP 403: Resource not accessible\nmore' })),
    /^the previous run could not be read \(gh api: exit 1, HTTP 403: Resource not accessible\)$/,
  );
  assert.match(
    failing(() => ({ status: null, error: new Error('spawn gh ENOENT') })),
    /could not run: spawn gh ENOENT/,
  );
  assert.match(
    failing(() => ({ status: 0, stdout: '<html>' })),
    /could not be read/,
  );
  assert.match(failing(ghOf(github([ciRun(49)]), null)), /holds no reports/);
  assert.match(failing(ghOf(github([ciRun(49)]), '{ "suites')), /could not be read/);
  // Past its time limit the search asks nothing more.
  let clock = 0;
  const slow = ghOf(github([ciRun(49)]));
  const late = failing(
    (...call) => {
      clock += 200_000;
      return slow(...call);
    },
    { now: () => clock },
  );
  assert.match(late, /took more than 120 s/);
});

test('outside GitHub Actions the file says that there is nothing to search', () => {
  for (const env of [{}, { ...ENV, GITHUB_RUN_NUMBER: 'x' }, { GITHUB_RUN_NUMBER: '3' }]) {
    const out = outFile();
    const asked = writePrevious(out, 'shop', env, () => assert.fail('nothing is asked'));
    assert.match(asked, /GITHUB_REPOSITORY and GITHUB_RUN_NUMBER are not set/);
    assert.ok(existsSync(out));
  }
});
