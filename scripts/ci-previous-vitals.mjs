#!/usr/bin/env node
/**
 * Finds what the quality gate compares a run's web vitals with (ADR 0018): the report of the web
 * vitals lane in the latest run of the CI workflow on `main` before this one.
 *
 *   npm run ci:previous-vitals [-- --out <dir>]
 *
 * It reads GitHub through `gh`, with GH_TOKEN (`actions: read` is enough), GITHUB_REPOSITORY and
 * GITHUB_RUN_NUMBER. Each pack whose plan runs the lane (`npm run ci:plan`) has a job and a report
 * of its own, written to `--out` (reports/previous) as web-vitals-<pack>.json, which
 * `npm run quality:gate -- --previous <dir>` reads.
 *
 * A run is taken only when it is this repository's own (a fork's branch may be called `main` too),
 * started from a push or on demand, and its web vitals lane passed. One whose lane failed, was
 * cancelled or never ran is passed over and named in the log.
 *
 * Whatever goes wrong (no such run, an expired artifact, GitHub not answering), the file holds
 * `{ "unavailable": "<reason>" }` instead, which the gate shows, and the exit code is 0: a
 * comparison that cannot be made never fails a run. Exit code 2 is a usage error.
 */

import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { ciPlan, COMPARED_LANE, laneReport } from './lib/ci-plan.mjs';
import { REPO_ROOT } from './lib/cli.mjs';
import { activeEnvironment } from './lib/qa-config.mjs';
import { describeExit, exitCodeOf } from './lib/spawn.mjs';

/** The runs that can be a baseline. */
export const BASELINE = {
  workflow: 'ci.yml',
  branch: 'main',
  events: ['push', 'workflow_dispatch'],
};

/** Where a pack's report of the lane is, as `.github/workflows/ci.yml` names it. */
export const laneOf = (pack) => ({
  job: `lane (${pack}, ${COMPARED_LANE})`,
  artifact: `lane-${COMPARED_LANE}-${pack}`,
  report: laneReport(COMPARED_LANE, pack),
});

/** How many runs are looked at, and how long the whole search may take. */
const MAX_RUNS = 10;
const SEARCH_MS = 120_000;
const CALL_MS = 30_000;

/** The runs of a listing that may be the baseline of run `runNumber`, the latest first. */
export function candidateRuns(runs, { repository, runNumber }) {
  return runs
    .filter(
      (run) =>
        run.head_branch === BASELINE.branch &&
        run.head_repository?.full_name === repository &&
        BASELINE.events.includes(run.event) &&
        run.run_number < runNumber,
    )
    .sort((a, b) => b.run_number - a.run_number);
}

/**
 * Find the baseline and hand its report to `io.save(run)`: `{ run }`, or `{ reason }` when there is
 * none. `io.api(path)` returns GitHub's parsed answer and throws when there is none; `io.save`
 * throws when the artifact does not hold the report.
 */
export function findPrevious({ repository, runNumber, pack }, io) {
  const { job: laneJob, artifact: name } = laneOf(pack);
  const base = `repos/${repository}/actions`;
  const listing = io.api(
    `${base}/workflows/${BASELINE.workflow}/runs?branch=${BASELINE.branch}&status=completed&per_page=50`,
  );
  const runs = candidateRuns(listing.workflow_runs ?? [], { repository, runNumber });
  if (runs.length === 0) return { reason: `no earlier run on ${BASELINE.branch}` };
  for (const run of runs.slice(0, MAX_RUNS)) {
    const { jobs = [] } = io.api(`${base}/runs/${run.id}/jobs?per_page=100`);
    const conclusion = jobs.find((job) => job.name === laneJob)?.conclusion ?? 'not run';
    if (conclusion !== 'success') {
      io.log(`run ${run.id} passed over: its web vitals lane is ${conclusion}`);
      continue;
    }
    const { artifacts = [] } = io.api(`${base}/runs/${run.id}/artifacts?name=${name}&per_page=100`);
    // An older run's artifact is gone too, or is not the last one, so the search ends here.
    if (artifacts.length === 0) return { reason: `run ${run.id} has no ${name}` };
    if (artifacts.every((artifact) => artifact.expired))
      return { reason: `the ${name} of run ${run.id} has expired` };
    io.save(run);
    return { run };
  }
  return {
    reason: `none of the last ${Math.min(runs.length, MAX_RUNS)} run(s) on ${BASELINE.branch} passed the web vitals lane`,
  };
}

