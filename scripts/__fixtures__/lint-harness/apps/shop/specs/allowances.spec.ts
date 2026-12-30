import { expect, test } from '../fixtures';

const HEALTH = {
  pageHealth: {
    allowConsole: [/font/], // expect-finding: wide-allowance
  },
};
test.use(HEALTH);

test('the catalog opens @smoke', async ({ page }) => {
  await expect(page).toHaveTitle('Catalog');
});

test.describe('a describe without a reason', () => {
  const PROBE = 'one';

  test.use({ pageHealth: { allowRequests: [/https?:\/\/shop\//, PROBE] } }); // expect-finding: wide-allowance

  test('the catalog survives a failed answer @regression', async ({ page }) => {
    await expect(page).toHaveTitle('Catalog');
  });
});

test.describe('a tracker key or a reason beside it', () => {
  // LOCAL-9: every load logs it.
  test.use({ pageHealth: { allowConsole: [/font/] } });

  test('the catalog opens without a failed request @regression', async ({ page }) => {
    await expect(page).toHaveTitle('Catalog');
  });

  test.describe('nested', () => {
    test.use({
      pageHealth: {
        allowRequests: [/probe/], // the mocked 500 is what the case is about
        allowErrors: [{ match: 'widget', reason: 'the chat widget throws in its own frame' }],
      },
    });

    // Its own describe replaces the allowance above, so the console is watched here.
    test('the catalog opens with no console error @regression', async ({ page }) => {
      await expect(page).toHaveTitle('Catalog');
    });
  });

  test.describe('nothing allowed', () => {
    test.use({ pageHealth: {} });

    test('no broken image, failed request or console error @regression', async ({ page }) => {
      await expect(page).toHaveTitle('Catalog');
    });
  });
});

test.describe('a claim under an allowance', () => {
  test.use({
    pageHealth: {
      // LOCAL-9: every load logs it.
      allowConsole: [/font/], // expect-finding: allowance-hides-claim
      // The probe is refused on purpose.
      allowRequests: [/probe/], // expect-finding: allowance-hides-claim
      allowErrors: [{ match: 'x', reason: 'a widget' }], // expect-finding: allowance-hides-claim
    },
  });

  test('no broken image, failed request, console error or uncaught exception @regression', async ({
    page,
  }) => {
    await expect(page).toHaveTitle('Catalog');
  });
});

test.describe('a title that names an error without denying it', () => {
  // The mocked 500 is what the case is about.
  test.use({ pageHealth: { allowRequests: [/orders/] } });

  test('without a session a failed request shows a message @regression', async ({ page }) => {
    await expect(page).toHaveTitle('Catalog');
  });
});
