// Runs the start-up race sweep of one route for `npm run lanes:races` (scripts/race-lane.mjs), which
// sets RACES_ENV. It is no part of the suite: its report is the file it writes.
import { join } from 'node:path';
import { defineConfig } from '@playwright/test';
import { loadAppPack } from '../../helpers/app-pack';
import { loadLocalEnvFile, loadRuntime, REPO_ROOT } from '../../helpers/config';
import { DEVICE_PROJECTS, deviceUse, type DeviceName } from '../../helpers/devices';
import { racesPlan } from './plan';

loadLocalEnvFile();
const { pack, device, limitMs } = racesPlan();
const name = device as DeviceName;

export default defineConfig({
  testMatch: 'races.spec.ts',
  outputDir: join(REPO_ROOT, 'test-results', 'races'),
  // The limit stops new visits; the last one still has to end.
  timeout: limitMs + 120_000,
  workers: 1,
  captureGitInfo: { commit: false, diff: false },
  globalSetup: '../../helpers/require-redaction.ts',
  reporter: [['dot'], ['../../helpers/redact-reporter.ts']],
  projects: [
    {
      name: `${pack}-${device}`,
      metadata: { pack, device, formFactor: DEVICE_PROJECTS[name].formFactor },
      use: {
        ...deviceUse(name),
        baseURL: `${loadRuntime(pack).baseUrl}/`,
        testIdAttribute:
          loadAppPack(join(REPO_ROOT, 'apps', pack)).testIdAttribute ?? 'data-testid',
        trace: 'off',
        screenshot: 'off',
        video: 'off',
      },
    },
  ],
});
