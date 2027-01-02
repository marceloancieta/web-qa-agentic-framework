#!/usr/bin/env node
/**
 * The runs kept in `allure-results/`. Nothing empties that folder, so the results of every run stay
 * beside the last one: a report of the whole folder shows old results as retries of the new ones.
 *
 *   node scripts/run-results.mjs report [--run <id> | --all]   the Allure report of the latest run,
 *                                                              of a named one, or of all of them
 *                                                              (`npm run report:html`)
 *   node scripts/run-results.mjs list                          the runs kept, newest first
 *   node scripts/run-results.mjs clean [--keep <n>] [--write]  the runs older than the newest <n>
 *                                                              (default 1): says what it would
 *                                                              remove, and removes it with --write
 *
 *   Any of them takes `--results <dir>` (default allure-results) and `--output <dir>` (default
 *   reports/allure-report).
 *
 * A run is the results that share a `run` label (QA_RUN_ID): the shards and the lanes of one run are
 * one run here too. Results without the label, which older versions wrote, are told apart by the
 * idle time between them, and named after the moment they started.
 *
 * `clean` never removes the latest run, whatever `--keep` says, nor one that wrote a result in the
 * last ten minutes, which may still be going. With a run go its attachments, those no other result
 * names, and the built report when it shows that run. An attachment no result names goes too, once
 * it is older than ten minutes.
 *
 * Exit codes: 0 done; 1 there is no result, no such run, or the report could not be built; 2 usage.
 */

import { spawnSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { readTextIfExists, REPO_ROOT } from './lib/cli.mjs';
import { groupRuns, readResultFiles, RUN_GAP_MINUTES } from './lib/results.mjs';
import { exitCodeOf } from './lib/spawn.mjs';

const ACTIVE_MS = RUN_GAP_MINUTES * 60_000;
/** Inside a built report: the run it shows, so a report of a removed run does not stay behind. */
export const RUN_MARK = 'web-qa-run.json';

const runLabel = (result) => result.labels?.find(({ name }) => name === 'run')?.value;

/** The attachments a result names, in its steps too. */
export function attachmentsOf(result) {
  return [
    ...(result.attachments ?? []).map(({ source }) => source).filter(Boolean),
    ...(result.steps ?? []).flatMap(attachmentsOf),
  ];
}

/** The runs of these results, newest first: `{ id, results, start, stop }`. */
export function runsOf(results) {
  const labelled = new Map();
  for (const result of results.filter(runLabel))
    labelled.set(runLabel(result), [...(labelled.get(runLabel(result)) ?? []), result]);
  const groups = [
    ...labelled,
    ...groupRuns(results.filter((result) => !runLabel(result))).map((group) => [null, group]),
  ];
  return groups
    .map(([id, group]) => {
      const start = group.reduce((least, r) => Math.min(least, r.start ?? 0), Infinity);
      const stop = group.reduce((most, r) => Math.max(most, r.stop ?? r.start ?? 0), 0);
      return { id: id ?? `at-${stamp(start)}`, results: group, start, stop };
    })
    .sort((a, b) => b.start - a.start);
}

const stamp = (time) => new Date(time).toISOString().slice(0, 19).replace(/:/g, '-');

/** How many results of each status, such as `passed 12, failed 1`. */
export function statusLine(results) {
  const counts = {};
  for (const { status = 'unknown' } of results) counts[status] = (counts[status] ?? 0) + 1;
  return Object.entries(counts)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([status, count]) => `${status} ${count}`)
    .join(', ');
}

/** The files of the folder that belong to no run: the categories or the environment of a report. */
const sharedFiles = (names) =>
  names.filter((name) => !name.endsWith('-result.json') && !name.includes('-attachment'));

/**
 * What `clean` removes from a folder: the runs, and every file that goes with them. `names` are the
 * files of the folder and `ageOf` gives the milliseconds since one was written.
 */
export function cleanPlan({ runs, names, keep = 1, now, ageOf }) {
  const old = runs.slice(Math.max(1, keep)).filter((run) => now - run.stop > ACTIVE_MS);
  const going = new Set(old.flatMap((run) => run.results.map(({ file }) => file)));
  const kept = runs.flatMap((run) => run.results).filter(({ file }) => !going.has(file));
  const named = new Set(kept.flatMap(attachmentsOf));
  const removedNames = new Set(old.flatMap((run) => run.results).flatMap(attachmentsOf));
  const attachments = names.filter(
    (name) =>
      name.includes('-attachment') &&
      !named.has(name) &&
      (removedNames.has(name) || ageOf(name) > ACTIVE_MS),
  );
  return { runs: old, files: [...going, ...attachments] };
}

const namesIn = (dir) => (existsSync(dir) ? readdirSync(dir) : []);
const describe = (run) =>
  `${run.id}  ${new Date(run.start).toISOString().slice(0, 16).replace('T', ' ')} UTC  ${run.results.length} result(s): ${statusLine(run.results)}`;

