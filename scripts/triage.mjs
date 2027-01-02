#!/usr/bin/env node
/**
 * Failure triage (PROC-06): every failed, flaky or unexpectedly passing case of a run, classified by
 * deterministic rules. The first rule that applies wins, in this order of categories:
 *
 *   environment         the run could not reach the application: a preflight project failed, a
 *                       refused, reset or unresolved connection, a page.goto that never loaded.
 *   test-error          the test, not the page: a locator that matched several elements (strict
 *                       mode), an action that never found its locator, a fixture or hook that
 *                       failed or timed out, an expected failure that passed with no known gap.
 *                       A hook is found in the source: the error's line inside a test.beforeEach,
 *                       beforeAll, afterEach or afterAll callback of its file, read from the root.
 *   visual              a screenshot comparison failed.
 *   accessibility       an axe scan found violations the pack's baseline does not hold.
 *   known-gap-passes    a case armed with knownGap passed: its issue may be fixed.
 *   defect-candidate    an assertion of the case failed on a page that loaded, an element the
 *                       case expects and the page does not show included; or a check of the core
 *                       found something: the page health guard, the security headers, the web vitals
 *                       budget (rules page-health, security-headers and web-vitals); or a defect
 *                       armed with intermittentGap is past its last day or its limit.
 *   undetermined        no rule applies, such as a test timeout with nothing else to go on.
 *
 * The core's own checks, the accessibility scan included, throw from fixtures/index.ts, so their
 * reports (scripts/lib/check-reports.mjs) are read before the rule that takes an error in a fixture
 * for a test error, and a screenshot that differs is never one. Any other error there is.
 *
 * A flaky case is classified by its failed attempt. Each entry names the case, its project, its
 * registry row, the rule that fired, the error's first line and place, and the evidence
 * attachments. The triage never changes a result, a registry or the quality gate: `qa-run` uses it
 * to explain a run, `qa-report-bug` to start a triage. `npm run triage:corpus` measures the rules on
 * a report with known answers (scripts/__fixtures__/triage/).
 *
 *   node scripts/triage.mjs [--report <playwright.json>]... [--planned <dir>] [--out <dir>]
 *                           [--root <dir>]
 *
 * The report defaults to $QA_JSON_REPORT, then reports/playwright.json; several `--report`s, or the
 * planned ones under a folder, are read as one run, as the quality gate reads them. Writes <out>/triage.json and <out>/triage.md
 * (default reports/). Exit codes: 0 triaged, whatever the categories; 1 no report; 2 usage error
 * or a report that cannot be read.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { isAbsolute, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs, stripVTControlCharacters } from 'node:util';
import { plannedReports } from './lib/ci-plan.mjs';
import { REPO_ROOT } from './lib/cli.mjs';
import { checkOf, reported } from './lib/check-reports.mjs';
import { classifyCall, ts } from './lib/corpus.mjs';
import { INTERMITTENT_OVER } from './lib/intermittent-gaps.mjs';
import { loadRegistries } from './lib/registry.mjs';

export const TOOL = 'triage';

export const CATEGORIES = [
  'environment',
  'test-error',
  'visual',
  'accessibility',
  'known-gap-passes',
  'defect-candidate',
  'undetermined',
];

const CASE_ID = /^(TC-[A-Z0-9]+-\d+)\b/;
const PACK_FILE = /^apps\/([^/]+)\//;
const EVIDENCE_NAMES = new Set(['trace', 'screenshot', 'video', 'error-context']);
const SCREENSHOT_FILE = /-(?:diff|actual|expected)\.png$/;
/** Whether an attachment is evidence a person opens: a trace, a screenshot, a diff, an axe scan. */
const isEvidence = (name) =>
  EVIDENCE_NAMES.has(name) || SCREENSHOT_FILE.test(name) || name.startsWith('axe ');

const CONNECTION = /\b(?:ECONNREFUSED|ECONNRESET|ENOTFOUND|EAI_AGAIN|EHOSTUNREACH)\b/;
const NEVER_LOADED =
  /\b(?:page|frame)\.goto: (?:net::ERR_\w+|NS_ERROR_\w+|Could not connect|The network connection was lost|Timeout \d+ms exceeded)/;
