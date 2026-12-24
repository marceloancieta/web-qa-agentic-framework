#!/usr/bin/env node
/**
 * Fetches the reports of the latest finished run of the CI workflow on `main`, for the weekly model
 * summary of its failures (.github/workflows/triage-summary.yml, ADR 0016).
 *
 *   npm run ci:latest-reports
 *
 * It reads GitHub through `gh`, with GH_TOKEN (`actions: read` is enough) and GITHUB_REPOSITORY, and
 * extracts the run's `reports` artifact into reports/latest-main/, emptied first. Which runs count is
 * `candidateRuns` of scripts/ci-previous-vitals.mjs: this repository's own, from a push or on
 * demand. Only the latest one is read, since the triage reads the sources of the checkout beside it.
 *
 * Exit codes: 0 fetched; 1 there is no such run or artifact, or GitHub did not answer.
 */

import { existsSync, mkdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { BASELINE, candidateRuns, ghClient } from './ci-previous-vitals.mjs';
import { REPO_ROOT } from './lib/cli.mjs';

/** The artifact of the workflow's report job, and where it is extracted. */
export const ARTIFACT = 'reports';
export const FOLDER = 'reports/latest-main';
/** The artifact holds the reports of a whole run, tens of megabytes: one call may take this long. */
export const DOWNLOAD_MS = 300_000;

/** Fetch the latest run's reports into `out`: the run. Throws with the reason when it cannot. */
export function fetchLatest({ repository, out, gh }) {
  if (!repository) throw new Error('GITHUB_REPOSITORY is not set');
  const { workflow, branch } = BASELINE;
  const listing = JSON.parse(
    gh([
      'api',
      `repos/${repository}/actions/workflows/${workflow}/runs?branch=${branch}&status=completed&per_page=50`,
    ]),
  );
  const [run] = candidateRuns(listing.workflow_runs ?? [], { repository, runNumber: Infinity });
  if (!run) throw new Error(`no finished run on ${branch}`);
  rmSync(out, { recursive: true, force: true });
  mkdirSync(out, { recursive: true });
  gh([
    ...['run', 'download', String(run.id), '--repo', repository],
    ...['--name', ARTIFACT, '--dir', out],
  ]);
  if (!existsSync(join(out, 'reports', 'playwright.json')))
    throw new Error(`the ${ARTIFACT} of run ${run.id} hold no reports/playwright.json`);
  return run;
}

function main() {
  try {
    const run = fetchLatest({
      repository: process.env.GITHUB_REPOSITORY,
      out: join(REPO_ROOT, FOLDER),
      gh: ghClient({ searchMs: DOWNLOAD_MS, callMs: DOWNLOAD_MS }),
    });
    console.log(`ci-latest-reports: run ${run.id} (${run.head_sha}), in ${FOLDER}/.`);
  } catch (error) {
    console.error(`ci-latest-reports: no reports: ${error.message}.`);
    process.exitCode = 1;
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
