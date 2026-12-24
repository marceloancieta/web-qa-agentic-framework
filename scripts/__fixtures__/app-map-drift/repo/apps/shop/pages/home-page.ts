import { Toolbar } from '../components/toolbar';

export class HomePage {
  readonly toolbar: Toolbar;
  readonly firstAdd: any;

  constructor(private readonly page: any) {
    this.toolbar = new Toolbar(page);
    this.firstAdd = page.getByRole('button', { name: /^Add to B/ }).first();
  }

  async open() {
    await this.page.goto('');
  }

  addToBasket() {
    return this.page.getByRole('button', { name: 'add to basket' });
  }

  async add() {
    await this.addToBasket().click();
  }

  /** Same name, another role. */
  addLink() {
    return this.page.getByRole('link', { name: 'Add to Basket' });
  }

  /** Same role, a name that only contains the changed one when compared whole. */
  addExactly() {
    return this.page.getByRole('button', { name: 'Add', exact: true });
  }
}
