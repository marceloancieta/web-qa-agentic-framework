import { expect, test } from '@playwright/test';
import { refusedOrder } from '../orders';

// The unit test of a mock is not a mock: it asserts what the handler answers.
test('the handler refuses the order', async ({ page }) => {
  await refusedOrder(page);
  const status = await page.evaluate(async () => (await fetch('/api/orders')).status);
  expect(status).toBe(422);
});
