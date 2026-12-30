#!/usr/bin/env node
/**
 * The fault lane (ADR 0017): proof that the suite detects the defects it claims to. A pack may
 * declare runs against behaviour of its application that is wrong on purpose
 * (`apps/<pack>/faults.json`, format in `scripts/lib/faults.mjs`), each with the account that shows
 * the fault, the cases that must fail there and the cases that must still pass.
 *
 *   npm run lanes:faults -- [--pack <pack>]... [--run <name>]... [--project <device project>]...
 *                           [--workers <n>] [--headed]
 *
 * The specs do not change: the lane sets QA_FAULT_STAND_INS, and the core signs the stand-in in when
 * a spec asks for the actor it replaces. Each run is one Playwright run without retries of the
 * declared cases, on the pack's device projects or the ones named; a run whose fault exists on some
 * devices only (`on`) takes those. It passes only when, on every
 * project,
 * - every case under `fails` failed by an assertion of its own (the rule `assertion-failed` of
 *   scripts/triage.mjs), and
 * - every case under `passes` passed.
 * A case under `fails` that passes has stopped detecting its fault. Anything else (a preflight or a
 * fixture that failed, a connection, a timeout, a case that was skipped or never ran, an error
 * outside any test) means the run proves nothing, and the lane fails and says why.
 *
 * The failures are expected, so the run is never one of the product: it writes no Allure results,
 * blob or JUnit report, its reports go to `reports/faults/<pack>-<run>/` whatever QA_JSON_REPORT says,
 * and the quality gate refuses them.
 *
 * Packs the environment does not configure are left out and named in one line
 * (`scripts/lib/pack-selection.mjs`).
 *
 * Exit codes: 0 every run failed exactly where it must, or no pack declares one here; 1 a fault was
 * not detected or a run proves nothing; 2 refused (usage, a pack asked for that the environment does
 * not configure, an environment without any, a broken declaration, an actor the environment does not
 * have or whose variables are not set).
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { laneEnvironment, listedTests, packsOf, reportEntries } from './lanes.mjs';
import { REPO_ROOT } from './lib/cli.mjs';
import { specCases } from './lib/corpus.mjs';
import { deviceProjects } from './lib/devices.mjs';
import { missingVariableMessage } from './lib/env-names.mjs';
import { loadLocalEnv } from './lib/env.mjs';
import { FAULTS_FILE, faultRunProblems, parseFaults, standInValue } from './lib/faults.mjs';
import { describeDevices, deviceOfProject, existsOn } from './lib/gap-devices.mjs';
import { namedPacks, selectPacks } from './lib/pack-selection.mjs';
import { activeEnvironment } from './lib/qa-config.mjs';
import { describeExit, exitCodeOf, spawnFailure } from './lib/spawn.mjs';
import { FAULT_LANE_ENV } from './lib/tags.mjs';
import { appPacks } from './tm/manifest.mjs';
import { triage } from './triage.mjs';

export const TOOL = 'fault-lane';
export const USAGE =
  'usage: npm run lanes:faults -- [--pack <pack>]... [--run <name>]... ' +
  '[--project <device project>]... [--workers <n>] [--headed]';

/**
 * The only triage rule that counts as detection: an assertion of the case failed. The findings of
 * the core's own checks are defect candidates too, but no assertion of the case noticed them.
 */
const DETECTION = 'assertion-failed';

const CATALOG = deviceProjects(REPO_ROOT);

/** Variables of an ordinary run that would hand this one's results to someone else. */
const OTHER_REPORTS = ['QA_BLOB_REPORT', 'QA_JUNIT_REPORT', 'QA_RETRIES'];

/** The lane's options from its arguments, or `{ refusal }`. */
export function planFaultLane(args = []) {
  try {
    const { values } = parseArgs({
      args: args[0] === '--' ? args.slice(1) : args,
      options: {
        pack: { type: 'string', multiple: true, default: [] },
        run: { type: 'string', multiple: true, default: [] },
        project: { type: 'string', multiple: true, default: [] },
        workers: { type: 'string' },
        headed: { type: 'boolean', default: false },
      },
    });
    return {
      packs: values.pack,
      runs: values.run,
      projects: values.project,
      forwarded: [
        ...(values.workers ? [`--workers=${values.workers}`] : []),
        ...(values.headed ? ['--headed'] : []),
      ],
    };
  } catch (error) {
    return { refusal: error.message };
  }
}

/** The `--grep` that selects these cases and no longer id. */
export function caseGrep(ids) {
  return `(?<![\\w-])(?:${ids.join('|')})(?!\\d)`;
}

