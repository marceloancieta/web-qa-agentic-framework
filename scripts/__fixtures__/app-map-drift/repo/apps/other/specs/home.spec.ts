import { test } from '@playwright/test';
import { HomePage } from '../pages/home-page';

test('TC-OTHER-01 the button adds a product @smoke', async ({ page }) => {
  await new HomePage(page).addToBasket().click();
});
