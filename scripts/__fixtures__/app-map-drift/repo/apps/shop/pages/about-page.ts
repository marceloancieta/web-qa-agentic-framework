export class AboutPage {
  constructor(private readonly page: any) {}

  async open() {
    await this.page.goto('#/about?from=menu');
  }

  /** A similar route. */
  async openTeam() {
    await this.page.goto('#/about-team');
  }

  /** A route only a run knows, under the changed one's prefix. */
  async openSection(section: string) {
    await this.page.goto(`#/${section}`);
  }

  /** One that cannot be the changed route whatever the run gives it. */
  async openProduct(id: string) {
    await this.page.goto(`#/product/${id}`);
  }
}