/** Runs the Allure command line, the one the project installs. */
function allure(args) {
  const cli = join(REPO_ROOT, 'node_modules', 'allure', 'cli.js');
  return exitCodeOf(spawnSync(process.execPath, [cli, ...args], { stdio: 'inherit' }));
}

/** Build the report of one run, or of all; returns the exit code. */
export function buildReport({ results, output, asked, all = false, out = console, run = allure }) {
  const runs = runsOf(readResultFiles(results));
  if (runs.length === 0) {
    out.error(`run-results: ${results} holds no result. Run a suite first.`);
    return 1;
  }
  const chosen = all ? null : asked ? runs.find(({ id }) => id === asked) : runs[0];
  if (chosen === undefined) {
    out.error(`run-results: no run ${asked} here. npm run results lists those kept.`);
    return 1;
  }
  const others = runs.length - 1;
  out.log(
    chosen
      ? `run-results: the report shows run ${describe(chosen)}.`
      : `run-results: the report shows all ${runs.length} run(s).`,
  );
  if (chosen && others > 0)
    out.log(`run-results: ${others} other run(s) kept; --run <id> or --all shows them.`);

  let source = results;
  const copy = `${output}-results`;
  if (chosen && others > 0) {
    // Allure reads a whole folder, so the run gets one of its own.
    rmSync(copy, { recursive: true, force: true });
    mkdirSync(copy, { recursive: true });
    const names = namesIn(results);
    const wanted = new Set(chosen.results.flatMap((r) => [r.file, ...attachmentsOf(r)]));
    for (const name of [...sharedFiles(names), ...names.filter((n) => wanted.has(n))])
      if (statSync(join(results, name)).isFile())
        copyFileSync(join(results, name), join(copy, name));
    source = copy;
  }
  try {
    // --clean refuses a folder that is no report's place, such as the working directory.
    const code = run(['generate', source, '--output', output, '--clean']);
    if (code !== 0) return 1;
    mkdirSync(output, { recursive: true });
    writeFileSync(join(output, RUN_MARK), `${JSON.stringify({ run: chosen?.id ?? null })}\n`);
    return 0;
  } finally {
    rmSync(copy, { recursive: true, force: true });
  }
}

export function listRuns({ results, out = console }) {
  const runs = runsOf(readResultFiles(results));
  for (const [index, run] of runs.entries())
    out.log(`${describe(run)}${index === 0 ? '  (latest)' : ''}`);
  out.log(`run-results: ${runs.length} run(s) in ${results}.`);
  return 0;
}

export function cleanRuns({ results, output, keep, write, now = Date.now(), out = console }) {
  const names = namesIn(results);
  const plan = cleanPlan({
    runs: runsOf(readResultFiles(results)),
    names,
    keep,
    now,
    ageOf: (name) => now - statSync(join(results, name)).mtimeMs,
  });
  const bytes = plan.files.reduce((sum, name) => sum + statSync(join(results, name)).size, 0);
  for (const run of plan.runs) out.log(describe(run));
  const shown = JSON.parse(readTextIfExists(join(output, RUN_MARK)) ?? '{}').run;
  const staleReport = plan.runs.some(({ id }) => id === shown);
  const what = `${plan.runs.length} run(s), ${plan.files.length} file(s), ${(bytes / 1e6).toFixed(1)} MB${staleReport ? ', and the report of one of them' : ''}`;
  if (!write) {
    out.log(`run-results: would remove ${what}. Add --write to remove them.`);
    return 0;
  }
  for (const name of plan.files) rmSync(join(results, name), { force: true });
  if (staleReport) rmSync(output, { recursive: true, force: true });
  out.log(`run-results: removed ${what}.`);
  return 0;
}

function main() {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      run: { type: 'string' },
      all: { type: 'boolean' },
      keep: { type: 'string', default: '1' },
      write: { type: 'boolean' },
      results: { type: 'string', default: join(REPO_ROOT, 'allure-results') },
      output: { type: 'string', default: join(REPO_ROOT, 'reports', 'allure-report') },
    },
  });
  const [command, ...rest] = positionals;
  const keep = Number(values.keep);
  if (!['report', 'list', 'clean'].includes(command) || rest.length > 0)
    throw new Error('say report, list or clean.');
  if (!Number.isInteger(keep) || keep < 1) throw new Error('--keep is a whole number from 1.');
  if (values.run && values.all) throw new Error('--run and --all exclude each other.');
  const where = { results: resolve(values.results), output: resolve(values.output) };
  if (command === 'list') return listRuns(where);
  if (command === 'clean') return cleanRuns({ ...where, keep, write: values.write });
  return buildReport({ ...where, asked: values.run, all: values.all });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`run-results: ${error.message}`);
    process.exitCode = 2;
  }
}
