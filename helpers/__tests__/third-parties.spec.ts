// The third-party check (GATE-22): what a page asks of other origins, told apart from what looks
// like it, and how the pack's list excuses it.

import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import {
  compareThirdParties,
  loadThirdParties,
  recordThirdParties,
  thirdPartiesOf,
  thirdPartyReport,
  type KnownThirdParty,
} from '../third-parties';

const SHOP = 'https://shop.test';
const SCRIPT = 'window.ran = true;';
// The digest of SCRIPT, so the browser runs the script that carries it.
const INTEGRITY = 'sha256-9OqpFbZ3hGTNGXfQ8qfXGVmJZgqL2BPI/bk3xuR9Aq0=';

/** Serve `body` as the shop's page and a small answer for everything else; nothing leaves. */
async function openShop(page: Page, body: string, readOrigins: string[] = []): Promise<void> {
  const html = (content: string) =>
    `<!doctype html><html lang="en"><title>t</title>${content}</html>`;
  await page.route(/.*/, async (route) => {
    const request = route.request();
    const url = new URL(request.url());
    const headers = { 'access-control-allow-origin': '*' };
    if (url.pathname === '/moved.js')
      return route.fulfill({
        status: 302,
        headers: { ...headers, location: 'https://cdn.test/a.js' },
      });
    if (request.resourceType() === 'script')
      return route.fulfill({ contentType: 'text/javascript', headers, body: SCRIPT });
    if (url.host === 'pay.test')
      return route.fulfill({
        contentType: 'text/html',
        body: html('<h1>Pay</h1><script src="https://inside.test/own.js"></script>'),
      });
    if (request.resourceType() === 'document')
      return route.fulfill({ contentType: 'text/html', body: html(body) });
    return route.fulfill({ headers, body: '' });
  });
  recordThirdParties(page, SHOP, readOrigins);
  await page.goto(`${SHOP}/cart`);
  await page.waitForLoadState('networkidle');
}

test('lists the scripts, frames and origins of others, each once and without its query', async ({
  page,
}) => {
  await openShop(
    page,
    `<script src="https://cdn.test/a.js?user=ana"></script>
     <script src="https://cdn.test/b.js" crossorigin integrity="${INTEGRITY}"></script>
     <iframe title="Pay" src="https://pay.test/form?order=7"></iframe>
     <link rel="stylesheet" href="https://fonts.test/one.css">
     <img alt="" src="https://fonts.test/two.png">`,
  );
  expect(await thirdPartiesOf(page)).toEqual([
    { kind: 'frame', source: 'https://pay.test/form' },
    { kind: 'origin', source: 'https://fonts.test' },
    { kind: 'script', source: 'https://cdn.test/a.js', integrity: false },
    { kind: 'script', source: 'https://cdn.test/b.js', integrity: true },
  ]);
});

test('lists nothing for what only looks like it', async ({ page }) => {
  await openShop(
    page,
    `<script src="/own.js"></script><script>window.inline = true;</script>
     <script src="data:text/javascript,window.data = true"></script>
     <iframe title="Own" src="/help"></iframe><iframe title="Inline" srcdoc="<p>Hi</p>"></iframe>
     <a href="https://partner.test/">Partner</a>
     <script>fetch('https://api.shop.test/items');</script>`,
    ['https://api.shop.test'],
  );
  expect(await thirdPartiesOf(page)).toEqual([]);
});

test('sees a script a page adds later, one in a frame without an address, and a redirected one', async ({
  page,
}) => {
  await openShop(
    page,
    `<script>
       const late = document.createElement('script');
       late.src = 'https://late.test/tag.js';
       late.onload = () => late.remove();
       document.head.append(late);
     </script>
     <iframe title="Inline" srcdoc="<script src='https://cdn.test/in-frame.js'></script>"></iframe>
     <script src="/moved.js"></script>`,
  );
  const found = (await thirdPartiesOf(page)) ?? [];
  expect(found.map(({ source }) => source)).toEqual([
    'https://cdn.test/a.js',
    'https://cdn.test/in-frame.js',
    'https://late.test/tag.js',
  ]);
});

test('a frame the page replaces while it is read does not break the check', async ({ page }) => {
  await openShop(
    page,
    `<script src="https://cdn.test/b.js" crossorigin integrity="${INTEGRITY}"></script>
     <iframe title="Preview" srcdoc="<p>One</p>"></iframe>`,
  );
  const preview = page.frames()[1]!;
  // The frame is gone by the time its elements are asked for.
  const locator = preview.locator.bind(preview);
  preview.locator = (...args) => {
    const found = locator(...args);
    found.evaluateAll = async () => {
      await page.locator('iframe').evaluate((element) => element.remove());
      throw new Error('locator.evaluateAll: Frame was detached');
    };
    return found;
  };
  expect(await thirdPartiesOf(page)).toEqual([
    { kind: 'script', source: 'https://cdn.test/b.js', integrity: true },
  ]);
});

