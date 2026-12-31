// The page of products and its search.

import type { Locator, Page } from '@playwright/test';

export class ProductsPage {
  constructor(private readonly page: Page) {}

  async open(): Promise<void> {
    await this.page.goto('');
  }

  async search(text: string): Promise<void> {
    await this.page.getByRole('searchbox', { name: 'Search products' }).fill(text);
    await this.page.getByRole('button', { name: 'Search' }).click();
  }

  list(): Locator {
    return this.page.getByRole('list', { name: 'Products' });
  }

  products(): Locator {
    return this.list().getByRole('listitem');
  }

  count(): Locator {
    return this.page.getByRole('status');
  }

  nothingFound(): Locator {
    return this.page.getByText('No product matches your search.', { exact: true });
  }
}
