// The shop's languages (registry/i18n.md). The `@i18n` cases run only in the locale projects of
// qa-config `locales` (es-ES on desktop-chromium, ar-SA on mobile-chrome), and each takes its
// language from the project's locale; the others run on every device project. No case writes: the
// language is a cookie of the browser. The shop breaks five of the rules today, and their cases
// run as known gaps (LOCAL-70 to LOCAL-74).

import type { TestInfo } from '@playwright/test';
import { knownGap } from '../../../../helpers/case-meta';
import { documentDirection, inlineStartInset } from '../../../../helpers/direction';
import { clippedText, horizontalOverflow } from '../../../../helpers/layout';
import { pseudoLocalize, untranslatedTexts } from '../../../../helpers/pseudo-locale';
import { CatalogueApi } from '../../api/catalogue-api';
import { LanguageApi } from '../../api/language-api';
import { LanguageMenu } from '../../components/language-menu';
import { Toolbar } from '../../components/toolbar';
import { expect, test } from '../../fixtures';
import { ENGLISH_MESSAGES, pseudoLocalizedMessages } from '../../mocks/language-mocks';
import { SearchPage } from '../../pages/search-page';

// <LANGUAGE>, <TITLE> and <CODE> for each locale project's <LOCALE> (registry test_data); `lang` is
// what `html lang` should read and `direction` how the language is written.
const LANGUAGES = {
  'es-ES': {
    key: 'es_ES',
    name: 'Español',
    title: 'Todos los Productos',
    code: 'ES',
    lang: 'es',
    direction: 'ltr',
  },
  'ar-SA': {
    key: 'ar_SA',
    name: 'عربي',
    title: 'جميع المنتجات',
    code: 'AR',
    lang: 'ar',
    direction: 'rtl',
  },
} as const;

type Language = (typeof LANGUAGES)[keyof typeof LANGUAGES] & { locale: string };

/** The language of the case's locale project; an `@i18n` case runs nowhere else. */
function languageOf(testInfo: TestInfo): Language {
  const locale = String(testInfo.project.metadata['locale'] ?? '');
  const language = LANGUAGES[locale as keyof typeof LANGUAGES];
  if (!language) {
    throw new Error(
      `Project ${testInfo.project.name} has locale "${locale}", which this spec does not know: ` +
        `add it to LANGUAGES with the shop's key, name, title and code.`,
    );
  }
  return { ...language, locale };
}

// The list waits for the catalogue and the stock (LOCAL-18); with other specs running beside these
// the first answer can take a while.
const LOADED = 15_000;
// A start-aligned control sits within this many pixels of the inline-start edge.
const START_EDGE = 64;
// What the contract leaves out of interface text (REQ-I18N-05): the icons' names, which Material
// writes as text, the shop's name and the language's short code.
const NOT_INTERFACE = [/^[a-z]+(?:_[a-z]+)*$/, /^OWASP Juice Shop$/, /^[A-Z]{2}$/];
// The paginator's English label and range, which no message produces (LOCAL-72).
const PAGINATOR = [/^Items per page:$/, /^\d+ – \d+ of \d+$/];
// The English names the toolbar's buttons have on the search page (app map), which a translated
// toolbar no longer gives (LOCAL-73).
const ENGLISH_TOOLBAR =
  /^(Open Sidenav|Back to homepage|Open search|Close search|Show\/hide account menu|Show the shopping cart|Language selection menu)$/;

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

test('TC-I18N-01 a browser in <LOCALE> without a language cookie gets the shop in English, "All Products", and the cookie language=en @regression @i18n @navigation', async ({
  actor,
}, testInfo) => {
  const language = languageOf(testInfo);
  const { page } = await actor('anonymous');
  const menu = new LanguageMenu(page);
  const search = new SearchPage(page);
  await menu.forget();
  expect(await menu.cookie()).toBeUndefined();

  const english = menu.messages('en');
  await search.open();

  await english;
  await expect(search.titleReading('All Products')).toBeVisible({ timeout: LOADED });
  await expect(search.titleReading(language.title)).toBeHidden();
  await expect.poll(() => menu.cookie()).toBe('en');
});

