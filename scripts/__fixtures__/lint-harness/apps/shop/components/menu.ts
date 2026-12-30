import type { Page } from '@playwright/test';

export class Menu {
  constructor(private readonly page: Page) {}

  async open(): Promise<void> {
    await this.page.getByRole('button', { name: 'Menu' }).click();
  }
}
