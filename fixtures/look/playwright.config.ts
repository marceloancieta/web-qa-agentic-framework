// Runs one look at a page for `npm run app:look` (scripts/look.mjs), which sets LOOK_ENV. It is no
// part of the suite: the look is the only thing it runs, and its report is the folder it writes.
import { defineConfig } from '@playwright/test';
import { loadLocalEnvFile } from '../../helpers/config';
import { deviceUse, type DeviceName } from '../../helpers/devices';
import { lookPlan } from './plan';

loadLocalEnvFile();
const plan = lookPlan();

export default defineConfig({
  testMatch: 'look.spec.ts',
  outputDir: plan.dir,
  // Each step waits for its control and for the page to settle.
  timeout: 90_000 + plan.steps.length * 45_000,
  workers: 1,
  captureGitInfo: { commit: false, diff: false },
  globalSetup: '../../helpers/require-redaction.ts',
  // Printed by the script only when the run failed; what the look kept is in its folder.
  reporter: [['dot'], ['../../helpers/redact-reporter.ts']],
  use: {
    ...deviceUse(plan.device as DeviceName),
    headless: !plan.headed,
    trace: 'off',
    screenshot: 'off',
    video: 'off',
  },
});
