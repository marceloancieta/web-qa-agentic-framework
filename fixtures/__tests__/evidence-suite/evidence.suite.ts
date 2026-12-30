// A suite that fails on purpose, once per way a case can fail, on a signed-in page full of invented
// personal data. evidence-run.spec.ts runs it in a process of its own and reads everything the run
// wrote. It is no part of the unit project: its name does not end in .spec.ts.

import { mkdtempSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { attachJson, attachScreenshot, attachText } from '../../../helpers/evidence';
import { rememberSecret } from '../../../helpers/run-secrets';
import { createTest, expect } from '../../index';
import { PAGE_TEXT } from './page-text';

/** The invented values, made by the spec that starts this suite. */
const values = JSON.parse(process.env.EVIDENCE_VALUES ?? '{}') as Record<string, string>;
const value = (name: string): string => values[name] ?? '';

// The account number is split between elements, as a page that sets part of it in bold does.
const account = value('account').split(' ');
const PAGE = `<!doctype html><html lang="en"><head><title>Account</title></head><body><main>
<h1>Account</h1><p>Your order is ready: true</p><p>${PAGE_TEXT}</p>
<p id="mail"></p><p id="document">${value('documentShown')}</p><p>${value('phone')}</p>
<p>${account[0]} <b>${account[1]}</b> <span>${account[2]}</span></p>
<label>Note <input id="note"></label></main><script>
const profile = JSON.parse(localStorage.getItem('profile'));
document.getElementById('mail').textContent = profile ? profile.email : 'nobody';
fetch('/api/me', { headers: { authorization: 'Bearer ' + localStorage.getItem('token') } });
</script></body></html>`;

const test = createTest({
  // A session saved earlier: the provider returns it and names none of its values as secrets.
  async signIn({ qa }) {
    rememberSecret(value('document'), {
      forms: (plain) => [plain.replace(/^(\d\d)(\d{3})(\d{3})/, '$1.$2.$3-'), plain.toLowerCase()],
    });
    const { hostname } = new URL(qa.baseUrl);
    const profile = {
      email: value('email'),
      theme: 'dark',
      auth: { access_token: value('access'), session_note: value('quoted') },
    };
    return {
      storageState: {
        cookies: [
          {
            name: 'session',
            value: value('cookie'),
            domain: hostname,
            path: '/',
            expires: -1,
            httpOnly: true,
            secure: false,
            sameSite: 'Lax',
          },
        ],
        origins: [
          {
            origin: qa.baseUrl,
            localStorage: [
              { name: 'token', value: value('local') },
              { name: 'profile', value: JSON.stringify(profile) },
              { name: 'consent', value: 'true' },
            ],
          },
        ],
      },
      sessionStorage: [{ origin: qa.baseUrl, items: { bid: '7', cart_token: value('tab') } }],
    };
  },
}).extend<object, { site: string }>({
  site: [
    async ({}, use) => {
      const server = createServer((request, response) => {
        const isPage = request.url === '/';
        response.setHeader('content-type', isPage ? 'text/html' : 'application/json');
        const me = { email: value('email'), account: Number(account.join('')), items: 3 };
        response.end(isPage ? PAGE : JSON.stringify(me));
      });
      await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
      await use(`http://127.0.0.1:${(server.address() as AddressInfo).port}`);
      server.close();
    },
    { scope: 'worker' },
  ],
  qa: [
    async ({ site }, use) =>
      use({
        source: 'test',
        environment: 'unit',
        devices: ['desktop-chromium'],
        pairwise: false,
        locales: [],
        accessibilityTags: [],
        testManagement: 'local',
        tracker: { keyPattern: null, issueUrl: null },
        pack: 'demo',
        baseUrl: site,
        allowWrites: true,
        writes: 'all',
        production: false,
        productionException: null,
        recovery: null,
        mailCatcher: null,
        performance: null,
        actors: {
          member: {
            account: 'existing',
            username_env: 'EVIDENCE_USER',
            password_env: 'EVIDENCE_WORD',
          },
        },
        defaultActor: 'member',
      }),
    { scope: 'worker' },
  ],
  app: [
    async ({}, use) =>
      use({
        name: 'demo',
        version: '1.0.0',
        title: 'Demo',
        dir: __dirname,
        secret_keys: ['bid'],
        identity_fields: ['email', 'consent'],
        evidence_patterns: [
          { name: 'phone', pattern: '\\+\\d{2}(?: ?\\d{3}){3}\\b' },
          { name: 'account', pattern: '\\b\\d{4} ?\\d{4} ?\\d{4}\\b' },
        ],
      }),
    { scope: 'worker' },
  ],
  authDir: [mkdtempSync(join(tmpdir(), 'evidence-auth-')), { scope: 'worker' }],
});

test('a wrong value', async ({ actor }) => {
  const { page } = await actor();
  await page.goto('/');
  await page.getByLabel('Note').fill('the answer is true');
  await expect(page.getByRole('heading')).toHaveText('Another page');
});

test('a personal value that differs from the expected one by a letter', async ({ actor }) => {
  const { page } = await actor();
  await page.goto('/');
  // The diff of the message colours the letter, which splits the value.
  await expect(page.locator('#mail')).toHaveText(value('email').replace('mail.', 'mall.'));
});

test('an element that is not there', async ({ actor }) => {
  const { page } = await actor();
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Pay' })).toBeVisible();
});

test('an armed known gap', async ({ actor }) => {
  test.fail();
  const { page } = await actor();
  await page.goto('/');
  await expect(page.getByRole('button', { name: 'Pay' })).toBeVisible();
});

test('a case that runs out of time', async ({ actor }) => {
  test.setTimeout(3_000);
  const { page } = await actor();
  await page.goto('/');
  await page.getByRole('button', { name: 'Pay' }).click();
});

test('an error of the case itself, on the page fixture', async ({ page, site }) => {
  await page.goto(site);
  await expect(page.locator('#mail')).toHaveText('nobody');
  throw new Error(`no order for ${value('phone')}`);
});

test('what a case attaches and prints', async ({ actor, redaction }, testInfo) => {
  const { page } = await actor();
  await page.goto('/');
  await attachJson(testInfo, 'state', { saved: await page.context().storageState() }, redaction);
  await attachText(testInfo, 'note', `call ${value('phone')} about order 1042`, redaction);
  await testInfo.attach('unredacted', { body: `${value('phone')} ${value('email')}` });
  await attachScreenshot(testInfo, page, 'page');
  console.log(`called ${value('phone')} about order 1042`);
  expect(1).toBe(2);
});

// Only for the spec that asks for it: the redaction cannot open the file, and the case passes.
if (process.env.EVIDENCE_UNREADABLE) {
  test('an attachment nothing can read', async ({ actor }, testInfo) => {
    await actor();
    await testInfo.attach('broken', { body: 'PK\u0003\u0004 is no archive' });
  });
}

test('a visual check with no baseline', async ({ actor, visual }) => {
  const { page } = await actor();
  await page.goto('/');
  await visual.expectToMatch(page, 'account.png');
});
