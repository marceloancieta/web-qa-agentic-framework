import { chromium } from '@playwright/test';
import { expect, test } from '../fixtures';

test('a second visitor in a context of the core', async ({ actor, page }) => {
  const visitor = await actor('anonymous');
  const tab = await visitor.context.newPage();
  const other = await page.context().newPage();
  await expect(tab).not.toBe(other);
});

test('a second visitor in a context of its own', async ({ browser, page }) => {
  const context = await browser.newContext(); // expect-finding: unguarded-context
  const tab = await browser.newPage(); // expect-finding: unguarded-context
  const again = await page.context().browser()!.newPage(); // expect-finding: unguarded-context
  const own = await chromium.launch(); // expect-finding: unguarded-context
  await chromium.launchPersistentContext('profile'); // expect-finding: unguarded-context
  await Promise.all([context.close(), tab.close(), again.close(), own.close()]);
});
