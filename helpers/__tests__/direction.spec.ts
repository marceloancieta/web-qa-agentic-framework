import { expect, test } from '@playwright/test';
import { directionOf, documentDirection, inlineStartInset, leftToRight } from '../direction';

// A header with a logo at the start of its row and three links after it, laid out with flexbox so
// the browser mirrors it in a right-to-left document, as a real page built on logical layout does.
const header = (dir: 'ltr' | 'rtl', lang: string) => `<!doctype html>
<html lang="${lang}" dir="${dir}"><head><title>Header</title><style>
  body { margin: 0; } header { display: flex; gap: 16px; padding-inline-start: 8px; width: 600px; }
  a, span { display: inline-block; padding: 4px; }
</style></head><body><header><span id="logo">Logo</span>
<nav><a href="#a">One</a><a href="#b">Two</a><a href="#c" aria-label="Three"></a></nav>
</header><p id="fixed" dir="ltr">ltr island</p></body></html>`;

test('a left-to-right page reads its row from left to right, its start on the left', async ({
  page,
}) => {
  await page.setViewportSize({ width: 600, height: 300 });
  await page.setContent(header('ltr', 'en'));
  expect(await documentDirection(page)).toEqual({ dir: 'ltr', lang: 'en', computed: 'ltr' });
  expect(await leftToRight(page.locator('nav a'))).toEqual(['One', 'Two', 'Three']);
  expect(await inlineStartInset(page.locator('#logo'), 'ltr')).toBe(8);
});

test('a right-to-left page mirrors the row and keeps the logo at its start, on the right', async ({
  page,
}) => {
  await page.setViewportSize({ width: 600, height: 300 });
  await page.setContent(header('rtl', 'ar'));
  expect(await documentDirection(page)).toEqual({ dir: 'rtl', lang: 'ar', computed: 'rtl' });
  expect(await leftToRight(page.locator('nav a'))).toEqual(['Three', 'Two', 'One']);
  expect(await inlineStartInset(page.locator('#logo'), 'rtl')).toBe(8);
  // Measured from the wrong edge, the logo is nowhere near the start: the check can fail.
  expect(await inlineStartInset(page.locator('#logo'), 'ltr')).toBeGreaterThan(400);
  expect(await directionOf(page.locator('#fixed'))).toBe('ltr');
});

test('a page that declares rtl but lays its row out left to right is caught', async ({ page }) => {
  await page.setViewportSize({ width: 600, height: 300 });
  // A row positioned with physical properties does not mirror: the defect an RTL case looks for.
  await page.setContent(
    header('rtl', 'he').replace('display: flex;', 'display: flex; direction: ltr;'),
  );
  expect((await documentDirection(page)).computed).toBe('rtl');
  expect(await leftToRight(page.locator('nav a'))).toEqual(['One', 'Two', 'Three']);
  expect(await inlineStartInset(page.locator('#logo'), 'rtl')).toBeGreaterThan(400);
});
