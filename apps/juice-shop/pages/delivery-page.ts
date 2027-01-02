// The delivery step (`/#/delivery-method`): the chosen address, then a table of methods whose radios
// have no accessible name (LOCAL-9), so a method is found by its row.

import type { Locator, Page } from '@playwright/test';

export type DeliveryMethod = 'One Day Delivery' | 'Fast Delivery' | 'Standard Delivery';

export class DeliveryPage {
  constructor(private readonly page: Page) {}

  async open(): Promise<void> {
    await this.page.goto('#/delivery-method');
  }

  heading(): Locator {
    return this.page.getByRole('heading', { name: 'Choose a delivery speed' });
  }

  /**
   * A part of the chosen address the step repeats under "Delivery Address" (the name, the street,
   * the mobile number). The address is one block of text, so a part is matched inside it.
   */
  deliveryAddress(part: string): Locator {
    return this.page.getByText(part, { exact: false });
  }

  method(name: DeliveryMethod): Locator {
    return this.page.getByRole('row').filter({ hasText: name });
  }

  /** Every method: the rows that hold a radio, which the header row does not. */
  methods(): Locator {
    return this.page.getByRole('row').filter({ has: this.page.getByRole('radio') });
  }

  /** The radio of a method's row, whatever it is named. */
  radio(name: DeliveryMethod): Locator {
    return this.method(name).getByRole('radio');
  }

  /** The radio named after a method, which no radio is until LOCAL-9 is fixed. */
  radioNamed(name: DeliveryMethod): Locator {
    return this.page.getByRole('radio', { name });
  }

  /** The heading of the chosen address, drawn above the methods once the address has loaded. */
  addressHeading(): Locator {
    return this.page.getByRole('heading', { name: 'Delivery Address' });
  }

  /**
   * Choose a method of a step reached with an address. The methods and the address load apart, and
   * the address pushes the table down when it arrives: a click under way then presses on the radio
   * and releases outside it, which leaves the radio focused and not chosen (GATE-41).
   */
  async choose(name: DeliveryMethod): Promise<void> {
    await this.addressHeading().waitFor();
    await this.method(name).getByRole('radio').click();
  }

  back(): Locator {
    return this.page.getByRole('button', { name: 'Back', exact: true });
  }

  /**
   * Shows "Continue"; its accessible name names the wrong step. Found by that name until LOCAL-10
   * is fixed, when this locator stops matching and changes with the fix.
   */
  proceed(): Locator {
    return this.page.getByRole('button', { name: 'Proceed to delivery method selection' });
  }

  /** The same button found by the text it shows, for a case about its accessible name. */
  continueByText(): Locator {
    return this.page.getByRole('button').filter({ hasText: 'Continue' });
  }
}