test('TC-I18N-02 "Language selection menu" lists the languages of the shop, each a radio named after the language with an image "<n>% translated" as the shop\'s list gives them @sanity', async ({
  actor,
}) => {
  // Two checks for each of the shop's languages: with six devices running, Firefox and the tablet
  // take close to the default 30 s.
  test.setTimeout(90_000);
  const { page, api } = await actor('anonymous');
  const languages = await new LanguageApi(api).languages();
  expect(languages.length, 'the shop serves languages').toBeGreaterThan(1);
  const menu = new LanguageMenu(page);
  const search = new SearchPage(page);
  await search.open();
  await expect(search.titleReading('All Products')).toBeVisible({ timeout: LOADED });

  await menu.open();

  await expect(menu.searchBox()).toBeVisible();
  await expect(menu.options()).toHaveCount(languages.length);
  await expect(menu.shares()).toHaveCount(languages.length);
  for (const [i, language] of languages.entries()) {
    // The position is the claim: the menu lists the shop's languages in the order it serves them.
    await expect(menu.options().nth(i)).toHaveAccessibleName(language.lang);
    await expect(menu.shares().nth(i)).toHaveAccessibleName(`${language.percentage}% translated`);
  }
});

test('TC-I18N-03 choosing <LANGUAGE> in the menu sets language to its key, shows <TITLE>, and a notification says the language changed @smoke @i18n', async ({
  actor,
}, testInfo) => {
  const language = languageOf(testInfo);
  const { page } = await actor('anonymous');
  const menu = new LanguageMenu(page);
  const search = new SearchPage(page);
  await search.open();
  await expect(search.titleReading('All Products')).toBeVisible({ timeout: LOADED });
  await menu.open();

  await menu.choose(language.name, language.key);

  await expect.poll(() => menu.cookie()).toBe(language.key);
  await expect(search.titleReading(language.title)).toBeVisible();
  await expect(menu.changed(language.name)).toBeVisible();
  await expect(menu.forceReload()).toBeVisible();
});

test('TC-I18N-14 on the desktop, once <LANGUAGE> is chosen in the menu, the language button reads <CODE> @regression @i18n @desktop-only', async ({
  actor,
}, testInfo) => {
  const language = languageOf(testInfo);
  const { page } = await actor('anonymous');
  const menu = new LanguageMenu(page);
  const search = new SearchPage(page);
  await search.open();
  await expect(search.titleReading('All Products')).toBeVisible({ timeout: LOADED });
  // English first: the code the case expects is not the one the button starts with.
  await expect(menu.button()).not.toContainText(language.code, { useInnerText: true });
  await menu.open();

  await menu.choose(language.name, language.key);

  await expect(search.titleReading(language.title)).toBeVisible();
  // What the button shows, not its DOM text: the code must be visible.
  await expect(menu.button()).toContainText(language.code, { useInnerText: true });
});