test('a page nobody records is not taken for one that loads nothing', async ({ page }) => {
  expect(await thirdPartiesOf(page)).toBeNull();
});

const entry = (over: Partial<KnownThirdParty> = {}): KnownThirdParty => ({
  kind: 'script',
  source: 'https://cdn.test/a.js',
  route: '*',
  key: 'BUG-1',
  expires: '2027-02-01',
  ...over,
});
const script = (integrity: boolean, source = 'https://cdn.test/a.js') => ({
  kind: 'script' as const,
  source,
  integrity,
});
const TODAY = '2027-01-01';
const rules = (...args: Parameters<typeof compareThirdParties>) =>
  compareThirdParties(...args).new.map(({ rule }) => rule);

test('a new script, frame or origin fails, and an entry excuses its own kind, route and address', () => {
  const origin = { kind: 'origin' as const, source: 'https://cdn.test' };
  const frame = { kind: 'frame' as const, source: 'https://pay.test/form' };
  expect(rules([script(true), origin, frame], [], '/', TODAY)).toEqual([
    'new-script',
    'new-origin',
    'new-frame',
  ]);
  expect(rules([script(true)], [entry()], '/', TODAY)).toEqual([]);
  expect(rules([script(true)], [entry({ route: '/' })], '/', TODAY)).toEqual([]);
  for (const other of [
    entry({ route: '/cart' }),
    entry({ kind: 'origin', source: 'https://cdn.test' }),
    entry({ source: 'https://cdn.test/b.js' }),
    entry({ source: 'https://cdn-test/a.js' }),
  ])
    expect(rules([script(true)], [other], '/', TODAY)).toEqual(['new-script']);
});

test('a version in the address may change, a folder may not', () => {
  const list = [entry({ source: 'https://cdn.test/lib@*/a.js' })];
  expect(rules([script(true, 'https://cdn.test/lib@2.1/a.js')], list, '/', TODAY)).toEqual([]);
  expect(rules([script(true, 'https://cdn.test/lib@2/evil/a.js')], list, '/', TODAY)).toEqual([
    'new-script',
  ]);
});

test('a script without integrity fails even when it is listed, unless its vendor changes it in place', () => {
  expect(rules([script(false)], [entry()], '/', TODAY)).toEqual(['no-integrity']);
  const reason = 'the vendor publishes each version at this address';
  const inPlace = entry({ changes_in_place: reason });
  expect(rules([script(false)], [inPlace], '/', TODAY)).toEqual([]);
  const late = compareThirdParties([script(false)], [inPlace], '/', '2027-02-02');
  expect(late.new.map(({ rule }) => rule)).toEqual(['new-script', 'no-integrity']);
  expect(thirdPartyReport(late, 'third-parties-known.json')).toContain(
    '(the entry of BUG-1 expired 2027-02-01)',
  );
});

test('an entry of a route that loads it no more is listed as gone', () => {
  const list = [entry({ route: '/cart' }), entry({ route: '/' }), entry()];
  expect(compareThirdParties([], list, '/cart', TODAY).gone).toEqual([list[0]]);
});

test.describe('files', () => {
  let root: string;
  test.beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'third-parties-'));
  });
  test.afterEach(() => rmSync(root, { recursive: true, force: true }));

  test('a broken list is named entry by entry, and a missing one is empty', () => {
    const file = join(root, 'third-parties-known.json');
    expect(loadThirdParties(file)).toEqual([]);
    const load = (...entries: object[]) => {
      writeFileSync(file, JSON.stringify(entries));
      return () => loadThirdParties(file);
    };
    expect(load(entry(), entry({ changes_in_place: 'a tag manager' }))()).toHaveLength(2);
    expect(load(entry({ kind: 'origin', source: 'wss://live.test' }))()).toHaveLength(1);
    expect(load(entry({ key: '', expires: '01/02/2027' }))).toThrow(
      /entry 0 has no key; entry 0 expires is not YYYY-MM-DD/,
    );
    expect(load(entry({ kind: 'style' as never }))).toThrow(/unknown kind "style"/);
    for (const source of ['https://*.test/a.js', 'https://cdn.test', 'https://cdn.test/a.js?v=1'])
      expect(load(entry({ source })), source).toThrow(/not an address with its exact origin/);
    for (const source of ['https://*.test', 'https://cdn.test/', 'cdn.test'])
      expect(load(entry({ kind: 'origin', source })), source).toThrow(/not an exact origin/);
    expect(
      load(entry({ kind: 'origin', source: 'https://cdn.test', changes_in_place: 'x' })),
    ).toThrow(/changes_in_place is the reason of a script/);
  });
});
