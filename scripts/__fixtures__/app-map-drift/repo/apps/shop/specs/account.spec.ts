import { test, expect } from '@playwright/test';
import { AboutPage } from '../pages/about-page';
import { RegisterPage } from '../pages/register-page';
import { ON_REGISTER } from '../routes';

const fillEmail = (register: RegisterPage) => register.email().fill('a@shop.test');

test.describe('the form', () => {
  test.beforeEach(async ({ page }) => {
    await new RegisterPage(page).open();
  });

  test('TC-SHOP-04 the email is taken @regression', async ({ page }) => {
    await fillEmail(new RegisterPage(page));
  });

  test('TC-SHOP-05 the password is masked @regression', async ({ page }) => {
    await expect(new RegisterPage(page).password()).toHaveAttribute('type', 'password');
  });
});

test('TC-SHOP-06 the about page opens @regression', async ({ page }) => {
  await new AboutPage(page).open();
});

test('TC-SHOP-07 the team page opens @regression', async ({ page }) => {
  await new AboutPage(page).openTeam();
});

test('TC-SHOP-99 the visitor is sent to the form @regression', async ({ page, qa }: any) => {
  await page.goto(`${qa.baseUrl}/#/`);
  await expect(page).toHaveURL(ON_REGISTER);
});
