import { expect, test } from '@playwright/test';

// A setup project is a test file: its assertions are the check it exists for.
test('the application answers', async ({ page }) => {
  await page.goto('/');
  await expect(page).toHaveTitle(/./);
});
