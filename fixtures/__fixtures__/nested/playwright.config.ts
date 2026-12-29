// Runs one of the suites of this folder, whose cases fail on purpose, from the unit tests in
// fixtures/__tests__/ (`runNested`): what a fixture's teardown does to a verdict can only be read
// from a run's report. Never part of `npm run gates` by itself.
import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: '.',
  timeout: 15_000,
  workers: 1,
  reporter: 'json',
  outputDir: process.env.NESTED_OUTPUT,
  use: { trace: 'off', screenshot: 'off' },
});
