export class Toolbar {
  constructor(private readonly page: any) {}

  // The button "Add to Basket" is not in the toolbar: a name only in a comment.
  openSearch() {
    return this.page.getByRole('button', { name: 'Open search' });
  }

  /** Any button of the toolbar. */
  buttons() {
    return this.page.getByRole('button');
  }

  /** A name only a run knows. */
  entry(name: string) {
    return this.page.getByRole('button', { name });
  }
}
