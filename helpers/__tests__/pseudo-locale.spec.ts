import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import { clippedText } from '../layout';
import {
  leftOverText,
  PSEUDO_CLOSE,
  PSEUDO_OPEN,
  pseudoLocalize,
  pseudoLocalizeMessages,
  servePseudoLocalized,
  untranslatedTexts,
} from '../pseudo-locale';

test('a message keeps its meaning, grows by 40 % and sits between markers', () => {
  const out = pseudoLocalize('Add to basket');
  expect(out.startsWith(PSEUDO_OPEN) && out.endsWith(PSEUDO_CLOSE)).toBe(true);
  expect(out).toContain('Àðð ţö ƀàšķéţ');
  const inner = out.slice(1, -1);
  expect(inner.length).toBeGreaterThanOrEqual(Math.ceil('Add to basket'.length * 1.4));
  expect(inner).toMatch(/ ẋ/);
  expect(pseudoLocalize('   ')).toBe('   ');
  expect(pseudoLocalize('Hi', 1).slice(1, -1)).toHaveLength(4);
});

test('interpolations, format specifiers, tags and entities are left as they are', () => {
  const out = pseudoLocalize('Hello {{name}}, {count} items in <b>{0}</b> &amp; %s left');
  for (const kept of ['{{name}}', '{count}', '<b>', '{0}', '</b>', '&amp;', '%s']) {
    expect(out).toContain(kept);
  }
  expect(out).toContain('Ĥéļļö');
  expect(out).not.toContain('Hello');
});

test('every string of a messages document is rewritten, keys and structure unchanged', () => {
  expect(
    pseudoLocalizeMessages({ TITLE: 'Search', NESTED: { LIST: ['One', 'Two'], COUNT: 3 } }),
  ).toEqual({
    TITLE: pseudoLocalize('Search'),
    NESTED: { LIST: [pseudoLocalize('One'), pseudoLocalize('Two')], COUNT: 3 },
  });
});

test('the text left outside the markers is what no message produced', () => {
  const page = [
    `${PSEUDO_OPEN}Šéàŕçĥ ẋẋẋ${PSEUDO_CLOSE}`,
    `Hard-coded label`,
    `${PSEUDO_OPEN}Ţŵö${PSEUDO_CLOSE} 42 ${PSEUDO_OPEN}ļîñé\nšþàñ${PSEUDO_CLOSE}`,
    `€ 12.50`,
    `Apple Juice (1000ml)`,
  ].join('\n');
  expect(leftOverText(page)).toEqual(['Hard-coded label', 'Apple Juice (1000ml)']);
  expect(leftOverText(page, [/^Apple Juice/])).toEqual(['Hard-coded label']);
});

// The messages come from the server as JSON and the page draws them, beside a text written into the
// page itself: the one a translation never reaches.
const PAGE = `<!doctype html><html lang="en"><head><title>Shop</title></head><body><main>
<h1 id="title"></h1><nav style="width: 120px; overflow: hidden; white-space: nowrap">
<span id="basket"></span></nav><p>Free shipping today</p></main><script>
fetch('/i18n/en.json').then((r) => r.json()).then((m) => {
  document.getElementById('title').textContent = m.TITLE;
  document.getElementById('basket').textContent = m.BASKET;
  document.body.dataset.ready = '1';
});
</script></body></html>`;

let server: Server;
let origin = '';
test.beforeAll(async () => {
  server = createServer((request, response) => {
    if (request.url === '/i18n/en.json') {
      response.writeHead(200, { 'content-type': 'application/json' });
      response.end(JSON.stringify({ TITLE: 'Shop', BASKET: 'Your basket' }));
    } else if (request.url === '/i18n/gone.json') {
      response.writeHead(404).end();
    } else {
      response.writeHead(200, { 'content-type': 'text/html' });
      response.end(PAGE);
    }
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  origin = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => new Promise<void>((resolve) => server.close(() => resolve())));

test('served pseudo-localized, the page shows its hard-coded text and the label that no longer fits', async ({
  page,
}) => {
  await page.goto(`${origin}/`);
  await expect(page.locator('body[data-ready]')).toBeAttached();
  const main = page.getByRole('main');
  expect(await untranslatedTexts(main)).toEqual(['Shop', 'Your basket', 'Free shipping today']);
  expect(await clippedText(page.locator('nav'))).toEqual([]);

  const served = await servePseudoLocalized(page, '**/i18n/*.json');
  await page.reload();
  await expect(page.locator('body[data-ready]')).toBeAttached();
  expect(served).toEqual([`${origin}/i18n/en.json`]);
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(pseudoLocalize('Shop'));
  expect(await untranslatedTexts(main)).toEqual(['Free shipping today']);
  const clipped = await clippedText(page.locator('nav'));
  expect(clipped.map((c) => c.text)).toEqual([pseudoLocalize('Your basket')]);
});

test('an answer that is not OK reaches the page as it is', async ({ page }) => {
  const served = await servePseudoLocalized(page, '**/i18n/*.json');
  const response = await page.goto(`${origin}/i18n/gone.json`);
  expect(response?.status()).toBe(404);
  expect(served).toEqual([]);
});