/**
 * The runs to start, `{ runs: [{ pack, run }], notes }`, or `{ refusals }`. `declared` is
 * `[{ pack, faults, tests }]` for the packs with a declaration (`parseFaults`, `specCases`),
 * `environment` is `activeEnvironment`'s result.
 */
export function selectRuns(plan, { packs, declared, environment, env }) {
  const refusals = [];
  const runs = [];
  const projects = plan.projects.map((name) => `--project=${name}`);
  const asked = [...plan.packs, ...namedPacks(projects, packs)];
  const selection = selectPacks({ repository: packs, environment, asked });
  if (selection.refusal) refusals.push(selection.refusal);
  for (const pack of plan.packs.filter((name) => packs.includes(name))) {
    if (!declared.some((d) => d.pack === pack))
      refusals.push(`pack "${pack}" declares no fault run (apps/${pack}/${FAULTS_FILE})`);
  }
  const wanted = declared.filter(({ pack }) => !plan.packs.length || plan.packs.includes(pack));
  const names = wanted.flatMap(({ faults }) => faults.runs.map((run) => run.name));
  for (const { pack, faults, tests } of wanted) {
    const at = `app.environments.${environment.name}.packs.${pack}`;
    const entry = environment.packs[pack];
    if (!entry) continue;
    // A broken declaration is refused whole, whatever run was asked for.
    for (const { line, message } of faults.problems)
      refusals.push(`${faults.file}:${line} ${message}`);
    for (const run of faults.runs.filter((r) => !plan.runs.length || plan.runs.includes(r.name))) {
      const actors = entry.actors ?? {};
      const problems = faultRunProblems(run, {
        tests,
        actors: Object.keys(actors),
        catalog: CATALOG,
        source: `${environment.source} ${at}.actors`,
      });
      for (const { line, message } of problems) refusals.push(`${faults.file}:${line} ${message}`);
      for (const standIn of new Set(Object.values(run.standIn))) {
        const actor = actors[standIn];
        if (actor?.account !== 'existing') continue;
        for (const variable of [actor.username_env, actor.password_env])
          if (!env[variable]?.trim())
            refusals.push(missingVariableMessage(`Actor "${standIn}" of ${pack}`, variable));
      }
      runs.push({ pack, run });
    }
  }
  for (const name of plan.runs.filter((n) => !names.includes(n)))
    refusals.push(`no fault run "${name}": ${names.join(', ') || '(none)'}`);
  return refusals.length
    ? { refusals }
    : { runs, notes: selection.leftOut ? [selection.leftOut] : [] };
}

/** The first line of a failure and where it is, for a person to compare with the declaration. */
const placeOf = (error) => error && `${error.message}${error.at ? ` at ${error.at}` : ''}`;

/** `TC-X (project, project)` per case, in the order given. */
function byCase(pairs) {
  const found = new Map();
  for (const { id, project } of pairs) found.set(id, [...(found.get(id) ?? []), project]);
  return [...found].map(([id, projects]) => `${id} (${projects.join(', ')})`);
}

const CASE_AT_START = /^(?:.*? › )?(TC-[A-Z][A-Z0-9]*-\d+)\b/;

/** The declared cases a listing selected, `[{ id, project }]`. */
export function selectedCases(listed, ids) {
  return listed
    .map(({ project, title }) => ({ project, id: CASE_AT_START.exec(title)?.[1] }))
    .filter(({ id }) => ids.includes(id));
}

/**
 * What a run proved, `{ ok, lines }`. `selected` is `selectedCases`'s result and `report` Playwright's
 * JSON report. The triage classifies every failure; this only compares it with the declaration.
 */
