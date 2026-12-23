// The triage corpus (GATE-17): a suite that fails on purpose, once per way the triage must tell
// apart, run by `npm run triage:corpus` to write the report the triage is measured on. It reaches no
// application: pages come from setContent, and a closed local port stands for an application that
// does not answer. Never part of the repository's own Playwright projects.
import { defineConfig } from '@playwright/test';

const output = process.env.TRIAGE_CORPUS_OUT ?? 'test-results/triage-corpus';

export default defineConfig({
  testDir: '.',
  outputDir: `${output}/results`,
  snapshotPathTemplate: `${output}/snapshots/{arg}{ext}`,
  fullyParallel: false,
  workers: 1,
  retries: 0,
  timeout: 5_000,
  expect: { timeout: 500 },
  use: { browserName: 'chromium', headless: true, actionTimeout: 500, trace: 'off' },
  reporter: [['json', { outputFile: `${output}/report.json` }]],
  projects: [
    { name: 'preflight-demo', testMatch: 'preflight.setup.ts' },
    { name: 'demo-chromium', testMatch: 'apps/demo/specs/**/*.spec.ts' },
  ],
});
