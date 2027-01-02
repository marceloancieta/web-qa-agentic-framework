// A known defect that appears only sometimes (ADR 0023). `knownGap` arms `test.fail`, so a run in
// which the defect stays away turns red. Here the case is expected to pass, and its failure counts as
// the known defect only when it carries the defect's signal:
//
//     await intermittentGap(
//       'LOCAL-94',
//       'the page reads its settings before they arrive',
//       { page: /uncaught-error: .*reading 'currency'/ },
//       { until: '2027-03-31', limit: 5 },
//     );
//
// Any other failure stays red: another error, a timeout of the whole case, a stopped write. So does
// the defect itself, once its last day has passed or it appeared more often than `limit`.
//
// The verdict is taken when the case has ended (`settleIntermittentGaps`, called by the core's
// fixtures), since the page health guard reports only then.

import { stripVTControlCharacters } from 'node:util';
import { test, type TestInfo } from '@playwright/test';
import * as allure from 'allure-js-commons';
import { checkOf } from '../scripts/lib/check-reports.mjs';
import { describeDevices, GAP_ELSEWHERE } from '../scripts/lib/gap-devices.mjs';
import {
  countAppearances,
  INTERMITTENT_ANNOTATION,
  INTERMITTENT_LABEL,
  INTERMITTENT_OVER,
  intermittentLabel,
  intermittentNote,
  isExpired,
  termProblems,
} from '../scripts/lib/intermittent-gaps.mjs';
import { RUN_ID_VARIABLE } from '../scripts/lib/log.mjs';
import { readResultsOf } from '../scripts/lib/results.mjs';
import { gapExists, issueUrl } from './case-meta';
import { loadSettings } from './config';
import type { HealthProblem } from './page-health';

/** What tells the known defect from any other failure. At least one of the two, as text or pattern. */
export interface DefectSignal {
  /** Every error of the case holds it. Without it, no error but the page health report is accepted. */
  error?: string | RegExp;
  /**
   * A page health problem of the case holds it, as the guard's report writes it: `kind: detail`,
   * such as `failed-request: POST http://shop/api/orders: 500`. When the guard is what failed the
   * case, every problem it lists does.
   */
  page?: string | RegExp;
}

export interface IntermittentTerms {
  /** The last day the arm holds, YYYY-MM-DD; after it the case fails until someone decides again. */
  until: string;
  /** How many appearances are accepted among the results this folder keeps. */
  limit: number;
  /** The devices the defect exists on, as in `knownGap`; elsewhere the case is not armed. */
  on?: readonly string[];
}

interface Arm {
  key: string;
  why: string;
  url: string;
  signal: DefectSignal;
  terms: IntermittentTerms;
}

const arms = new WeakMap<TestInfo, Arm[]>();
const pageProblems = new WeakMap<TestInfo, string[]>();

const holds = (text: string, pattern: string | RegExp) =>
  typeof pattern === 'string' ? text.includes(pattern) : text.search(pattern) !== -1;

/** What is wrong with a signal, or null. One that fits anything would excuse every failure. */
export function signalProblem(signal: DefectSignal): string | null {
  const given = [signal?.error, signal?.page].filter((pattern) => pattern !== undefined);
  if (given.length === 0) return 'the signal names no `error` and no `page` problem';
  if (given.some((pattern) => holds('', pattern))) return 'the signal fits every failure';
  return null;
}

/** Arm the case for a defect that appears only sometimes, right before the action that shows it. */
export async function intermittentGap(
  key: string,
  why: string,
  signal: DefectSignal,
  terms: IntermittentTerms,
): Promise<void> {
  const { tracker, source } = loadSettings();
  const url = issueUrl(tracker, key, source, 'intermittentGap');
  const [problem] = [signalProblem(signal), ...termProblems(terms)].filter(Boolean);
  if (problem) throw new Error(`intermittentGap('${key}'): ${problem}.`);
  const info = test.info();
  if (terms.on && !gapExists(key, terms.on, info.project.metadata, 'intermittentGap')) {
    info.annotations.push({
      type: GAP_ELSEWHERE,
      description: `${key}: ${describeDevices(terms.on)}`,
    });
    return;
  }
  if (isExpired(terms.until))
    throw new Error(
      `${INTERMITTENT_OVER}${key} was accepted until ${terms.until}. Fix it, or triage it again and ` +
        'give the arm a new date.',
    );
  arms.set(info, [...(arms.get(info) ?? []), { key, why, url, signal, terms }]);
}

/** Keep what the page health guard found, for the signal of an armed case. */
export function notePageProblems(info: TestInfo, problems: readonly HealthProblem[]): void {
  const lines = problems.map(({ kind, detail }) => `${kind}: ${detail}`);
  pageProblems.set(info, [...(pageProblems.get(info) ?? []), ...lines]);
}

/**
 * Whether these errors are the defect of `signal`: `errors` are the messages of a case that failed,
 * `problems` what the page health guard found in it, as `kind: detail`.
 */
export function carriesSignal(
  signal: DefectSignal,
  errors: readonly string[],
  problems: readonly string[],
): boolean {
  const { error, page } = signal;
  const fromGuard = (message: string) => checkOf(message) === 'page-health';
  if (errors.length === 0) return false;
  if (page !== undefined && !problems.some((problem) => holds(problem, page))) return false;
  return errors.every((message) =>
    fromGuard(message)
      ? page !== undefined && problems.every((problem) => holds(problem, page))
      : error !== undefined && holds(message, error),
  );
}

/**
 * Settle an armed case once everything else has ended: a failure that carries the signal is the one
 * the case expects, until the defect has appeared more often than its limit. Both outcomes are
 * recorded, so the report says how often it appeared.
 */
export async function settleIntermittentGaps(
  info: TestInfo,
  identity: string | null,
  resultsDir: string,
): Promise<void> {
  const armed = arms.get(info) ?? [];
  if (armed.length === 0 || info.status === 'skipped') return;
  const errors = info.errors.map(({ message, value }) =>
    stripVTControlCharacters(message ?? value ?? ''),
  );
  const problems = pageProblems.get(info) ?? [];
  // A whole case that timed out, or one armed with test.fail too, is not for this arm to judge.
  const judged = info.status === 'failed' && info.expectedStatus === 'passed';
  const found = judged
    ? armed.find(({ signal }) => carriesSignal(signal, errors, problems))
    : undefined;
  const results = identity ? readResultsOf(resultsDir, identity) : [];
  for (const arm of armed) {
    const { key, why, url, terms } = arm;
    const appeared = arm === found;
    const count = countAppearances(results, {
      identity: identity ?? '',
      key,
      current: { run: process.env[RUN_ID_VARIABLE], appeared },
    });
    info.annotations.push({
      type: INTERMITTENT_ANNOTATION,
      description: intermittentNote({ key, why, appeared, ...terms, count }),
    });
    await allure.label(INTERMITTENT_LABEL, intermittentLabel(key, appeared));
    if (!appeared) continue;
    await allure.issue(url, key);
    info.annotations.push({ type: 'issue', description: key });
    if (count.appearances > terms.limit)
      info.errors.unshift({
        message:
          `${INTERMITTENT_OVER}${key} appeared ${count.appearances} times in the results this ` +
          `folder keeps, and ${terms.limit} are accepted. Fix it, or triage it again and change the limit.`,
      });
    else info.expectedStatus = 'failed';
  }
}
