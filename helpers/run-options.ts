// Options of one run that come from the environment rather than from qa-config, because they
// change how a run is watched or read, not what qa-config says of the application.

import type { ReporterDescription } from '@playwright/test';
import { FAULT_LANE_ENV } from '../scripts/lib/tags.mjs';

/** Room the test timeout keeps for slowed actions: a case with more actions than this times out. */
export const SLOWED_ACTIONS = 100;

/**
 * QA_SLOWMO: milliseconds the browser waits before each action, so a headed run can be followed by
 * eye. Unset or 0 means full speed; anything else than a whole number is refused.
 */
export function slowMoMs(env: NodeJS.ProcessEnv = process.env): number {
  const raw = env.QA_SLOWMO ?? '0';
  const value = Number(raw);
  if (raw.trim() === '' || !Number.isInteger(value) || value < 0) {
    throw new Error(`QA_SLOWMO must be a whole number of milliseconds, such as 800, got "${raw}".`);
  }
  return value;
}

/**
 * The JSON report of a run, which the quality gate reads: QA_JSON_REPORT, or reports/playwright.json
 * relative to the repository.
 */
export function jsonReportFile(env: NodeJS.ProcessEnv = process.env): string {
  return env.QA_JSON_REPORT || 'reports/playwright.json';
}

/** The folder of the Allure results, relative to the repository. It keeps those of every run. */
export const ALLURE_RESULTS = 'allure-results';

/**
 * The reporters whose results test management reads (scripts/tm). A fault run (ADR 0017) fails on
 * purpose, so it is no run of the product and writes none.
 */
export function productResultsReporters(
  env: NodeJS.ProcessEnv = process.env,
): ReporterDescription[] {
  if (env[FAULT_LANE_ENV]) return [];
  const run = env.QA_RUN_ID;
  return [
    [
      'allure-playwright',
      // Every result says which run it is of, a sweep's too, so scripts/run-results.mjs and
      // scripts/tm tell apart the runs the folder keeps.
      { resultsDir: ALLURE_RESULTS, ...(run ? { globalLabels: { run } } : {}) },
    ],
  ];
}

/** What the JSON report of a fault run says it is, so the quality gate refuses it. */
export function faultRunMetadata(env: NodeJS.ProcessEnv = process.env): { standIns?: string } {
  const standIns = env[FAULT_LANE_ENV];
  return standIns ? { standIns } : {};
}

/** The test timeout for a run: the base, plus the time slowed actions take. */
export function testTimeoutMs(baseMs: number, slowMo: number): number {
  return baseMs + slowMo * SLOWED_ACTIONS;
}
