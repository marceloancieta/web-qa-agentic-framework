// Each case fails, passes or flakes on purpose in one way the triage must tell apart. Its expected
// category is in ../../../../expected.json, which the triage never reads.
import { expect, test } from '../fixtures';
import { BasketPage } from '../pages/basket-page';

// A local port nothing listens on, outside the ports browsers refuse as unsafe.
const CLOSED = 'http://127.0.0.1:59999/';
const BASELINE = process.env.TRIAGE_CORPUS_BASELINE === '1';

/** An axe attachment in the shape the core's a11y fixture writes. */
const axeScan = (fresh: { id: string; impact: string }[]) =>
  test.info().attach('axe /#/basket', {
    contentType: 'application/json',
    body: JSON.stringify({ comparison: { new: fresh, known: [] } }),
  });

test.describe('environment', () => {
  test('TC-CORPUS-02 the API does not answer @regression', async ({ request }) => {
    await request.get(CLOSED);
  });

  test('TC-CORPUS-03 the page never loads @regression', async ({ page }) => {
    await page.goto(CLOSED);
  });
});

test.describe('test error', () => {
  test('TC-CORPUS-04 a locator that matches two elements @regression', async ({ page }) => {
    await page.setContent('<button>Save</button><button>Save</button>');
    await page.getByRole('button', { name: 'Save' }).click();
  });

  test('TC-CORPUS-05 an action that never finds its locator @regression', async ({ page }) => {
    await page.setContent('<button>Save</button>');
    await page.getByRole('button', { name: 'Send' }).click();
  });

  test('TC-CORPUS-06 a fixture that fails @regression', async ({ account }) => {
    expect(account).toBe('demo-account');
  });

  test('TC-CORPUS-07 a fixture that times out @regression', async ({ slowAccount }) => {
    expect(slowAccount).toBe('never');
  });

  test('TC-CORPUS-08 an expected failure that passes with no known gap @regression', async () => {
    test.fail(true, 'expected to fail');
    expect(1).toBe(1);
  });
});

test.describe('a hook', () => {
  test.beforeEach(async () => {
    throw new Error('the data the case needs could not be prepared');
  });

  test('TC-CORPUS-09 a beforeEach hook that fails @regression', async ({ page }) => {
    await page.setContent('<p>never reached</p>');
  });
});

test('TC-CORPUS-10 a known gap that now passes @regression @known-gap', async ({ page }) => {
  test.info().annotations.push({ type: 'issue', description: 'LOCAL-1' });
  test.fail(true, 'LOCAL-1: the total is missing');
  await page.setContent('<p data-testid="total">4.00</p>');
  await expect(page.getByTestId('total')).toHaveText('4.00');
});

test('TC-CORPUS-11 a screenshot that differs from its baseline @regression @visual', async ({
  page,
}) => {
  const colour = BASELINE ? 'blue' : 'red';
  await page.setContent(`<div style="width:120px;height:60px;background:${colour}"></div>`);
  await expect(page.locator('div')).toHaveScreenshot('box.png');
});

test('TC-CORPUS-12 a new accessibility violation @regression @a11y', async ({ page }) => {
  await page.setContent('<p style="color:#999;background:#aaa">low contrast</p>');
  await axeScan([{ id: 'color-contrast', impact: 'serious' }]);
  expect([{ id: 'color-contrast' }], 'no new accessibility violations').toEqual([]);
});

test.describe('defect candidate', () => {
  test('TC-CORPUS-13 an element the case expects is not shown @regression', async ({ page }) => {
    await page.setContent('<p>Your basket</p>');
    await expect(page.getByRole('alert')).toBeVisible();
  });

  test('TC-CORPUS-14 a text that is not the expected one @regression', async ({ page }) => {
    await page.setContent('<p data-testid="total">5.00</p>');
    await expect(page.getByTestId('total')).toHaveText('4.00');
  });

  test('TC-CORPUS-15 a page that loaded on another URL @regression', async ({ page }) => {
    await page.goto('data:text/html,<p>login</p>');
    await expect(page).toHaveURL(/basket/);
  });

  test('TC-CORPUS-16 a scan with nothing new, then a failed assertion @regression @a11y', async ({
    page,
  }) => {
    await page.setContent('<p>Your basket</p>');
    await axeScan([]);
    await expect(page.getByText('Total')).toBeVisible();
  });
});

test('TC-CORPUS-17 a test that times out with nothing else @regression', async () => {
  test.setTimeout(500);
  await new Promise(() => {});
});

test('TC-CORPUS-18 a page object that throws @regression', async ({ page }) => {
  await page.setContent('<p>no total here</p>');
  await new BasketPage(page).total();
});

test('TC-CORPUS-19 a known gap that still fails as armed @regression @known-gap', async ({
  page,
}) => {
  test.info().annotations.push({ type: 'issue', description: 'LOCAL-2' });
  test.fail(true, 'LOCAL-2: the total is missing');
  await page.setContent('<p>no total</p>');
  await expect(page.getByTestId('total')).toBeVisible();
});

test('TC-CORPUS-20 a case that passes @regression', async ({ page }) => {
  await page.setContent('<p data-testid="total">4.00</p>');
  await expect(page.getByTestId('total')).toHaveText('4.00');
});

test.describe('flaky', () => {
  test.describe.configure({ retries: 1 });
  test('TC-CORPUS-21 the API resets the first connection, then answers @regression', async ({
    request,
  }) => {
    if (test.info().retry === 0) await request.get(CLOSED);
  });
});