test('TC-I18N-04 once <LANGUAGE> is chosen, a reload and the home route still show it @regression @i18n @navigation', async ({
  actor,
}, testInfo) => {
  const language = languageOf(testInfo);
  const { page } = await actor('anonymous');
  const menu = new LanguageMenu(page);
  const search = new SearchPage(page);
  await search.open();
  await expect(search.titleReading('All Products')).toBeVisible({ timeout: LOADED });
  await menu.open();
  await menu.choose(language.name, language.key);
  await expect(search.titleReading(language.title)).toBeVisible();

  await test.step('reload the search page', async () => {
    await page.reload();
    await expect(search.titleReading(language.title)).toBeVisible({ timeout: LOADED });
  });
  await test.step('open the home route', async () => {
    await search.openHome();
    await expect(page).toHaveURL(/\/#\/$/);
    await expect(search.titleReading(language.title)).toBeVisible({ timeout: LOADED });
  });
  await expect(search.titleReading('All Products')).toBeHidden();
  expect(await menu.cookie()).toBe(language.key);
});

test('TC-I18N-05 a language cookie of <LANGUAGE> set before the page loads opens the shop in it: <TITLE>, its messages loaded @regression @i18n', async ({
  actor,
}, testInfo) => {
  const language = languageOf(testInfo);
  const { page } = await actor('anonymous');
  const menu = new LanguageMenu(page);
  const search = new SearchPage(page);
  await menu.preset(language.key);

  const messages = menu.messages(language.key);
  await search.open();

  expect((await messages).ok()).toBe(true);
  await expect(search.titleReading(language.title)).toBeVisible({ timeout: LOADED });
  await expect(search.titleReading('All Products')).toBeHidden();
});

test("TC-I18N-06 with the messages pseudo-localized, every interface text of the search page carries the markers; icon names, the shop's name, the language code and product data aside @regression @content @mocked @known-gap", async ({
  actor,
}) => {
  const { page, api } = await actor('anonymous');
  const products = await new CatalogueApi(api).products();
  const productData = products.map((p) => new RegExp(`^${escaped(p.name)}$`));
  const served = await pseudoLocalizedMessages(page);
  const search = new SearchPage(page);

  const answered = search.listAnswered();
  await search.open();
  await answered;

  // The pseudo-localized title shows the handler has served the messages.
  await expect(search.titleReading(pseudoLocalize('All Products'))).toBeVisible({
    timeout: LOADED,
  });
  expect(served.map((url) => new URL(url).pathname)).toEqual([
    expect.stringMatching(ENGLISH_MESSAGES),
  ]);
  await expect(search.products().first()).toBeVisible();
  const ignore = [...NOT_INTERFACE, ...productData];
  // Outside the paginator of LOCAL-72, nothing is left over: any other text that comes from no
  // message fails here, unarmed.
  expect(
    await untranslatedTexts(search.wholePage(), { ignore: [...ignore, ...PAGINATOR] }),
  ).toEqual([]);

  test.fail(true, await knownGap('LOCAL-72', "the paginator's texts come from no message"));
  expect(await untranslatedTexts(search.wholePage(), { ignore })).toEqual([]);
});

test('TC-I18N-07 in <LANGUAGE>, the paginator\'s label and range are in that language, not "Items per page:" and "of" @regression @i18n @content @known-gap', async ({
  actor,
}, testInfo) => {
  const language = languageOf(testInfo);
  const { page } = await actor('anonymous');
  const menu = new LanguageMenu(page);
  const search = new SearchPage(page);
  await menu.preset(language.key);
  const answered = search.listAnswered();
  await search.open();
  await answered;
  await expect(search.titleReading(language.title)).toBeVisible({ timeout: LOADED });
  await expect(search.range()).toHaveText(/\d+ – \d+/);

  test.fail(true, await knownGap('LOCAL-72', "the paginator's texts stay English"));
  await expect(search.paginator()).not.toContainText('Items per page:');
  await expect(search.range()).not.toContainText(/\bof\b/);
});

test('TC-I18N-08 with the messages pseudo-localized and 40 % longer, the search page has no horizontal scroll, and the toolbar and the product cards clip no text @regression @layout @responsive @mocked', async ({
  actor,
}) => {
  const { page } = await actor('anonymous');
  const served = await pseudoLocalizedMessages(page);
  const search = new SearchPage(page);

  const answered = search.listAnswered();
  await search.open();
  await answered;

  await expect(search.titleReading(pseudoLocalize('All Products'))).toBeVisible({
    timeout: LOADED,
  });
  expect(served).toHaveLength(1);
  await expect(search.products().first()).toBeVisible();
  await expect.poll(() => horizontalOverflow(page)).toBe(0);
  // Polled: until the icon font arrives, an icon's name lays out in the fallback font and clips.
  await expect.poll(() => clippedText(search.wholePage())).toEqual([]);
});

test('TC-I18N-09 in <LANGUAGE>, the search page has no horizontal scroll, and the toolbar and the product cards clip no text @regression @i18n @layout', async ({
  actor,
}, testInfo) => {
  const language = languageOf(testInfo);
  const { page } = await actor('anonymous');
  const menu = new LanguageMenu(page);
  const search = new SearchPage(page);
  await menu.preset(language.key);

  const answered = search.listAnswered();
  await search.open();
  await answered;

  await expect(search.titleReading(language.title)).toBeVisible({ timeout: LOADED });
  await expect(search.products().first()).toBeVisible();
  await expect.poll(() => horizontalOverflow(page)).toBe(0);
  // Polled, like TC-I18N-08: the icon font may still be on its way.
  await expect.poll(() => clippedText(search.wholePage())).toEqual([]);
});

test('TC-I18N-10 in <LANGUAGE>, html lang is the language of <LOCALE>, es or ar @regression @i18n @a11y @known-gap', async ({
  actor,
}, testInfo) => {
  const language = languageOf(testInfo);
  const { page } = await actor('anonymous');
  const menu = new LanguageMenu(page);
  const search = new SearchPage(page);
  await menu.preset(language.key);
  await search.open();
  await expect(search.titleReading(language.title)).toBeVisible({ timeout: LOADED });

  test.fail(true, await knownGap('LOCAL-70', 'html lang stays en whichever language is chosen'));
  await expect.poll(async () => (await documentDirection(page)).lang).toBe(language.lang);
});

test('TC-I18N-11 in a right-to-left <LANGUAGE>, the document\'s direction is rtl and "Open Sidenav" sits at the right edge @regression @i18n @layout @known-gap', async ({
  actor,
}, testInfo) => {
  const language = languageOf(testInfo);
  test.skip(
    language.direction !== 'rtl',
    `${language.locale} is written left to right; this case is about a right-to-left language`,
  );
  const { page } = await actor('anonymous');
  const menu = new LanguageMenu(page);
  const search = new SearchPage(page);
  const toolbar = new Toolbar(page);
  await menu.preset(language.key);
  await search.open();
  await expect(search.titleReading(language.title)).toBeVisible({ timeout: LOADED });
  await expect(toolbar.sideNavButton()).toBeVisible();

  test.fail(
    true,
    await knownGap('LOCAL-71', 'right-to-left languages keep the left-to-right layout'),
  );
  await expect.poll(async () => (await documentDirection(page)).computed).toBe('rtl');
  expect(await inlineStartInset(toolbar.sideNavButton(), 'rtl')).toBeLessThan(START_EDGE);
});

test('TC-I18N-12 in <LANGUAGE>, the toolbar\'s buttons are named in that language, none of them "Open Sidenav", "Show the shopping cart" or "Language selection menu" @regression @i18n @a11y @known-gap', async ({
  actor,
}, testInfo) => {
  const language = languageOf(testInfo);
  const { page } = await actor('anonymous');
  const menu = new LanguageMenu(page);
  const search = new SearchPage(page);
  const toolbar = new Toolbar(page);
  await menu.preset(language.key);
  await search.open();
  await expect(search.titleReading(language.title)).toBeVisible({ timeout: LOADED });
  // Every button the toolbar shows keeps a name (WCAG 4.1.2): a fix that drops the English names
  // without giving new ones fails here, unarmed.
  const buttons = await toolbar.buttons().all();
  expect(buttons.length, 'the toolbar shows buttons').toBeGreaterThan(2);
  for (const button of buttons) await expect(button).toHaveAccessibleName(/\S/);

  test.fail(true, await knownGap('LOCAL-73', 'accessible names stay English in every language'));
  await expect(toolbar.sideNavButton()).toHaveCount(0);
  await expect(toolbar.basketButton()).toHaveCount(0);
  await expect(menu.button()).toHaveCount(0);
  for (const button of buttons) await expect(button).not.toHaveAccessibleName(ENGLISH_TOOLBAR);
});

test("TC-I18N-13 in <LANGUAGE>, a product's price reads in the number format of <LOCALE>: 1,99 for es-ES @regression @i18n @content @known-gap", async ({
  actor,
}, testInfo) => {
  const language = languageOf(testInfo);
  const { page, api } = await actor('anonymous');
  // The page lists the catalogue in the order the shop serves it, so the first card is its first
  // product; the expected text is `Intl.NumberFormat` for <LOCALE> in the test runner (Node's ICU),
  // which writes 1,99 for es-ES as the registry gives it.
  const [first] = await new CatalogueApi(api).products();
  if (!first) throw new Error('The catalogue is empty.');
  const formatted = new Intl.NumberFormat(language.locale, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  }).format(first.price);
  const menu = new LanguageMenu(page);
  const search = new SearchPage(page);
  await menu.preset(language.key);
  await search.open();
  await expect(search.titleReading(language.title)).toBeVisible({ timeout: LOADED });
  await expect(search.prices().first()).toBeVisible();

  test.fail(true, await knownGap('LOCAL-74', "prices ignore the chosen language's number format"));
  await expect(search.prices().first()).toHaveText(new RegExp(`^\\s*${escaped(formatted)}\\s*¤`));
});
