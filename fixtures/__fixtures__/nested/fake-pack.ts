// The core fixtures over a pack made up for the nested suites: the server the outer test started,
// one existing account, and what the environment lets it write.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { ActorProvider } from '../../../helpers/actors';
import type { AppPack } from '../../../helpers/app-pack';
import type { QaRuntime } from '../../../helpers/config';
import type { ProductionException } from '../../../scripts/lib/production.mjs';
import { writeMode } from '../../../scripts/lib/write-policy.mjs';
import { createTest } from '../../index';

const url = process.env.NESTED_URL as string;

process.env.NESTED_USER = 'ana';
process.env.NESTED_PASSWORD = `pass-${process.pid}`;

const provider: ActorProvider = {
  async signIn({ api, role }) {
    // The role `blocked` signs in through a request the pack does not declare.
    await api.post(role === 'blocked' ? 'undeclared-login' : 'login');
    return { storageState: { cookies: [], origins: [] } };
  },
};

const existing = {
  account: 'existing',
  username_env: 'NESTED_USER',
  password_env: 'NESTED_PASSWORD',
} as const;

export interface NestedOptions {
  allowWrites: boolean | 'declared';
  /** Set, the environment is production; null for one without an exception. */
  exception: ProductionException | null | undefined;
}

export const test = createTest(provider).extend<object, NestedOptions>({
  allowWrites: [false, { scope: 'worker', option: true }],
  exception: [undefined, { scope: 'worker', option: true }],
  authDir: [mkdtempSync(join(tmpdir(), 'nested-auth-')), { scope: 'worker' }],
  settingsDir: [process.env.NESTED_SETTINGS ?? '', { scope: 'worker' }],
  resultsDir: [process.env.NESTED_RESULTS ?? '', { scope: 'worker' }],
  baseURL: `${url}/`,
  qa: [
    async ({ allowWrites, exception }, use) => {
      const qa: QaRuntime = {
        source: 'nested',
        environment: 'shared',
        production: exception !== undefined,
        productionException: exception ?? null,
        devices: ['desktop-chromium'],
        pairwise: false,
        locales: [],
        accessibilityTags: [],
        testManagement: 'local',
        tracker: { keyPattern: null, issueUrl: null },
        pack: 'shop',
        baseUrl: url,
        allowWrites: allowWrites !== false,
        writes: writeMode(allowWrites),
        recovery: null,
        performance: null,
        mailCatcher: null,
        actors: { user: existing, blocked: existing },
        defaultActor: 'user',
      };
      await use(qa);
    },
    { scope: 'worker' },
  ],
  app: [
    async ({}, use) => {
      const app: AppPack = {
        name: 'shop',
        version: '1',
        title: 'Shop',
        dir: tmpdir(),
        writes: {
          always: [{ method: 'POST', path: '/login', reason: 'signing in changes no data' }],
          declared: [{ method: 'PUT', path: '/setting', reason: 'the case puts it back' }],
        },
      };
      await use(app);
    },
    { scope: 'worker' },
  ],
});

export { expect } from '../../index';
