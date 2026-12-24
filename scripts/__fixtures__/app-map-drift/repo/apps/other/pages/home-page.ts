export class HomePage {
  constructor(private readonly page: any) {}

  /** Another pack with the same button. */
  addToBasket() {
    return this.page.getByRole('button', { name: 'Add to Basket' });
  }
}
