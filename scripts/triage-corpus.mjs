#!/usr/bin/env node
/**
 * The triage corpus (GATE-17): the triage of PROC-06 measured on a report with known answers.
 *
 * `scripts/__fixtures__/triage/suite/` is a Playwright suite whose cases fail, pass or flake on
 * purpose, at least once per category of the triage plus look-alikes. Its report, written by a real
 * run, is kept as `report.json`; the category each case must get is kept apart in `expected.json`,
 * which the triage never reads. The unit test measures the rules on every `npm run gates`.
 *
 *   node scripts/triage-corpus.mjs            measure: each case, its expected and its actual
 *                                             category, and the rate of the rules
 *   node scripts/triage-corpus.mjs --summary  also ask the model summary of CORE-21 for its reading
 *                                             of the same cases, and print its rate beside the
 *                                             rate of the rules. On demand only: it sends requests,
 *                                             when the summary is on (scripts/triage-summary.mjs)
 *   node scripts/triage-corpus.mjs --write    run the suite again and rewrite report.json, after a
 *                                             change to the suite or a Playwright upgrade
 *
 * The run reaches no application: pages come from setContent or a route of the suite, and a closed
 * local port stands for an application that does not answer. The failures of the core's own checks
 * are thrown by the real fixtures of fixtures/index.ts. The report keeps only what the triage reads, with paths relative
 * to the suite. Exit codes: 0 every case as expected; 1 a case classified otherwise, or a run that
 * wrote no report; 2 usage error.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from './lib/cli.mjs';
import { loadLocalEnv } from './lib/env.mjs';
import { summaryProvider } from './lib/summary-provider.mjs';
import { triage } from './triage.mjs';
import { redactionPolicy } from './triage-summary.mjs';

export const TOOL = 'triage-corpus';
export const CORPUS = join(import.meta.dirname, '__fixtures__', 'triage');
export const SUITE = join(CORPUS, 'suite');
export const NOT_LISTED = 'not-listed';

const CASE_ID = /^(TC-[A-Z0-9]+-\d+)\b/;
const slash = (path) => path.replace(/\\/g, '/');

export const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));

/** The case ids a report holds, every test of it, whatever its status. */
export function reportCaseIds(report) {
  const ids = new Set();
  const walk = (suite) => {
    for (const child of suite.suites ?? []) walk(child);
    for (const spec of suite.specs ?? []) {
      const id = spec.title.match(CASE_ID)?.[1];
      if (id) ids.add(id);
    }
  };
  for (const suite of report.suites ?? []) walk(suite);
  return [...ids].sort();
}

/**
 * Each case of `expected` with what the triage gave it (`category/rule`, or not-listed), and the
 * rate of the rules: `{ cases: [{ id, expected, actual, ok }], right, total, rate }`.
 */
export function measure(report, expected, { root = SUITE } = {}) {
  const { entries } = triage([report], { root, registries: [] });
  const actual = new Map(entries.map((e) => [e.case, `${e.category}/${e.rule}`]));
  const cases = Object.entries(expected).map(([id, want]) => {
    const got = actual.get(id) ?? NOT_LISTED;
    return { id, expected: want, actual: got, ok: got === want };
  });
  const right = cases.filter((c) => c.ok).length;
  const total = cases.length;
  return { cases, right, total, rate: total ? Math.round((right / total) * 1000) / 10 : 0 };
}

/**
 * The model's reading of the corpus: `{ status, reason, cases, right, rulesRight, total, rate }`,
 * by category only, over the cases the triage lists. The titles of the corpus say what is wrong
 * with each case, so the model gets the case id in their place. A case without a reading is wrong.
 */
export async function measureSummary(report, expected, provider, { root = SUITE } = {}) {
  const { entries } = triage([report], { root, registries: [] });
  const result = await provider.summarize(entries.map((e) => ({ ...e, title: e.case })));
  const readings = new Map(
    result.answers.flatMap((answer) => answer.readings.map((r) => [r.ref, r.category])),
  );
  const cases = entries.map((entry, index) => {
    const want = expected[entry.case]?.split('/')[0];
    const got = readings.get(index + 1) ?? 'no-reading';
    return { id: entry.case, expected: want, actual: got, ok: got === want };
  });
  const right = cases.filter((c) => c.ok).length;
  const rulesRight = entries.filter((e, i) => e.category === cases[i].expected).length;
  const total = cases.length;
  const rate = total ? Math.round((right / total) * 1000) / 10 : 0;
  return { status: result.status, reason: result.reason, cases, right, rulesRight, total, rate };
}

/**
 * A Playwright JSON report cut to what the triage reads: titles, tags, projects, statuses,
 * annotations, errors and attachment names, with no timing. Paths are relative to `root`, the
 * suite, to `out`, the run's own folder, or to the repository for the core's fixtures, so no path of
 * the machine that ran it remains.
 */
