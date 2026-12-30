// Actors whose session is not the pack's to make: one a person saved (CORE-25) and one that is
// invented and answered by mocks (CORE-30), and the stand-in for a login page's CAPTCHA. The fake
// application answers what really reaches a server, so a request that should not leave shows in its
// `hits`.

import { randomBytes } from 'node:crypto';
import { mkdtempSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { startFakeApp, type FakeApp } from '../../helpers/__tests__/fake-app';
import { generatedPassword, type ActorProvider } from '../../helpers/actors';
import type { AppPack } from '../../helpers/app-pack';
import type { QaRuntime } from '../../helpers/config';
import { SIMULATED_FILE } from '../../helpers/simulated-session';
import { writeSavedSession } from '../../scripts/lib/saved-session.mjs';
import { createTest, expect, SESSION_ANNOTATION } from '../index';
import { runNested, type NestedResult } from './nested-run';

const provider: ActorProvider = {
  async signIn() {
    throw new Error('no script signs these actors in');
  },
  async fromSaved({ saved }) {
    const kept = saved.storageState.origins[0]?.localStorage[0]?.value ?? '';
    return { apiHeaders: { authorization: `Bearer ${kept}` } };
  },
  simulate: () => [
    { path: '/api/me', json: { username: 'invented' } },
    { path: '/graphql', operation: 'Orders', json: { data: { orders: [] } } },
  ],
};

const test = createTest(provider).extend<object, { fakeApp: FakeApp & { close(): Promise<void> } }>(
  {
    fakeApp: [
      async ({}, use) => {
        const app = await startFakeApp();
        await use(app);
        await app.close();
      },
      { scope: 'worker' },
    ],
    qa: [
      async ({ fakeApp }, use) => {
        const qa: QaRuntime = {
          source: 'test',
          environment: 'unit',
          production: false,
          productionException: null,
          devices: ['desktop-chromium'],
          pairwise: false,
          locales: [],
          accessibilityTags: [],
          testManagement: 'local',
          tracker: { keyPattern: null, issueUrl: null },
          pack: 'fake-app',
          baseUrl: fakeApp.url,
          allowWrites: true,
          writes: 'all',
          recovery: null,
          mailCatcher: null,
          performance: null,
          actors: {
            member: { session: 'saved' },
            stranger: { session: 'saved' },
            demo: { session: 'simulated' },
          },
          defaultActor: 'member',
        };
        await use(qa);
      },
      { scope: 'worker' },
    ],
    app: [
      async ({}, use) => {
        const dir = mkdtempSync(join(tmpdir(), 'fake-pack-'));
        const demo = { path: '/', localStorage: { token: { jwt: { sub: 'invented' } } } };
        writeFileSync(join(dir, SIMULATED_FILE), JSON.stringify({ demo }));
        const app: AppPack = {
          name: 'fake-app',
          version: '1.0.0',
          title: 'Fake app',
          dir,
          saved_session: { lasts_minutes: 30, run_minutes: 5 },
          captcha: { adapter: 'recaptcha-v2' },
        };
        await use(app);
      },
      { scope: 'worker' },
    ],
    authDir: [mkdtempSync(join(tmpdir(), 'auth-')), { scope: 'worker' }],
  },
);

const kinds = () =>
  test
    .info()
    .annotations.filter(({ type }) => type === SESSION_ANNOTATION)
    .map(({ description }) => description);

test('an actor whose session nobody saved says how to start one', async ({ actor }) => {
  await expect(actor('stranger')).rejects.toThrow(
    /"stranger".*has no saved session.*npm run session:save -- --pack fake-app --actor stranger/,
  );
});

test('the saved session holds its page, its storage and its API client', async ({
  actor,
  authDir,
  fakeApp,
  request,
}) => {
  const person = { username: 'person', password: generatedPassword() };
  fakeApp.accounts.set(person.username, person.password);
  const login = await request.post(`${fakeApp.url}/api/login`, { data: person });
  const value = Object.values((await login.json()) as Record<string, string>)[0] ?? '';
  writeSavedSession({
    authDir,
    environment: 'unit',
    pack: 'fake-app',
    role: 'member',
    state: {
      cookies: [],
      origins: [{ origin: fakeApp.url, localStorage: [{ name: 'token', value }] }],
      sessionStorage: [{ origin: fakeApp.url, items: { tab: 'home' } }],
    },
  });
  const member = await actor('member');
  await member.page.goto('/');
  await expect(member.page.getByText('Signed in as person')).toBeVisible();
  expect(await member.page.evaluate(() => sessionStorage.getItem('tab'))).toBe('home');
  expect((await member.api.get('api/me')).status()).toBe(200);
  expect(member.account).toBeNull();
  expect(kinds()).toEqual(['member: saved']);
});

test('a simulated actor sees the invented data, and none of its requests reach the server', async ({
  actor,
  fakeApp,
}) => {
  const before = fakeApp.hits.length;
  const { page } = await actor('demo');
  await page.goto('/');
  await expect(page.getByText('Signed in as invented')).toBeVisible();
  const orders = await page.evaluate(() =>
    fetch('/graphql', { method: 'POST', body: '{"operationName":"Orders"}' }).then((r) => r.json()),
  );
  expect(orders).toEqual({ data: { orders: [] } });
  // A mock of the case comes before the pack's answers, and may leave the answer to them.
  await page.route('**/api/me', (route) => route.fallback());
  expect(await page.evaluate(() => fetch('/api/me').then((r) => r.status))).toBe(200);
  expect(fakeApp.hits.slice(before).filter((hit) => /api|graphql/.test(hit))).toEqual([]);
  expect(kinds()).toEqual(['demo: simulated']);
});

const LOGIN = `<!doctype html><html lang="en"><head><title>Login</title>
<script src="https://www.google.com/recaptcha/api.js" async defer></script></head><body><main>
<h1>Login</h1><div class="g-recaptcha" data-sitekey="any" data-callback="passed"
data-expired-callback="over" data-error-callback="broken"></div>
<button disabled>Enter</button><p role="status"></p></main><script>
const button = document.querySelector('button');
const status = document.querySelector('[role=status]');
window.passed = () => { button.disabled = false; };
window.over = () => { button.disabled = true; status.textContent = 'Expired'; };
window.broken = () => { status.textContent = 'Unavailable'; };
button.onclick = () => fetch('/api/login', { method: 'POST', body: grecaptcha.getResponse() })
  .then((r) => { status.textContent = r.ok ? 'Welcome' : 'Refused'; });
</script></body></html>`;

const openLogin = async (page: Page, url: string) => {
  await page.route('**/login-page', (route) =>
    route.fulfill({ contentType: 'text/html', body: LOGIN }),
  );
  await page.goto(`${url}/login-page`);
};

test.describe('the CAPTCHA stand-in', () => {
  // The refused login is an answer the case asks for, not a fault of the page.
  test.use({ pageHealth: { off: 'the case makes the login refuse' } });

  test('reaches the refused login and the step after a good one, and sends neither', async ({
    page,
    captcha,
    fakeApp,
  }) => {
    const before = fakeApp.hits.length;
    const widget = await captcha.standIn(page, {
      login: { path: '/api/login', answer: { status: 401, json: {} } },
    });
    await openLogin(page, fakeApp.url);
    await widget.ready();
    const enter = page.getByRole('button', { name: 'Enter' });
    const status = page.getByRole('status');
    await expect(enter).toBeDisabled();
    await widget.solve();
    await enter.click();
    await expect(status).toHaveText('Refused');
    await widget.expire();
    await expect(status).toHaveText('Expired');
    await expect(enter).toBeDisabled();
    await widget.fail();
    await expect(status).toHaveText('Unavailable');
    widget.answerLogin({ status: 200, json: {} });
    await widget.solve();
    await enter.click();
    await expect(status).toHaveText('Welcome');
    expect(fakeApp.hits.slice(before).filter((hit) => hit.includes('login'))).toEqual([]);
  });

  test('is refused on a page that is already open', async ({ page, captcha, fakeApp }) => {
    await page.goto(`${fakeApp.url}/`);
    const login = { path: '/api/login', answer: { status: 200, json: {} } };
    await expect(captcha.standIn(page, { login })).rejects.toThrow(/before it opens the login/);
  });
});

test('a request nothing answers is not sent and fails its case, whatever the case expected', async ({}, testInfo) => {
  test.setTimeout(120_000);
  const asked: string[] = [];
  const server = createServer((incoming, response) => {
    incoming.resume();
    asked.push(`${incoming.method} ${new URL(incoming.url ?? '', 'http://nested').pathname}`);
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end('<!doctype html><title>Shop</title><link rel="icon" href="data:,">');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const mark = `mark${randomBytes(6).toString('hex')}`;
  const { results, output } = await runNested('person-sessions.spec.ts', {
    env: {
      NESTED_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      NESTED_MARK: mark,
      NESTED_OUTPUT: testInfo.outputPath('nested'),
    },
  });
  server.closeAllConnections();
  server.close();

  const report = (title: string) => {
    const result = results.get(title) as NestedResult;
    expect(result.verdict, title).toBe('unexpected');
    return result.errors[0] ?? '';
  };
  for (const title of ['nothing answers', 'nothing answers, armed as a known gap'])
    expect(report(title), title).toMatch(/no mock answered 1 request.*\n {2}GET [\d.:]+\/data\n/);
  expect(report('a mock lets the request go on')).toMatch(/GET \S+\/data\n {2}POST \S+\/more\n/);
  expect(report('the test calls the API itself')).toMatch(/GET \S+\/data\n {2}POST \S+\/data\n/);
  expect(report('a socket opens')).toMatch(/WebSocket \S+\/live\n/);
  expect(report('a mock lets the login behind the stand-in go on')).toMatch(
    /^(Error: )?CAPTCHA stand-in: .*\n {2}POST \S+\/session\n/,
  );
  expect(results.get('ok: what the site serves')?.verdict).toBe('expected');
  expect([...new Set(asked)].sort(), 'only the site itself was asked').toEqual([
    'GET /',
    'GET /texts/en.json',
  ]);
  expect(output, 'no report repeats a query').not.toContain(mark);
});
