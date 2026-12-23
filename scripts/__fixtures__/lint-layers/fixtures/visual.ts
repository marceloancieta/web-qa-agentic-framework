import { expect, test as base, type Locator, type Page } from '@playwright/test';

// The core offers specs a comparison: the call sits in a function named expect<Name>.
export const test = base.extend<{ visual: { expectToMatch(target: Page | Locator): Promise<void> } }>({
  visual: async ({}, use) => {
    async function expectScreenshot(target: Page | Locator) {
      await expect(target as Page).toHaveScreenshot();
    }
    await use({ expectToMatch: (target) => expectScreenshot(target) });
  },

  // Preparing state never asserts, even in a callback.
  clock: async ({ page }, use) => {
    await page.clock.install();
    await use(page.clock);
    await Promise.all([page].map((p) => expect(p).toHaveURL(/./))); // expect-finding: fixture-asserts
  },
});