export function normalizeReport(report, root, out = root) {
  const roots = [out, root, REPO_ROOT].map((dir) => slash(dir).replace(/\/$/, ''));
  const local = (path) => {
    if (!path) return path;
    const forward = slash(path);
    const dir = roots.find((r) => forward.toLowerCase().startsWith(`${r.toLowerCase()}/`));
    return dir ? forward.slice(dir.length + 1) : forward;
  };
  const scrub = (text) =>
    roots.reduce(
      (message, dir) => message.split(dir).join('').split(dir.replace(/\//g, '\\')).join(''),
      String(text ?? ''),
    );
  const attachment = ({ name, contentType, path, body }) => ({
    name,
    contentType,
    ...(path ? { path: local(path) } : {}),
    // Only the axe scans carry a body the triage reads.
    ...(body && name.startsWith('axe ') ? { body } : {}),
  });
  const result = (r) => ({
    status: r.status,
    retry: r.retry,
    errors: (r.errors ?? []).map((e) => ({
      message: scrub(e.message),
      ...(e.location
        ? {
            location: {
              file: local(e.location.file),
              line: e.location.line,
              column: e.location.column,
            },
          }
        : {}),
    })),
    attachments: (r.attachments ?? []).filter((a) => !a.name.startsWith('Allure')).map(attachment),
  });
  const suite = (s) => ({
    title: s.title,
    ...(s.file ? { file: slash(s.file) } : {}),
    ...(s.suites ? { suites: s.suites.map(suite) } : {}),
    ...(s.specs
      ? {
          specs: s.specs.map((spec) => ({
            title: spec.title,
            file: slash(spec.file),
            tags: spec.tags,
            tests: spec.tests.map((t) => ({
              projectName: t.projectName,
              status: t.status,
              expectedStatus: t.expectedStatus,
              annotations: (t.annotations ?? []).map(({ type, description }) => ({
                type,
                ...(description ? { description } : {}),
              })),
              results: t.results.map(result),
            })),
          })),
        }
      : {}),
  });
  return { config: { version: report.config?.version }, suites: report.suites.map(suite) };
}

const PLAYWRIGHT = join(REPO_ROOT, 'node_modules', '@playwright', 'test', 'cli.js');

/** Run Playwright's CLI with `args`; the corpus fails on purpose, so its exit code is not read. */
function playwright(args, env) {
  const run = spawnSync(process.execPath, [PLAYWRIGHT, ...args], {
    cwd: REPO_ROOT,
    env,
    encoding: 'utf8',
  });
  if (run.error) throw run.error;
}

/** Run the suite (a baseline for its visual case first) and return its normalized report. */
function runCorpus() {
  const out = mkdtempSync(join(tmpdir(), 'triage-corpus-'));
  const config = join(SUITE, 'playwright.config.ts');
  const env = { ...process.env, TRIAGE_CORPUS_OUT: out };
  try {
    // The visual cases compare with baselines the suite writes first, in another colour.
    const visual = ['--project=demo-chromium', '-g', 'TC-CORPUS-(11|26)', '--update-snapshots'];
    playwright(['test', '-c', config, ...visual], { ...env, TRIAGE_CORPUS_BASELINE: '1' });
    playwright(['test', '-c', config], env);
    const file = join(out, 'report.json');
    if (!existsSync(file)) throw new Error(`no report at ${file}`);
    return normalizeReport(readJson(file), SUITE, out);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
}

function print({ cases, right, total, rate }) {
  for (const c of cases) {
    const mark = c.ok ? 'ok  ' : 'MISS';
    console.log(`${mark} ${c.id}  expected ${c.expected}${c.ok ? '' : `, got ${c.actual}`}`);
  }
  console.log(`${TOOL}: rules ${right}/${total} (${rate}%)`);
}

async function main() {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        write: { type: 'boolean', default: false },
        summary: { type: 'boolean', default: false },
      },
    }));
  } catch (error) {
    console.error(`${TOOL}: ${error.message}`);
    process.exit(2);
  }
  if (values.write) {
    let report;
    try {
      report = runCorpus();
    } catch (error) {
      console.error(`${TOOL}: the corpus run wrote no report (${error.message}).`);
      process.exit(1);
    }
    writeFileSync(join(CORPUS, 'report.json'), `${JSON.stringify(report, null, 2)}\n`);
    console.log(`${TOOL}: report.json written (Playwright ${report.config.version}).`);
  }
  const report = readJson(join(CORPUS, 'report.json'));
  const expected = readJson(join(CORPUS, 'expected.json'));
  const result = measure(report, expected);
  print(result);
  process.exitCode = result.right === result.total ? 0 : 1;
  if (!values.summary) return;
  loadLocalEnv();
  const provider = summaryProvider({ policy: redactionPolicy() });
  const summary = await measureSummary(report, expected, provider);
  if (summary.status !== 'answered') {
    console.log(`${TOOL}: summary not measured, ${summary.status} (${summary.reason})`);
    return;
  }
  for (const c of summary.cases.filter((one) => !one.ok)) {
    console.log(`MISS ${c.id}  expected ${c.expected}, the summary read ${c.actual}`);
  }
  console.log(
    `${TOOL}: by category, rules ${summary.rulesRight}/${summary.total}, summary ${summary.right}/${summary.total} (${summary.rate}%, ${provider.model})`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main().catch((error) => {
    console.error(`${TOOL}: ${error.message}`);
    process.exit(2);
  });
}