/** `gh` as a function of its arguments: its output, or an error that says what it answered. */
export function ghClient({
  run = spawnSync,
  now = Date.now,
  searchMs = SEARCH_MS,
  callMs = CALL_MS,
} = {}) {
  const deadline = now() + searchMs;
  return (args) => {
    const left = deadline - now();
    if (left <= 0) throw new Error(`the search took more than ${searchMs / 1000} s`);
    const result = run('gh', args, {
      encoding: 'utf8',
      timeout: Math.min(callMs, left),
      maxBuffer: 64 * 1024 * 1024,
    });
    if (exitCodeOf(result) !== 0) {
      const said = (result.stderr ?? '').trim().split('\n')[0];
      throw new Error(`gh ${args[0]}: ${describeExit(result)}${said ? `, ${said}` : ''}`);
    }
    return result.stdout;
  };
}

/** The search over the machine: `gh` for GitHub, and the report copied to `out`. */
export function machineIo({ repository, pack, out, run = spawnSync, now = Date.now }) {
  const gh = ghClient({ run, now });
  const { artifact, report: file } = laneOf(pack);
  return {
    log: (line) => console.log(`ci-previous-vitals: ${line}`),
    api: (path) => JSON.parse(gh(['api', path])),
    save({ id }) {
      const dir = mkdtempSync(join(tmpdir(), 'previous-vitals-'));
      try {
        gh([
          ...['run', 'download', String(id), '--repo', repository],
          ...['--name', artifact, '--dir', dir],
        ]);
        const report = join(dir, file);
        if (!existsSync(report)) throw new Error(`the ${artifact} of run ${id} holds no ${file}`);
        JSON.parse(readFileSync(report, 'utf8'));
        copyFileSync(report, out);
      } finally {
        rmSync(dir, { recursive: true, force: true });
      }
    },
  };
}

/** Write the earlier run's report, or why there is none, to `out`; returns that reason or null. */
export function writePrevious(out, pack, env, ioFor = machineIo) {
  mkdirSync(dirname(out), { recursive: true });
  rmSync(out, { force: true });
  const repository = env.GITHUB_REPOSITORY;
  const runNumber = Number(env.GITHUB_RUN_NUMBER);
  let found;
  try {
    if (!repository || !Number.isInteger(runNumber) || runNumber < 1)
      throw new Error('GITHUB_REPOSITORY and GITHUB_RUN_NUMBER are not set');
    found = findPrevious({ repository, runNumber, pack }, ioFor({ repository, pack, out }));
  } catch (error) {
    found = { reason: `the previous run could not be read (${error.message})` };
  }
  if (found.run) {
    console.log(`ci-previous-vitals: run ${found.run.id} (${found.run.head_sha}), in ${out}.`);
    return null;
  }
  writeFileSync(out, `${JSON.stringify({ unavailable: found.reason }, null, 2)}\n`);
  console.log(`ci-previous-vitals: no comparison: ${found.reason}.`);
  return found.reason;
}

function main() {
  let values;
  try {
    ({ values } = parseArgs({ options: { out: { type: 'string' } } }));
  } catch (error) {
    console.error(`ci-previous-vitals: ${error.message}`);
    process.exit(2);
  }
  const out = resolve(values.out ?? join(REPO_ROOT, 'reports', 'previous'));
  const packs = ciPlan(activeEnvironment(REPO_ROOT).packs)
    .lane.filter(({ lane }) => lane === COMPARED_LANE)
    .map(({ pack }) => pack);
  if (packs.length === 0) console.log('ci-previous-vitals: no pack runs the web vitals lane.');
  for (const pack of packs)
    writePrevious(join(out, `${COMPARED_LANE}-${pack}.json`), pack, process.env);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
