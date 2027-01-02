// Cases whose verdict fixtures/__tests__/intermittent-verdict.spec.ts reads: each is armed for a
// defect that appears only sometimes, and fails or passes in its own way.
import type { Page } from '@playwright/test';
import {
  intermittentGap,
  type DefectSignal,
  type IntermittentTerms,
} from '../../../helpers/intermittent-gap';
import { expect, test } from './fake-pack';

const terms: IntermittentTerms = { until: '2999-12-31', limit: 2 };
const arm = (signal: DefectSignal, more: Partial<IntermittentTerms> = {}) =>
  intermittentGap('LOCAL-1', 'the list comes late', signal, { ...terms, ...more });

const fetchFrom = (page: Page, path: string) =>
  page.evaluate((address) => fetch(address).then(({ status }) => status), path);
const expectSaved = (page: Page) => expect(page.getByText('Saved')).toBeVisible({ timeout: 100 });
const SAVED = "getByText('Saved')";

test('TC-GAP-01 the defect stays away', async ({ page }) => {
  await arm({ error: SAVED });
  await page.goto('/');
});

test('TC-GAP-02 the error is the signal', async ({ page }) => {
  await arm({ error: /getByText\('Saved'\)/ });
  await page.goto('/');
  await expectSaved(page);
});

test('TC-GAP-03 another error', async ({ page }) => {
  await arm({ error: SAVED });
  await page.goto('/');
  await expect(page.getByText('Removed')).toBeVisible({ timeout: 100 });
});

test('TC-GAP-04 another error beside the signal', async ({ page }) => {
  await arm({ error: SAVED });
  await page.goto('/');
  await expect.soft(page.getByText('Removed')).toBeVisible({ timeout: 100 });
  await expectSaved(page);
});

test('TC-GAP-05 the page health guard is what fails, with the signal', async ({ page }) => {
  await arm({ page: /^(?:failed-request: GET \S+\/broken: 500$|console-error: .*500)/ });
  await page.goto('/');
  await fetchFrom(page, '/broken');
});

test('TC-GAP-06 the guard finds the signal and one more problem', async ({ page }) => {
  await arm({ page: /\/broken: 500$/ });
  await page.goto('/');
  await fetchFrom(page, '/broken');
  await fetchFrom(page, '/other-broken-one');
});

test('TC-GAP-07 an error and the page problem behind it', async ({ page }) => {
  await arm({ error: SAVED, page: '/broken: 500' });
  await page.goto('/');
  await fetchFrom(page, '/broken');
  await expectSaved(page);
});

test('TC-GAP-08 the error without the page problem behind it', async ({ page }) => {
  await arm({ error: SAVED, page: '/broken: 500' });
  await page.goto('/');
  await expectSaved(page);
});

test('TC-GAP-09 the whole case times out', async ({ page }) => {
  test.setTimeout(1500);
  await arm({ error: SAVED });
  await page.goto('/');
  await expect(page.getByText('Saved')).toBeVisible({ timeout: 60_000 });
});

test('TC-GAP-10 the last day has passed', async ({ page }) => {
  await arm({ error: SAVED }, { until: '2020-01-31' });
  await page.goto('/');
});

test('TC-GAP-11 a stopped write', async ({ page }) => {
  await arm({ error: SAVED });
  await page.goto('/');
  await page.evaluate(() => fetch('/orders', { method: 'POST' }).catch(() => undefined));
  await expectSaved(page);
});

test('TC-GAP-12 the defect appeared as often as accepted before', async ({ page }) => {
  await arm({ error: SAVED });
  await page.goto('/');
  await expectSaved(page);
});

test('TC-GAP-13 the signal fits every failure', async () => {
  await arm({ error: '' });
});

test('TC-GAP-14 the terms say nothing', async () => {
  await arm({ error: 'x' }, { until: 'soon', limit: 0 });
});