export function judgeRun(run, selected, report, { root = REPO_ROOT } = {}) {
  const detected = [];
  const undetected = [];
  const passed = [];
  const nothing = [];
  const key = ({ id, project }) => `${id} ${project}`;
  const entries = reportEntries(report);
  const failures = triage([report], { root, registries: [] }).entries;
  const failureOf = ({ id, project }) =>
    failures.find((f) => (f.case ?? f.title) === id && f.project === project);
  const explain = (failure) => `${failure.category}, ${failure.why}`;

  const selectedKeys = new Set(selected.map(key));
  for (const failure of failures) {
    if (selectedKeys.has(key({ id: failure.case, project: failure.project }))) continue;
    nothing.push(`${failure.title} (${failure.project}) failed: ${explain(failure)}`);
  }
  if (report.errors?.length)
    nothing.push(`errors outside any test: ${report.errors.length}, shown in the output above`);

  const idle = [];
  for (const pair of selected) {
    const mustFail = Object.hasOwn(run.fails, pair.id);
    const ran = entries.filter((e) => e.id === pair.id && e.project === pair.project);
    if (ran.length === 0 || ran.some((e) => e.outcome === 'skipped' || e.last === null)) {
      idle.push(pair);
      continue;
    }
    if (ran.every((e) => e.outcome === 'expected' && e.last === 'passed')) {
      (mustFail ? undetected : passed).push(pair);
      continue;
    }
    const failure = failureOf(pair);
    const at = `${pair.id} (${pair.project})`;
    // A timeout with an assertion still waiting is not the assertion's verdict.
    const byAssertion =
      failure?.rule === DETECTION &&
      ran.every((e) => e.outcome === 'unexpected' && e.last === 'failed');
    if (mustFail && byAssertion) detected.push({ ...pair, error: placeOf(failure.error) });
    else {
      const why = failure
        ? explain(failure)
        : 'the spec expects its own failure (test.fail), so its result says nothing here';
      const ended = ran.at(-1).last;
      nothing.push(
        mustFail
          ? `${at} did not fail by its own assertion: ${why}${ended === 'failed' ? '' : ` (${ended})`}`
          : `${at} must pass here and did not: ${why}`,
      );
    }
  }
  if (idle.length) nothing.push(`did not run: ${byCase(idle).join(', ')}`);
  for (const id of [...Object.keys(run.fails), ...run.passes])
    if (!selected.some((pair) => pair.id === id))
      nothing.push(`${id} is not selected on any of these projects`);
  for (const project of new Set(selected.map((pair) => pair.project)))
    if (!selected.some((pair) => pair.project === project && run.passes.includes(pair.id)))
      nothing.push(`${project} runs no case that must pass, so a failure there proves nothing`);

  const lines = [];
  for (const id of Object.keys(run.fails)) {
    const pairs = detected.filter((pair) => pair.id === id);
    if (!pairs.length) continue;
    lines.push(`detected: ${byCase(pairs)[0]}: ${run.fails[id]}`);
    for (const error of new Set(pairs.map((pair) => pair.error).filter(Boolean)))
      lines.push(`  the assertion: ${error}`);
  }
  if (undetected.length)
    lines.push(`no longer detects its fault: ${byCase(undetected).join(', ')}`);
  if (passed.length) lines.push(`still passing, as declared: ${byCase(passed).join(', ')}`);
  for (const reason of nothing) lines.push(`proves nothing: ${reason}`);
  return { ok: undetected.length === 0 && nothing.length === 0 && detected.length > 0, lines };
}

/** The environment of one run: its stand-ins, its own reports, and no report of an ordinary run. */
export function faultEnvironment(run, folder, env = process.env) {
  const result = laneEnvironment({ env: { [FAULT_LANE_ENV]: standInValue(run.standIn) } }, env);
  for (const variable of OTHER_REPORTS) delete result[variable];
  return {
    ...result,
    QA_JSON_REPORT: join(folder, 'report.json'),
    PLAYWRIGHT_HTML_OUTPUT_DIR: join(folder, 'html'),
  };
}

