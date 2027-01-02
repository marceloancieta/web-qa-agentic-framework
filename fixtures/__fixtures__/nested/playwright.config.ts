// Runs one of the suites of this folder, whose cases fail on purpose, from the unit tests in
// fixtures/__tests__/ (`runNested`): what a fixture's teardown does to a verdict can only be read
// from a run's report. Never part of `npm run gates` by itself.
import { defineConfig } from '@playwright/test';
import type { NestedOptions } from './fake-pack';

const exception = {
  reason: 'the account exists for these cases',
  allowed_by: 'the product owner',
  expires: '2999-12-31',
};

// What the pack's entry says in each project of production.spec.ts.
const production: Record<string, Partial<NestedOptions>> = {
  '@declared': { allowWrites: 'declared', exception },
  '@no-exception': { allowWrites: 'declared', exception: null },
  '@expired': { allowWrites: 'declared', exception: { ...exception, expires: '2020-01-31' } },
  '@everything': { allowWrites: true, exception },
  '@read': { allowWrites: false, exception: null },
};

export default defineConfig<object, NestedOptions>({
  projects: [
    { name: 'reads', testMatch: 'write-guard.spec.ts' },
    { name: 'intermittent', testMatch: 'intermittent.spec.ts' },
    { name: 'sessions', testMatch: 'person-sessions.spec.ts', use: { allowWrites: true } },
    { name: 'settings', testMatch: 'settings*.spec.ts', use: { allowWrites: 'declared' } },
    ...Object.entries(production).map(([tag, use]) => ({
      name: tag,
      testMatch: 'production.spec.ts',
      grep: new RegExp(`${tag}$`),
      use,
    })),
  ],
  testDir: '.',
  timeout: 15_000,
  workers: 1,
  // With NESTED_RESULTS the run leaves Allure results too, as a run of the suite does.
  reporter: [
    ['json'],
    ...(process.env.NESTED_RESULTS
      ? [['allure-playwright', { resultsDir: process.env.NESTED_RESULTS }] as const]
      : []),
  ],
  // In a pull request the report would hold its diff, and so the source of the tests that read it.
  captureGitInfo: { commit: false, diff: false },
  outputDir: process.env.NESTED_OUTPUT,
  use: { trace: 'off', screenshot: 'off' },
});
