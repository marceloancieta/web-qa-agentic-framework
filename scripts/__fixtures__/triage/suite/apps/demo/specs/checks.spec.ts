// The failures of the core's own checks, thrown by the real fixtures from fixtures/index.ts, and
// look-alikes where a fixture of that same file really breaks (GATE-38).
import { expect, test } from '../checked';

const BASELINE = process.env.TRIAGE_CORPUS_BASELINE === '1';

test('TC-CORPUS-22 the accessibility fixture finds a new violation @regression @a11y', async ({
  page,
  a11y,
}) => {
  await page.goto('http://demo.test/unnamed');
  await a11y.expectNoNewViolations(page);
});

test('TC-CORPUS-23 the page health guard finds a console error @regression', async ({ page }) => {
  await page.goto('http://demo.test/noisy');
  await expect(page.getByText('Your basket')).toBeVisible();
});

test('TC-CORPUS-24 the page health guard finds a missing stylesheet @regression', async ({
  page,
}) => {
  await page.goto('http://demo.test/unstyled');
  await expect(page.getByText('Your basket')).toBeVisible();
});

test('TC-CORPUS-25 the headers fixture finds a missing header @regression @security', async ({
  page,
  securityHeaders,
}) => {
  await page.goto('http://demo.test/basket');
  await securityHeaders.expectNoNewGaps(page);
});

test('TC-CORPUS-26 the visual fixture finds a difference @regression @visual', async ({
  page,
  visual,
}) => {
  await page.setContent(
    `<div style="width:120px;height:60px;background:${BASELINE ? 'blue' : 'red'}"></div>`,
  );
  await visual.expectToMatch(page.locator('div'), 'fixture-box.png');
});

test('TC-CORPUS-27 the vitals fixture finds a page over its budget @web-vitals', async ({
  vitals,
}) => {
  test.setTimeout(30_000);
  await vitals.expectWithinBudget('/basket', {
    load: async (page) => {
      await page.goto('http://demo.test/basket');
    },
    interact: async () => undefined,
  });
});

test('TC-CORPUS-28 a core fixture that cannot be set up @regression', async ({ mail }) => {
  expect(mail).toBeTruthy();
});

test('TC-CORPUS-29 a core fixture that breaks on a page with a console error @regression', async ({
  page,
  actor,
}) => {
  await page.goto('http://demo.test/noisy');
  await actor('anonymous', { fresh: true });
});

test('TC-CORPUS-30 a core fixture that breaks after a scan with a new violation @regression @a11y', async ({
  page,
  a11y,
  securityHeaders,
}) => {
  await page.goto('http://demo.test/unnamed');
  await a11y.expectNoNewViolations(page).catch(() => undefined);
  await securityHeaders.expectNoNewGaps(await page.context().newPage());
});
