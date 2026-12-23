import { test as base } from '@playwright/test';

export { expect } from '@playwright/test';

export const test = base.extend<{ account: string; slowAccount: string }>({
  // A fixture whose arrange step fails: the account the case needs is refused.
  account: async ({}, use) => {
    const refused = true;
    if (refused) throw new Error('the API refused to create the account');
    await use('demo-account');
  },
  // A fixture that never finishes its setup within its own timeout.
  slowAccount: [
    async ({}, use) => {
      await new Promise(() => {});
      await use('never');
    },
    { timeout: 500 },
  ],
});
