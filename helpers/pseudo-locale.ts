// Pseudo-localization (FUT-04): the application's own messages, rewritten so they still read, grow
// by about 40 % the way German or Finnish text does, and sit between markers. A page served them
// shows two things no English run shows:
//
// - every text a person reads that has no markers was not taken from the messages, so a translation
//   would never reach it (`untranslatedTexts`);
// - where longer text breaks the layout: clipped, spilling or wrapping where it should not
//   (`clippedText` and `textSpill` in helpers/layout.ts measure that).
//
// A pack serves its messages pseudo-localized through a handler in its `mocks/`, written with
// `servePseudoLocalized` and the URL its messages come from; specs never route the network.

import type { Locator, Page, Route } from '@playwright/test';
import type { UrlMatch } from './network';

/** Where a pseudo-localized message starts and ends. Rare enough not to occur in a page's text. */
export const PSEUDO_OPEN = '⟦';
export const PSEUDO_CLOSE = '⟧';

/** How much longer a message gets: 40 %, the growth to plan for from English. */
export const DEFAULT_EXPANSION = 0.4;

// Each ASCII letter and an accented letter of about the same width, so the text still reads and a
// font without the glyph shows at once.
const ACCENTED: Readonly<Record<string, string>> = Object.fromEntries(
  [...'abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ'].map((letter, i) => [
    letter,
    [...'àƀçðéƒĝĥîĵķļɱñöþǫŕšţûṽŵẋýžÀƁÇÐÉƑĜĤÎĴĶĻṀÑÖÞǪŔŠŢÛṼŴẊÝŽ'][i] as string,
  ]),
);

// What stays as it is: interpolations ({{name}}, {name}, {0}), format specifiers (%s, %d), HTML tags
// and entities. Changing them would break the message, not test it.
const KEPT = /(\{\{[^{}]*\}\}|\{[^{}]*\}|%[sdif]|<[^<>]+>|&[a-zA-Z#0-9]+;)/g;

/**
 * `text` pseudo-localized: its letters accented, its length grown by `expansion` with padding that
 * can wrap, and the whole between `PSEUDO_OPEN` and `PSEUDO_CLOSE`. Interpolations, format
 * specifiers, tags and entities are kept as they are. Blank text stays blank.
 */
export function pseudoLocalize(text: string, expansion = DEFAULT_EXPANSION): string {
  if (text.trim() === '') return text;
  const parts = text.split(KEPT);
  const body = parts
    .map((part, i) => (i % 2 === 1 ? part : [...part].map((c) => ACCENTED[c] ?? c).join('')))
    .join('');
  const readable = parts.filter((_, i) => i % 2 === 0).join('').length;
  const extra = Math.ceil(readable * expansion);
  // Padding in short words, so it wraps like text instead of forcing one unbreakable run.
  const padding = Array.from({ length: extra }, (_, i) => (i % 6 === 0 ? ' ' : 'ẋ')).join('');
  return `${PSEUDO_OPEN}${body}${padding}${PSEUDO_CLOSE}`;
}

/** Every string of a messages document pseudo-localized, keys and structure unchanged. */
export function pseudoLocalizeMessages(messages: unknown, expansion = DEFAULT_EXPANSION): unknown {
  if (typeof messages === 'string') return pseudoLocalize(messages, expansion);
  if (Array.isArray(messages)) return messages.map((m) => pseudoLocalizeMessages(m, expansion));
  if (messages && typeof messages === 'object') {
    return Object.fromEntries(
      Object.entries(messages).map(([key, value]) => [
        key,
        pseudoLocalizeMessages(value, expansion),
      ]),
    );
  }
  return messages;
}

/**
 * Serve the JSON messages at `url` pseudo-localized: the request goes to the application, and its
 * answer reaches the page with every string rewritten. Returns the URLs it rewrote, so a case can
 * prove its page loaded them.
 */
export async function servePseudoLocalized(
  page: Page,
  url: UrlMatch,
  expansion = DEFAULT_EXPANSION,
): Promise<string[]> {
  const served: string[] = [];
  await page.route(url, async (route: Route) => {
    const response = await route.fetch();
    if (!response.ok()) {
      await route.fulfill({ response });
      return;
    }
    served.push(route.request().url());
    await route.fulfill({
      response,
      json: pseudoLocalizeMessages(await response.json(), expansion),
    });
  });
  return served;
}

/**
 * The lines of text a person reads under `scope` that came from no pseudo-localized message: what is
 * left once every `PSEUDO_OPEN` ... `PSEUDO_CLOSE` span is taken out, line by line, keeping a line
 * that still holds a word of two letters or more. Hidden text is not read (`innerText`). `ignore`
 * leaves out lines that are data rather than interface, such as a product's name or a price.
 */
export async function untranslatedTexts(
  scope: Locator,
  { ignore = [] }: { ignore?: readonly RegExp[] } = {},
): Promise<string[]> {
  const text = await scope.innerText();
  return leftOverText(text, ignore);
}

/** The pure part of `untranslatedTexts`, for text already read. */
export function leftOverText(text: string, ignore: readonly RegExp[] = []): string[] {
  const spans = new RegExp(`${PSEUDO_OPEN}[\\s\\S]*?${PSEUDO_CLOSE}`, 'g');
  return text
    .replace(spans, '\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => /\p{L}{2,}/u.test(line))
    .filter((line) => !ignore.some((pattern) => pattern.test(line)));
}
