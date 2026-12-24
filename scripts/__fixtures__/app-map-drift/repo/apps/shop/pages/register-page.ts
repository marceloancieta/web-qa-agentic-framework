import { LABELS, REGISTER } from '../routes';

export class RegisterPage {
  constructor(private readonly page: any) {}

  async open() {
    await this.page.goto(REGISTER);
  }

  email() {
    return this.page.getByRole('textbox', { name: LABELS.email, exact: true });
  }

  password() {
    return this.page.getByLabel('Password');
  }

  /** Same name as the home page's button, on a page that opens another route. */
  add() {
    return this.page.getByRole('button', { name: 'Add to Basket' });
  }
}
