// The language of the shop (I18N): the toolbar's "Language selection menu", the menu it opens, the
// notification a choice answers with, and the `language` cookie the choice lives in. The menu is a
// `menu` with a search box and one `radio` per language, named after the language in its own script,
// each followed by an image naming its translated share ("54% translated").
//
// The toolbar's accessible names stay English whichever language is chosen (LOCAL-73), so the
// button is found by its English name in every language.

import type { Locator, Page, Response } from '@playwright/test';

const COOKIE = 'language';

export class LanguageMenu {
  constructor(private readonly page: Page) {}

  /** The toolbar button; its text is the icon's name and the language's short code ("ES"). */
  button(): Locator {
    return this.page.getByRole('button', { name: 'Language selection menu' });
  }

  async open(): Promise<void> {
    await this.button().click();
  }

  menu(): Locator {
    return this.page.getByRole('menu');
  }

  searchBox(): Locator {
    return this.menu().getByRole('searchbox', { name: 'Search...' });
  }

  /** Every language of the menu, in the menu's order. */
  options(): Locator {
    return this.menu().getByRole('radio');
  }

  option(name: string): Locator {
    return this.menu().getByRole('radio', { name, exact: true });
  }

  /** The image after each language naming its translated share, in the menu's order. */
  shares(): Locator {
    return this.menu().getByRole('img', { name: /% translated$/ });
  }

  /**
   * Resolves with the answer of a language's messages, `/assets/i18n/<key>.json`. Start it before
   * the action that loads them.
   */
  messages(key: string): Promise<Response> {
    return this.page.waitForResponse((r) =>
      new URL(r.url()).pathname.endsWith(`/assets/i18n/${key}.json`),
    );
  }

  /** Choose a language in the open menu, and wait for its messages to arrive. */
  async choose(name: string, key: string): Promise<void> {
    const messages = this.messages(key);
    await this.option(name).click();
    await messages;
  }

  /** The notification a choice answers with: "Language has been changed to <name>". */
  changed(name: string): Locator {
    return this.page.getByText(`Language has been changed to ${name}`, { exact: true });
  }

  /** The notification's "Force page reload" button. */
  forceReload(): Locator {
    return this.page.getByRole('button', { name: 'Force page reload' });
  }

  /** The value of the `language` cookie, or undefined when the context has none. */
  async cookie(): Promise<string | undefined> {
    const cookies = await this.page.context().cookies();
    return cookies.find((cookie) => cookie.name === COOKIE)?.value;
  }

  /**
   * Set the `language` cookie before the page loads, as a returning shopper's browser holds it.
   * It replaces the cookie every context starts with (app.json `cookies`), on the same host.
   */
  async preset(key: string): Promise<void> {
    const cookies = await this.page.context().cookies();
    const current = cookies.find((cookie) => cookie.name === COOKIE);
    if (!current) throw new Error('The context has no language cookie to replace (app.json).');
    await this.page.context().addCookies([{ ...current, value: key }]);
  }

  /** Remove the `language` cookie, as a first visit has none. */
  async forget(): Promise<void> {
    await this.page.context().clearCookies({ name: COOKIE });
  }
}
