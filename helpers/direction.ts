// Text direction (FUT-04): what a right-to-left locale changes on a page. In Arabic or Hebrew the
// document's direction is `rtl`, the inline axis starts on the right, and a row of controls reads
// from right to left: the first item of the reading order sits furthest right. These helpers read
// that from the rendered page; a case asserts on what they return.

import type { Locator, Page } from '@playwright/test';

export type Direction = 'ltr' | 'rtl';

/** The document's declared direction and language, and the direction its body is laid out in. */
export async function documentDirection(
  page: Page,
): Promise<{ dir: string | null; lang: string | null; computed: Direction }> {
  return page.evaluate(() => ({
    dir: document.documentElement.getAttribute('dir'),
    lang: document.documentElement.getAttribute('lang'),
    computed: getComputedStyle(document.body).direction as 'ltr' | 'rtl',
  }));
}

/** The direction `target` is laid out in, as the browser computed it. */
export async function directionOf(target: Locator): Promise<Direction> {
  return target.evaluate((element) => getComputedStyle(element).direction as 'ltr' | 'rtl');
}

/**
 * The text of each of `items` (its trimmed inner text, else its `aria-label`), ordered by where it
 * is drawn, from left to right. In a right-to-left layout a row reads the other way, so this is the
 * reverse of the reading order.
 */
export async function leftToRight(items: Locator): Promise<string[]> {
  const placed = await items.evaluateAll((elements) =>
    (elements as HTMLElement[]).map((element) => {
      const box = element.getBoundingClientRect();
      return {
        label: element.innerText.trim() || element.getAttribute('aria-label') || '',
        centre: box.left + box.width / 2,
      };
    }),
  );
  return placed.sort((a, b) => a.centre - b.centre).map((item) => item.label);
}

/**
 * How far `target` is from the inline-start edge of the viewport, in CSS pixels: from the left edge
 * in `ltr`, from the right edge in `rtl`. A control placed at the start of its row in one direction
 * should sit as close to the start in the other.
 */
export async function inlineStartInset(target: Locator, direction: Direction): Promise<number> {
  return target.evaluate((element, dir) => {
    const box = element.getBoundingClientRect();
    return dir === 'rtl' ? document.documentElement.clientWidth - box.right : box.left;
  }, direction);
}
