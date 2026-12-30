// Cases whose verdict fixtures/__tests__/person-sessions.spec.ts reads: what a simulated session and
// a CAPTCHA stand-in do with a request nothing answers.
import { mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { SIMULATED_FILE } from '../../../helpers/simulated-session';
import { expect, test as base } from './fake-pack';

const test = base.extend({
  qa: [
    async ({ qa }, use) => use({ ...qa, actors: { demo: { session: 'simulated' } } }),
    { scope: 'worker' },
  ],
  app: [
    async ({ app }, use) => {
      const dir = mkdtempSync(join(tmpdir(), 'nested-pack-'));
      const demo = { path: '/', cookies: { signed_in: '1' }, site_data: ['/texts/*'] };
      writeFileSync(join(dir, SIMULATED_FILE), JSON.stringify({ demo }));
      await use({ ...app, dir, captcha: { adapter: 'recaptcha-v2' } });
    },
    { scope: 'worker' },
  ],
});

const ask = (page: Page, path: string, method = 'GET') =>
  page.evaluate(
    ([address, verb]) =>
      fetch(address, { method: verb }).then(
        () => 'answered',
        () => 'stopped',
      ),
    [`${path}?token=${process.env.NESTED_MARK}`, method] as const,
  );

test('nothing answers', async ({ actor }) => {
  const { page } = await actor('demo');
  await page.goto('/');
  expect(await ask(page, '/data')).toBe('stopped');
});

test('nothing answers, armed as a known gap', async ({ actor }) => {
  test.fail(true, 'LOCAL-1');
  const { page } = await actor('demo');
  await page.goto('/');
  await ask(page, '/data');
  expect(1).toBe(2);
});

test('a mock lets the request go on', async ({ actor }) => {
  const { page } = await actor('demo');
  await page.route('**/data*', (route) => route.continue());
  await page.route('**/more*', async (route) => route.fulfill({ response: await route.fetch() }));
  await page.goto('/');
  expect(await ask(page, '/data')).toBe('stopped');
  expect(await ask(page, '/more', 'POST')).toBe('stopped');
});

test('the test calls the API itself', async ({ actor }) => {
  const { page, api } = await actor('demo');
  await expect(api.get('data')).rejects.toThrow(/no real session/);
  await expect(page.request.post('/data')).rejects.toThrow(/no real session/);
});

test('a socket opens', async ({ actor }) => {
  const { page } = await actor('demo');
  await page.goto('/');
  await page.evaluate(
    () =>
      new Promise((done) => {
        new WebSocket(`ws://${location.host}/live`).addEventListener('close', done);
      }),
  );
});

test('ok: what the site serves', async ({ actor }) => {
  const { page } = await actor('demo');
  await page.goto('/');
  expect(await ask(page, '/texts/en.json')).toBe('answered');
});

test('a mock lets the login behind the stand-in go on', async ({ page, captcha }) => {
  const answer = { status: 200, json: {} };
  await captcha.standIn(page, { login: { path: '/session', answer } });
  await page.route('**/session*', (route) => route.continue());
  await page.goto('/');
  expect(await ask(page, '/session', 'POST')).toBe('stopped');
});
