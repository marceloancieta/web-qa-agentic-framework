// The shop's languages, read-only (I18N): the list the language menu shows, so a case compares the
// menu with what the shop serves instead of typing 43 names.

import type { APIRequestContext } from '@playwright/test';

export interface Language {
  /** The key of the `language` cookie and of `/assets/i18n/<key>.json`: `es_ES`. */
  key: string;
  /** The language's name in its own script, as the menu shows it: `Español`. */
  lang: string;
  /** How much of it is translated, 0 to 100. */
  percentage: number;
}

export class LanguageApi {
  constructor(private readonly api: APIRequestContext) {}

  async languages(): Promise<Language[]> {
    const response = await this.api.get('rest/languages');
    if (!response.ok()) throw new Error(`The languages did not load: ${response.status()}.`);
    const list = (await response.json()) as Language[];
    return list.map(({ key, lang, percentage }) => ({ key, lang, percentage }));
  }
}
