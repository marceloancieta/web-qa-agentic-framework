import type { Page } from '@playwright/test';

export class BasketPage {
  constructor(private readonly page: Page) {}

  /** The total the page shows; a page object that throws is not a fixture. */
  async total(): Promise<string> {
    const text = await this.page.getByTestId('total').textContent({ timeout: 200 }).catch(() => null);
    if (text === null) throw new Error('the basket shows no total');
    return text;
  }
}