/** Run one declared run; 0 when it failed exactly where it must. */
function runOne({ pack, run }, plan, io) {
  const label = `${pack}/${run.name}`;
  const folder = join(io.root, 'reports', 'faults', `${pack}-${run.name}`);
  const env = faultEnvironment(run, folder, io.env);
  const ids = [...Object.keys(run.fails), ...run.passes];
  const stands = Object.entries(run.standIn).map(([actor, standIn]) => `${standIn} for ${actor}`);
  io.out.log(`\n${TOOL}: ${label}: ${stands.join(', ')}. ${run.why}`);
  const select = ['--grep', caseGrep(ids)];
  const asked = plan.projects.length ? plan.projects : [`${pack}-*`];
  const listing = io.playwright(
    [
      'test',
      '--list',
      '--pass-with-no-tests',
      ...select,
      ...asked.map((name) => `--project=${name}`),
    ],
    env,
    true,
  );
  if (exitCodeOf(listing) !== 0) {
    io.out.error(`${listing.stdout ?? ''}${listing.stderr ?? ''}`.trim());
    io.out.error(`${TOOL}: ${label}: listing the cases failed (${describeExit(listing)}).`);
    return 1;
  }
  // `shop-*` also names the projects of a pack `shop-admin`, so the projects come from the listing.
  const listed = listedTests(listing.stdout ?? '').filter(
    ({ project }) =>
      packsOf([project], io.packs())[0] === pack &&
      existsOn(run.on, deviceOfProject(project, pack, CATALOG) ?? {}),
  );
  const selected = selectedCases(listed, ids);
  if (selected.length === 0) {
    const limit = run.on ? `; its fault exists on ${describeDevices(run.on)} only` : '';
    io.out.error(
      `${TOOL}: ${label}: none of its cases is selected on ${asked.join(', ')}${limit}.`,
    );
    return 1;
  }
  const projects = [...new Set(selected.map(({ project }) => project))];
  io.remove(folder);
  const result = io.playwright(
    [
      'test',
      ...select,
      ...projects.map((name) => `--project=${name}`),
      '--retries=0',
      ...plan.forwarded,
    ],
    env,
    false,
  );
  const report = io.readJson(env.QA_JSON_REPORT);
  if (!report) {
    io.out.error(
      `${TOOL}: ${label}: proves nothing: no JSON report (${describeExit(result)}); the run did not finish.`,
    );
    return 1;
  }
  const verdict = judgeRun(run, selected, report, { root: io.root });
  // Playwright ends with 1 when a case fails; another code, or none, is a run cut short.
  const cut = spawnFailure(result) ?? (result.status > 1 ? describeExit(result) : null);
  io.out.log(`\n${TOOL}: ${label} summary`);
  for (const line of verdict.lines) io.out.log(`  ${line}`);
  if (cut) io.out.log(`  proves nothing: Playwright did not finish (${cut})`);
  const ok = verdict.ok && !cut;
  io.out.log(
    `${TOOL}: ${label}: ${ok ? 'every expected case failed, and only those' : 'FAILED'}; evidence in reports/faults/${pack}-${run.name}/`,
  );
  return ok ? 0 : 1;
}

/**
 * Run the lane and return its exit code. `io` holds what touches the machine, replaced in tests:
 * `playwright(args, env, capture)` returns a `spawnSync` result, `readJson(file)` the report or null,
 * `remove(path)`, `packs()` the app packs, `declared()` their declarations, `environment()` the
 * active environment, `root`, `env`, `out`.
 */
export function runFaultLane(plan, io) {
  if (plan.refusal) {
    io.out.error(`${TOOL}: refused: ${plan.refusal}\n${USAGE}`);
    return 2;
  }
  const chosen = selectRuns(plan, {
    packs: io.packs(),
    declared: io.declared(),
    environment: io.environment(),
    env: io.env,
  });
  if (chosen.refusals) {
    for (const reason of chosen.refusals) io.out.error(`${TOOL}: refused: ${reason}`);
    return 2;
  }
  for (const note of chosen.notes) io.out.log(`${TOOL}: ${note}`);
  if (chosen.runs.length === 0) {
    io.out.log(`${TOOL}: no pack of this environment declares a fault run; nothing ran.`);
    return 0;
  }
  // Every run is started, so one that fails does not hide what the next one shows.
  return Math.max(...chosen.runs.map((entry) => runOne(entry, plan, io)));
}

const PLAYWRIGHT_CLI = join(REPO_ROOT, 'node_modules', '@playwright', 'test', 'cli.js');

/** The packs with a declaration: `[{ pack, faults, tests }]`. */
export function loadDeclarations(root = REPO_ROOT) {
  return appPacks(root)
    .filter((pack) => existsSync(join(root, 'apps', pack, FAULTS_FILE)))
    .map((pack) => ({
      pack,
      faults: parseFaults(
        readFileSync(join(root, 'apps', pack, FAULTS_FILE), 'utf8'),
        `apps/${pack}/${FAULTS_FILE}`,
      ),
      tests: specCases(root, pack),
    }));
}

function machineIo() {
  return {
    root: REPO_ROOT,
    env: process.env,
    out: console,
    playwright: (args, env, capture) =>
      spawnSync(process.execPath, [PLAYWRIGHT_CLI, ...args], {
        cwd: REPO_ROOT,
        env,
        encoding: 'utf8',
        stdio: capture ? 'pipe' : 'inherit',
        maxBuffer: 64 * 1024 * 1024,
      }),
    readJson: (file) => {
      try {
        return JSON.parse(readFileSync(file, 'utf8'));
      } catch {
        return null;
      }
    },
    remove: (path) => rmSync(path, { recursive: true, force: true }),
    packs: () => appPacks(REPO_ROOT),
    declared: () => loadDeclarations(REPO_ROOT),
    environment: () => activeEnvironment(REPO_ROOT),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  loadLocalEnv();
  process.exitCode = runFaultLane(planFaultLane(process.argv.slice(2)), machineIo());
}
