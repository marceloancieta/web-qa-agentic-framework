import { createTest, expect, type Actor } from '../../fixtures';

// Re-exporting expect for the specs is not an assertion.
export { expect, type Actor };

const expectedRole = 'customer';

export const test = createTest({
  customer: async ({ actor }, use) => {
    const customer = await actor(expectedRole);
    expect(customer.email).toContain('@'); // expect-finding: fixture-asserts
    await use(customer);
  },

  basket: async ({ customer }, use) => {
    // An assertion the fixture offers, in a function named expect<Name>: the spec calls it.
    const expectEmpty = async () => {
      await expect(customer.page.getByRole('row')).toHaveCount(0);
    };
    await use({
      expectEmpty,
      async expectItems(count: number) {
        await expect.soft(customer.page.getByRole('row')).toHaveCount(count);
      },
    });
    await expect.poll(() => customer.api.basketSize()).toBe(0); // expect-finding: fixture-asserts
  },

  // A name that starts with "expect" but not with expect<Name> is not an assertion function.
  expectation: async ({ customer }, use) => {
    await use(customer);
    expect(customer.page.url()).not.toContain('/login'); // expect-finding: fixture-asserts
  },
});
