import { Menu } from '../components/menu';
import { expect, test } from '../fixtures';
import { openCatalog } from '../flows/browse';
import { CatalogPage } from '../pages/catalog-page';

test('reloads until the total is right @regression', async ({ page }) => {
  await expect(async () => { // expect-finding: repeated-navigation
    await page.reload();
    await expect(page.getByRole('status')).toHaveText('Total: 3');
  }).toPass();
});

test('opens through the page object until it works @regression', async ({ page }) => {
  const catalog = new CatalogPage(page);
  await expect(async () => { // expect-finding: repeated-navigation
    await catalog.open();
    await expect(catalog.heading()).toBeVisible();
  }).toPass({ timeout: 10_000 });
});

test('polls through a flow @regression', async ({ page }) => {
  await expect.poll(async () => (await openCatalog(page)).heading().count()).toBe(1); // expect-finding: repeated-navigation
});

test('tries three times @regression', async ({ page }) => {
  for (const _ of [1, 2, 3]) { // expect-finding: repeated-navigation
    await page.goto('/catalog');
  }
  let seen = false;
  while (!seen) { // expect-finding: repeated-navigation
    await page.reload();
    seen = await page.getByRole('status').isVisible();
  }
  do { // expect-finding: repeated-navigation
    await page.goBack();
  } while (page.url().includes('page='));
});

test('waits without navigating @regression', async ({ page }) => {
  const menu = new Menu(page);
  await page.reload();
  // A menu that opens is not a page that loads.
  await expect(async () => {
    await menu.open();
    await expect(page.getByRole('menu')).toBeVisible();
  }).toPass();
  await expect.poll(() => page.getByRole('row').count()).toBe(3);
});

test('a loop over data opens each page once @regression', async ({ page }) => {
  const catalog = new CatalogPage(page);
  for (const path of ['/', '/catalog']) {
    await page.goto(path);
    await expect(page.getByRole('main')).toBeVisible();
  }
  for (const { size, rows } of [{ size: 'small', rows: 10 }]) {
    await catalog.open();
    await page.getByLabel('Rows').selectOption(size);
    await expect(page.getByRole('row')).toHaveCount(rows);
  }
  for (let number = 1; number <= 3; number += 1) await catalog.openPage(number);
});

for (let round = 1; round <= 2; round += 1) {
  test(`each round is a case of its own ${round} @regression`, async ({ page }) => { // expect-finding: layer-tag
    await page.goto('/catalog');
  });
}

test('says why it reloads @regression', async ({ page }) => {
  // The report is built by a job and the page has no live update (LOCAL-9).
  await expect(async () => {
    await page.reload();
    await expect(page.getByRole('status')).toHaveText('Ready');
  }).toPass();
});
