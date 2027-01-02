// The page after an order is placed (`/#/order-completion/<ORDER_ID>`): a product table, then a row
// that holds two inner tables side by side, the amounts' labels and their values.

import type { Locator, Page } from '@playwright/test';
import { rowStartingWith } from './row-name';

const AMOUNTS = ['Items', 'Delivery', 'Promotion', 'Total Price'] as const;
export type CompletionAmount = (typeof AMOUNTS)[number];

export class OrderCompletionPage {
  constructor(private readonly page: Page) {}

  async open(orderId: string): Promise<void> {
    await this.page.goto(`#/order-completion/${encodeURIComponent(orderId)}`);
  }

  heading(): Locator {
    return this.page.getByRole('heading', { name: 'Thank you for your purchase!' });
  }

  /** The order id, from the page's address. */
  orderId(): string {
    const id = /#\/order-completion\/([^/?]+)/.exec(this.page.url())?.[1];
    if (!id) throw new Error(`Not on an order completion page: ${this.page.url()}`);
    return id;
  }

  product(name: string): Locator {
    return this.page.getByRole('row', { name: rowStartingWith(name) });
  }

  /**
   * The value of an amount. The labels and the values are two inner tables of one row, in the same
   * order: the value is the inner cell holding one amount at the label's position.
   */
  amount(label: CompletionAmount): Locator {
    return this.page
      .getByRole('row', { name: /^Items Delivery Promotion Total Price / })
      .getByRole('cell', { name: /^\d+\.\d{2}¤$/ })
      .nth(AMOUNTS.indexOf(label)); // the values follow the labels' order
  }

  /** The line that gives the delivery days ("Your order will be delivered in <n> days."). */
  deliveryDays(): Locator {
    return this.page.getByText(/Your order will be delivered in \d+ days?\./);
  }

  /** Template text the page shows before its data arrives, such as `{{bonus}}` (LOCAL-13). */
  templateText(): Locator {
    return this.page.getByText(/\{\{\s*\w+\s*\}\}/);
  }

  /** Text anywhere on the page, such as the street of the delivery address. */
  shows(part: string | RegExp): Locator {
    return this.page.getByText(part, { exact: false });
  }

  trackOrders(): Locator {
    return this.page.getByRole('link', { name: 'Track Orders' });
  }

  /**
   * Follow "Track Orders" once the delivery days are shown. They and the address arrive last and
   * narrow the text that holds the link: a click under way then presses on the link and releases
   * outside it, and nothing opens (GATE-41).
   */
  async openTracking(): Promise<void> {
    await this.deliveryDays().waitFor();
    await this.trackOrders().click();
  }
}
