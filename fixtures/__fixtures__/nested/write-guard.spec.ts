// Cases whose verdict fixtures/__tests__/write-guard-verdict.spec.ts reads. The address of each
// write carries NESTED_MARK in its query, which no report may repeat.
import type { Page } from '@playwright/test';
import { expect, test } from './fake-pack';

const save = (page: Page, path = '/orders') =>
  page.evaluate(
    (address) =>
      fetch(address, { method: 'POST' }).catch((error: unknown) => {
        console.error('could not save', String(error));
      }),
    `${path}?token=${process.env.NESTED_MARK}`,
  );

test('nothing else goes wrong', async ({ page }) => {
  await page.goto('/');
  await save(page);
});

test('an assertion fails because of it', async ({ page }) => {
  await page.goto('/');
  await save(page);
  await expect(page.getByText('Saved')).toBeVisible({ timeout: 100 });
});

test('the case is armed as a known gap', async ({ page }) => {
  test.info().annotations.push({ type: 'issue', description: 'LOCAL-1' });
  test.fail(true, 'LOCAL-1: the page does not save');
  await page.goto('/');
  await save(page);
  await expect(page.getByText('Saved')).toBeVisible({ timeout: 100 });
});

test('the case skips after it', async ({ page }) => {
  await page.goto('/');
  await save(page);
  test.skip(true, 'too late');
});

test('the case times out', async ({ page }) => {
  test.setTimeout(3_000);
  await page.goto('/');
  await save(page);
  await page.getByText('Saved').click();
});

for (const attempt of ['first', 'second'])
  test(`an armed case cannot sign in, ${attempt} time`, async ({ actor }) => {
    test.fail(true, 'expects to fail');
    await actor('blocked');
  });

test("an actor's page and api client", async ({ actor, request }) => {
  const { page, api } = await actor('user');
  await page.goto('/');
  await save(page, '/from-actor');
  await api.post('from-api').catch(() => undefined);
  await request.post('from-request').catch(() => undefined);
});

test('ok: reads, the declared login and a mocked write', async ({ page, actor }) => {
  await actor('user');
  await page.route('**/orders*', (route) => route.fulfill({ status: 201 }));
  await page.goto('/');
  await save(page);
});

test('ok: no service worker runs', async ({ page }) => {
  await page.goto('/');
  const running = await page.evaluate(async () => {
    await navigator.serviceWorker.register('/worker.js');
    return (await navigator.serviceWorker.getRegistrations()).length;
  });
  expect(running).toBe(0);
});

test.describe('service workers turned back on', () => {
  test.use({ serviceWorkers: 'allow' });
  test('is refused', async ({ page }) => {
    await page.goto('/');
  });
});
