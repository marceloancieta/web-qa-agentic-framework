// The configuration of the evidence suite: what the repository's own takes from the helpers (the
// recording options, the global setup, the redaction reporter last), with every report written to
// the folder evidence-run.spec.ts gives.

import { join } from 'node:path';
import { defineConfig } from '@playwright/test';
import { pageRecording } from '../../../helpers/page-evidence';

const out = process.env.EVIDENCE_OUT ?? 'test-results/evidence-suite';

export default defineConfig({
  testDir: __dirname,
  testMatch: '*.suite.ts',
  outputDir: join(out, 'results'),
  globalSetup: '../../../helpers/require-redaction.ts',
  snapshotPathTemplate: join(out, 'baselines', '{arg}{ext}'),
  // In a pull request the reports would hold its diff, and so the source of the tests that read them.
  captureGitInfo: { commit: false, diff: false },
  workers: 1,
  timeout: 15_000,
  expect: { timeout: 500 },
  use: { browserName: 'chromium', ...pageRecording() },
  reporter: [
    ['list'],
    ['html', { open: 'never', outputFolder: join(out, 'html') }],
    ['allure-playwright', { resultsDir: join(out, 'allure') }],
    ['json', { outputFile: join(out, 'report.json') }],
    ['blob', { outputDir: join(out, 'blob') }],
    ['junit', { outputFile: join(out, 'junit.xml') }],
    ['../../../helpers/redact-reporter.ts'],
  ],
  projects: [{ name: 'evidence' }],
});
