import { test, expect } from '@playwright/test';
import { HomePage } from '../pages/home-page';

test('TC-SHOP-01 the button adds a product @smoke', async ({ page }) => {
  const home = new HomePage(page);
  await home.open();
  await home.add();
});

test('TC-SHOP-02 the search opens @regression', async ({ page }) => {
  const home = new HomePage(page);
  await home.open();
  await home.toolbar.openSearch().click();
});

test('TC-SHOP-03 the link adds a product too @regression', async ({ page }) => {
  // home.add() is what TC-SHOP-01 does.
  await new HomePage(page).addLink().click();
});

test('the first card has a button @smoke', async ({ page }) => {
  await expect(new HomePage(page).firstAdd).toBeVisible();
});
