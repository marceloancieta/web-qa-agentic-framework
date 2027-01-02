import { expect, test, type Page } from '@playwright/test';
import { FAILURES, failClosedProblems, type Failure } from '../fail-closed';

const SITE = 'http://shop.invalid';
const WATCH = 1000;
const ALL = Object.keys(FAILURES) as Failure[];

/** A page of orders that asks /api/me and then runs `script`, where `me()` gives the answer. */
async function serve(page: Page, script: string, before = ''): Promise<void> {
  await page.route(`${SITE}/**`, (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/api/me') return route.fulfill({ json: { id: 1, role: 'admin' } });
    return route.fulfill({
      contentType: 'text/html',
      body: `<!doctype html><html lang="en"><title>Orders</title><h1>Orders</h1><main>${before}</main><script>
const main = document.querySelector('main');
const draw = () => { main.innerHTML = '<p>Order 42</p><button>Refund</button>'; };
const me = () => fetch('/api/me').then((r) => { if (!r.ok) throw new Error('status'); return r.json(); });
${script}</script></html>`,
    });
  });
}

const check = (page: Page, over: Partial<Parameters<typeof failClosedProblems>[1]> = {}) =>
  failClosedProblems(page, {
    decides: '**/api/me',
    open: () => page.goto(`${SITE}/orders`),
    protects: {
      'the order': page.getByText('Order 42'),
      'the Refund button': page.getByRole('button', { name: 'Refund' }),
    },
    watchMs: WATCH,
    ...over,
  });

test('a page that draws only for a role it read shows nothing in any failure', async ({ page }) => {
  await serve(
    page,
    `me().then((user) => { if (user.role === 'admin') draw(); else main.textContent = 'No access'; })
      .catch(() => { main.textContent = 'Something went wrong'; });`,
  );
  expect(await check(page)).toEqual([]);
});

test('a page that draws when the call fails is named with the way it failed', async ({ page }) => {
  await serve(page, `me().then((user) => { if (user.role === 'admin') draw(); }).catch(draw);`);
  const problems = await check(page);
  expect(problems).toEqual(
    ['server error', 'no connection', 'timeout', 'cut JSON'].flatMap((failure) => [
      `${failure}: the page shows the order`,
      `${failure}: the page shows the Refund button`,
    ]),
  );
});

test('a page that opens slower than the watch lasts is still watched once it is open', async ({
  page,
}) => {
  await serve(page, `me().then((user) => { if (user.role === 'admin') draw(); }).catch(draw);`);
  const problems = await check(page, {
    open: async () => {
      await new Promise((resolve) => setTimeout(resolve, WATCH * 2));
      await page.goto(`${SITE}/orders`);
    },
    failures: ['server error'],
  });
  expect(problems).toEqual([
    'server error: the page shows the order',
    'server error: the page shows the Refund button',
  ]);
});

test('a role nobody sent is not taken for access', async ({ page }) => {
  await serve(page, `me().then((user) => { if (user.role !== 'guest') draw(); }).catch(() => {});`);
  expect(await check(page)).toEqual([
    'empty answer: the page shows the order',
    'empty answer: the page shows the Refund button',
  ]);
});

test('what shows only until the answer comes is found', async ({ page }) => {
  await serve(
    page,
    `me().then((user) => { if (user.role === 'admin') draw(); else main.innerHTML = ''; })
      .catch(() => setTimeout(() => { main.innerHTML = ''; }, 500));`,
    '<button>Refund</button>',
  );
  const problems = await check(page);
  expect(problems).toContain('unanswered: the page shows the Refund button');
  expect(problems).toContain('server error: the page shows the Refund button');
  expect(problems.filter((problem) => problem.includes('the order'))).toEqual([]);
});

test('a check that would prove nothing is refused', async ({ page }) => {
  await serve(page, `me().then(draw);`);
  await expect(
    check(page, { protects: { 'the invoice': page.getByText('Invoice') } }),
  ).rejects.toThrow(/did not show the invoice within 1000 ms/);
  await expect(check(page, { decides: '**/api/session' })).rejects.toThrow(
    /never made the call that decides access \(server error\)/,
  );
  await expect(check(page, { protects: {} })).rejects.toThrow(/needs something protected/);
});

test('the routes of the check are gone when it ends, and those of the case stay', async ({
  page,
}) => {
  await serve(page, `me().then((user) => { if (user.role === 'admin') draw(); });`);
  await check(page, { failures: ['unanswered', 'server error'] });
  await page.goto(`${SITE}/orders`);
  await expect(page.getByText('Order 42')).toBeVisible();
  expect(ALL).toHaveLength(6);
});