const STRICT_MODE = /strict mode violation/;
const ACTION_TIMEOUT = /\blocator\.\w+: Timeout \d+ms exceeded/;
const FIXTURE_TIMEOUT =
  /\bFixture "[^"]+" timeout of \d+ms exceeded|Tearing down "[^"]+" exceeded|"(?:before|after)(?:All|Each)" hook timeout of \d+ms exceeded/;
const FIXTURE_FILE = /(?:^|\/)(?:fixtures\/[^/]+\.[cm]?[jt]s|apps\/[^/]+\/fixtures\.ts)$/;
const SCREENSHOT = /\btoHaveScreenshot\b|Screenshot comparison failed/;
const ASSERTION = /\bexpect(?:\.soft|\.poll)?\((?:[^)]*)\)(?:\.not)?\.\w+\(/;

/** A path as the report root sees it, with forward slashes. */
const slash = (path) => path.replace(/\\/g, '/');

/** Every test of a Playwright JSON report that did not end as expected, with what the rules read. */
export function unexpectedTests(report) {
  const tests = [];
  const walk = (suite) => {
    for (const child of suite.suites ?? []) walk(child);
    for (const spec of suite.specs ?? []) {
      for (const test of spec.tests ?? []) {
        if (test.status !== 'unexpected' && test.status !== 'flaky') continue;
        tests.push({
          file: slash(spec.file ?? ''),
          title: spec.title,
          tags: spec.tags?.map((tag) => (tag.startsWith('@') ? tag : `@${tag}`)) ?? [],
          project: test.projectName ?? '',
          status: test.status,
          expectedStatus: test.expectedStatus,
          annotations: test.annotations ?? [],
          results: test.results ?? [],
        });
      }
    }
  };
  for (const suite of report.suites ?? []) walk(suite);
  return tests;
}

/** The attempt a test is judged by: a flaky test's first failure, otherwise its last attempt. */
function judgedAttempt(test) {
  if (test.status === 'flaky') {
    return test.results.find((result) => result.status !== 'passed') ?? test.results.at(-1);
  }
  return test.results.at(-1);
}

/** Every error of an attempt, without terminal colours. */
function errorsOf(attempt) {
  const errors = attempt?.errors?.length ? attempt.errors : attempt?.error ? [attempt.error] : [];
  return errors.map((error) => ({
    message: stripVTControlCharacters(String(error.message ?? error.value ?? '')),
    file: error.location?.file ? slash(error.location.file) : null,
    line: error.location?.line ?? null,
  }));
}

function attachmentJson(attachment) {
  try {
    if (attachment.body) return JSON.parse(Buffer.from(attachment.body, 'base64').toString('utf8'));
    if (attachment.path) return JSON.parse(readFileSync(attachment.path, 'utf8'));
  } catch {
    return null;
  }
  return null;
}

/** The new violations of the attempt's axe attachments, by rule id. */
function newAxeViolations(attempt) {
  const ids = [];
  for (const attachment of (attempt?.attachments ?? []).filter((a) => a.name.startsWith('axe '))) {
    for (const violation of attachmentJson(attachment)?.comparison?.new ?? []) {
      ids.push(violation.id ?? violation.rule ?? 'unknown');
    }
  }
  return ids;
}

/** The hook (`beforeEach`, `afterAll`...) whose callback holds `line` of `file`, or null. */
export function hookAt(file, line, root = REPO_ROOT) {
  const path = isAbsolute(file) ? file : join(root, file);
  if (!line || !existsSync(path)) return null;
  const source = ts.createSourceFile(
    path,
    readFileSync(path, 'utf8'),
    ts.ScriptTarget.Latest,
    true,
  );
  let found = null;
  const visit = (node) => {
    if (found) return;
    if (ts.isCallExpression(node)) {
      const { kind, modifier } = classifyCall(node);
      const callback = kind === 'hook' ? node.arguments.find((a) => ts.isFunctionLike(a)) : null;
      if (callback) {
        const from = source.getLineAndCharacterOfPosition(callback.getStart(source)).line + 1;
        const to = source.getLineAndCharacterOfPosition(callback.getEnd()).line + 1;
        if (line >= from && line <= to) found = modifier;
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return found;
}

const issueKeys = (test) =>
  test.annotations.filter((a) => a.type === 'issue' && a.description).map((a) => a.description);

/**
 * The category and rule of one test: `{ category, rule, why }`. `why` names what the rule read,
 * so a person can check it.
 */
export function classify(test, { root = REPO_ROOT } = {}) {
  const attempt = judgedAttempt(test);
  // The report of a core check quotes what the page said, so the rules that search for a phrase read
  // only the other errors.
  const all = errorsOf(attempt);
  const errors = all.filter((e) => !checkOf(e.message));
  const text = errors.map((e) => e.message).join('\n');
  const first = (pattern) => text.match(pattern)?.[0];
  const hit = (category, rule, why) => ({ category, rule, why });

  if (test.project.startsWith('preflight')) {
    return hit('environment', 'preflight-failed', `the ${test.project} project failed`);
  }
  const over = errors.find((e) => e.message.replace(/^Error: /, '').startsWith(INTERMITTENT_OVER));
  if (over) return hit('defect-candidate', 'intermittent-gap-over', firstLine(over.message));
  if (CONNECTION.test(text)) return hit('environment', 'connection', first(CONNECTION));
  if (NEVER_LOADED.test(text)) return hit('environment', 'page-never-loaded', first(NEVER_LOADED));

  if (STRICT_MODE.test(text)) return hit('test-error', 'strict-mode', first(STRICT_MODE));
  if (ACTION_TIMEOUT.test(text))
    return hit('test-error', 'locator-never-found', first(ACTION_TIMEOUT));

  // The core's checks throw from fixtures/index.ts, so they are read before the fixture rule.
  for (const { message } of all) {
    const check = checkOf(message);
    if (!check) continue;
    const why = reported(check, message).join(', ');
    return check === 'accessibility'
      ? hit('accessibility', 'new-violations', why)
      : hit('defect-candidate', check, why);
  }
  if (FIXTURE_TIMEOUT.test(text))
    return hit('test-error', 'fixture-or-hook', first(FIXTURE_TIMEOUT));
  const inFixture = errors.find(
    (e) => e.file && FIXTURE_FILE.test(e.file) && !SCREENSHOT.test(e.message),
  );
  if (inFixture) return hit('test-error', 'fixture-or-hook', `the error is in ${inFixture.file}`);
  for (const error of errors.filter((e) => e.file)) {
    const hook = hookAt(error.file, error.line, root);
    if (hook) return hit('test-error', 'fixture-or-hook', `the error is in a ${hook} hook`);
  }

  const passed = attempt?.status === 'passed';
  if (passed && test.expectedStatus === 'failed') {
    const keys = issueKeys(test);
    if (keys.length) {
      return hit(
        'known-gap-passes',
        'known-gap-passes',
        `armed with ${keys.join(', ')} and passed`,
      );
    }
    return hit(
      'test-error',
      'expected-failure-passed',
      'test.fail passed and no known gap names it',
    );
  }

  const diff = (attempt?.attachments ?? []).find((a) => /-diff\.png$/.test(a.name));
  if (SCREENSHOT.test(text) || diff) {
    return hit('visual', 'screenshot-differs', diff ? diff.name : first(SCREENSHOT));
  }
  const violations = newAxeViolations(attempt);
  if (violations.length) {
    return hit('accessibility', 'new-violations', [...new Set(violations)].join(', '));
  }
  if (ASSERTION.test(text)) return hit('defect-candidate', 'assertion-failed', first(ASSERTION));
  return hit('undetermined', 'no-rule', firstLine(text) || `ended ${attempt?.status ?? 'unknown'}`);
}

function firstLine(text) {
  return (
    text
      .split('\n')
      .map((line) => line.trim())
      .find(Boolean)
      ?.slice(0, 200) ?? ''
  );
}

/** The registry row of a case id in its pack: `{ registry, status }`, or null. */
function registryRow(registries, pack, id) {
  for (const registry of registries) {
    if (registry.pack !== pack && !registry.file.startsWith(`apps/${pack}/`)) continue;
    const row = registry.cases.find((c) => c.id === id);
    if (row) return { registry: `${registry.file}:${row.line}`, status: row.status };
  }
  return null;
}

const relativeTo = (root, path) =>
  path && isAbsolute(path) ? slash(relative(root, path)) : path ? slash(path) : path;

/** One triage entry per test, in category order, then by case and project. */
export function triage(reports, { root = REPO_ROOT, registries = loadRegistries(root) } = {}) {
  const entries = reports.flatMap(unexpectedTests).map((test) => {
    const attempt = judgedAttempt(test);
    const error = errorsOf(attempt).find((e) => e.message.trim());
    const id = test.title.match(CASE_ID)?.[1] ?? null;
    const pack = test.file.match(PACK_FILE)?.[1] ?? null;
    return {
      case: id,
      title: test.title,
      pack,
      project: test.project,
      status: test.status,
      ...classify(test, { root }),
      row: id && pack ? registryRow(registries, pack, id) : null,
      error: error
        ? {
            message: firstLine(error.message),
            at: error.file ? `${relativeTo(root, error.file)}:${error.line ?? ''}` : null,
          }
        : null,
      attempts: test.results.length,
      evidence: (attempt?.attachments ?? [])
        .filter((a) => isEvidence(a.name) && a.path)
        .map((a) => ({ name: a.name, path: relativeTo(root, a.path) })),
    };
  });
  const order = (entry) => CATEGORIES.indexOf(entry.category);
  entries.sort(
    (a, b) =>
      order(a) - order(b) ||
      String(a.case ?? a.title).localeCompare(String(b.case ?? b.title)) ||
      a.project.localeCompare(b.project),
  );
  const counts = Object.fromEntries(CATEGORIES.map((c) => [c, 0]));
  for (const entry of entries) counts[entry.category] += 1;
  return { counts, entries };
}

const cell = (text) =>
  String(text ?? '')
    .replace(/\\/g, '\\\\')
    .replace(/\|/g, '\\|')
    .replace(/\n/g, ' ');

/** The triage as Markdown: the counts, then one table per category that has entries. */
export function triageMarkdown({ counts, entries }) {
  const total = entries.length;
  const lines = [`# Triage: ${total} case(s) to explain`, ''];
  lines.push('| Category | Cases |', '|---|---|');
  for (const category of CATEGORIES) lines.push(`| ${category} | ${counts[category]} |`);
  for (const category of CATEGORIES.filter((c) => counts[c] > 0)) {
    lines.push('', `## ${category}`, '', '| Case | Project | Rule | Why | Row | Evidence |');
    lines.push('|---|---|---|---|---|---|');
    for (const entry of entries.filter((e) => e.category === category)) {
      const name = entry.case ?? entry.title;
      const flaky = entry.status === 'flaky' ? ' (flaky)' : '';
      const evidence = entry.evidence.map((e) => e.name).join(', ');
      lines.push(
        `| ${cell(name)}${flaky} | ${cell(entry.project)} | ${entry.rule} | ${cell(entry.why)} | ${cell(entry.row?.registry ?? '')} | ${cell(evidence)} |`,
      );
    }
  }
  return `${lines.join('\n')}\n`;
}

function main() {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        report: { type: 'string', multiple: true },
        planned: { type: 'string' },
        out: { type: 'string' },
        root: { type: 'string' },
      },
    }));
  } catch (error) {
    console.error(`${TOOL}: ${error.message}`);
    process.exit(2);
  }
  const root = resolve(values.root ?? REPO_ROOT);
  const files = (
    values.report ??
    plannedReports(values.planned, root) ?? [
      process.env.QA_JSON_REPORT || join(root, 'reports', 'playwright.json'),
    ]
  ).map((file) => resolve(file));
  const missing = files.filter((file) => !existsSync(file));
  if (missing.length) {
    console.error(`${TOOL}: no report at ${missing.join(', ')}; run the suite first.`);
    process.exit(1);
  }
  let reports;
  try {
    reports = files.map((file) => JSON.parse(readFileSync(file, 'utf8')));
  } catch (error) {
    console.error(`${TOOL}: cannot read the report (${error.message}).`);
    process.exit(2);
  }
  const result = triage(reports, { root });
  const out = resolve(values.out ?? join(root, 'reports'));
  mkdirSync(out, { recursive: true });
  const json = join(out, 'triage.json');
  writeFileSync(
    json,
    `${JSON.stringify({ reports: files.map((f) => relativeTo(root, f)), ...result }, null, 2)}\n`,
  );
  writeFileSync(join(out, 'triage.md'), triageMarkdown(result));
  const summary = CATEGORIES.filter((c) => result.counts[c] > 0)
    .map((c) => `${c} ${result.counts[c]}`)
    .join(', ');
  console.log(
    `${TOOL}: ${result.entries.length} case(s)${summary ? `: ${summary}` : ''}; ${relativeTo(root, json)} and triage.md written.`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main();
  } catch (error) {
    console.error(`${TOOL}: ${error.message}`);
    process.exit(2);
  }
}
