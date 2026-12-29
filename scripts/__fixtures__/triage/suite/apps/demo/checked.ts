// The real core fixtures (fixtures/index.ts at the repository root) for the corpus cases whose
// failure one of them throws. There is no application: every context answers the demo pack's address
// from here.
import { join } from 'node:path';
import type { ActorProvider } from '../../../../../../helpers/actors';
import type { AppPack } from '../../../../../../helpers/app-pack';
import type { QaRuntime } from '../../../../../../helpers/config';
import { createTest } from '../../../../../../fixtures/index';

export { expect } from '@playwright/test';

const page = (body: string, head = '') =>
  `<!doctype html><html lang="en"><head><title>Basket</title>${head}</head><body><main><h1>Basket</h1>${body}</main></body></html>`;

/** What each path of the demo answers; anything else is a 404. */
const PAGES: Record<string, string> = {
  '/basket': page('<p>Your basket</p>'),
  '/unnamed': page('<button class="remove"></button>'),
  '/noisy': page(
    '<p>Your basket</p><script>console.error("strict mode violation: ECONNREFUSED is only a word here")</script>',
  ),
  '/unstyled': page('<p>Your basket</p>', '<link rel="stylesheet" href="/theme.css">'),
};

const provider: ActorProvider = {
  async prepareContext(context) {
    await context.route('http://demo.test/**', (route) => {
      const body = PAGES[new URL(route.request().url()).pathname];
      return body === undefined
        ? route.fulfill({ status: 404, contentType: 'text/html', body: 'not found' })
        : route.fulfill({ contentType: 'text/html', body });
    });
  },
  async signIn() {
    throw new Error('the demo has no accounts');
  },
};

export const test = createTest(provider).extend<object, { qa: QaRuntime; app: AppPack }>({
  qa: [
    async ({}, use) => {
      await use({
        source: 'the corpus',
        environment: 'corpus',
        devices: ['desktop-chromium'],
        pairwise: false,
        locales: [],
        accessibilityTags: ['wcag2a'],
        testManagement: 'local',
        tracker: { keyPattern: null, issueUrl: null },
        pack: 'demo',
        baseUrl: 'http://demo.test',
        allowWrites: true,
        recovery: null,
        mailCatcher: null,
        // No page paints this fast.
        performance: { web_vitals: { samples: 1, budgets: { 'demo-chromium': { lcp_ms: 0.001 } } } },
        actors: {},
        defaultActor: 'anonymous',
      });
    },
    { scope: 'worker' },
  ],
  app: [
    async ({}, use) => {
      await use({ name: 'demo', version: '1.0.0', title: 'Demo', dir: join(__dirname) });
    },
    { scope: 'worker' },
  ],
});
