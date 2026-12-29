// The write guard on real pages: what a page, a mock and an API client may send while an environment
// limits writes, read from what the server received. The fixtures around it, and what a stopped write
// does to a case, are in fixtures/__tests__/write-guard-verdict.spec.ts.

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test as base, type BrowserContext, type Page } from '@playwright/test';
import type { DeclaredWrite } from '../../scripts/lib/write-policy.mjs';
import { newApiContext } from '../api-context';
import { blockThirdParties, delay, failWith, mockJson } from '../network';
import { servePseudoLocalized } from '../pseudo-locale';
import { BlockedWriteError, WriteGuard } from '../write-guard';

const PAGE = `<!doctype html><html lang="en"><head><title>Shop</title></head><body>
<form method="post" action="/form?secret=1"><button>Send</button></form>
<form method="post" action="/popup-form" target="_blank"><button>Send in a tab</button></form>
</body></html>`;

interface Server {
  url: string;
  /** What arrived, as `METHOD /path`, in order. */
  hits: string[];
}

const test = base.extend<{
  server: Server;
  guard: WriteGuard;
  guarded: BrowserContext;
  tab: Page;
}>({
  // One per test: a beacon of the test before could arrive late at a shared one.
  server: async ({}, use) => {
    const hits: string[] = [];
    const server = createServer((request, response) => {
      const { pathname } = new URL(request.url ?? '/', 'http://x');
      request.resume();
      if (pathname !== '/favicon.ico') hits.push(`${request.method} ${pathname}`);
      const moved = /^\/moved-(\d+)-to(\/.+)$/.exec(pathname);
      if (moved) response.writeHead(Number(moved[1]), { location: moved[2] });
      else if (pathname === '/messages.json')
        response.writeHead(200, { 'content-type': 'application/json' });
      else response.writeHead(200, { 'content-type': 'text/html' });
      response.end(pathname === '/messages.json' ? '{"title":"Hello"}' : PAGE);
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const { port } = server.address() as AddressInfo;
    await use({ url: `http://127.0.0.1:${port}`, hits });
    server.closeAllConnections();
    server.close();
  },
  guard: async ({}, use) => use(guardWith([entry('POST', '/allowed')])),
  guarded: async ({ browser, guard, server }, use) => {
    const context = await browser.newContext({ baseURL: `${server.url}/` });
    await guard.guardContext(context, `${server.url}/`);
    await use(context);
    await context.close();
  },
  tab: async ({ guarded }, use) => {
    const page = await guarded.newPage();
    await page.goto('/');
    await use(page);
  },
});

const entry = (method: string, path: string): DeclaredWrite => ({ method, path, reason: 'test' });
const guardWith = (allowed: DeclaredWrite[] | null) =>
  new WriteGuard({ allowed, mode: 'none', environment: 'shared', pack: 'shop' });

/** Send from the page and say how it ended for its script. */
const send = (page: Page, method: string, url: string) =>
  page.evaluate(
    ([verb, address]) =>
      fetch(address as string, { method: verb }).then(
        (response) => `answered ${response.status}`,
        () => 'failed',
      ),
    [method, url],
  );

const writesOf = (server: Server) => server.hits.filter((hit) => !hit.startsWith('GET '));

test('a page reads, and every write is stopped and named without its query', async ({
  tab,
  guard,
  server,
}) => {
  expect(await send(tab, 'GET', '/data')).toBe('answered 200');
  expect(await send(tab, 'HEAD', '/data')).toBe('answered 200');
  expect(guard.takeReport()).toBeNull();
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'])
    expect(await send(tab, method, '/orders/7?token=abc').catch(() => 'failed')).toBe('failed');
  expect(writesOf(server)).toEqual(['HEAD /data']);
  const report = guard.takeReport() ?? '';
  expect(report).toContain('4 write(s) the environment "shared" does not allow the pack "shop"');
  for (const method of ['POST', 'PUT', 'PATCH', 'DELETE'])
    expect(report).toContain(`  ${method} /orders/7\n`);
  expect(report).not.toContain('abc');
  expect(guard.takeReport(), 'a report is taken once').toBeNull();
});

test('a declared write passes, and only it', async ({ tab, guard, server }) => {
  expect(await send(tab, 'POST', '/allowed')).toBe('answered 200');
  expect(await send(tab, 'DELETE', '/allowed')).toBe('failed');
  expect(writesOf(server)).toEqual(['POST /allowed']);
  expect(guard.takeReport()).toContain('DELETE /allowed');
});

test('another origin is no way out', async ({ tab, guard, server }) => {
  const elsewhere = server.url.replace('127.0.0.1', 'localhost');
  expect(await send(tab, 'POST', `${elsewhere}/orders`)).toBe('failed');
  expect(writesOf(server)).toEqual([]);
  expect(guard.takeReport()).toContain('POST /orders');
});

test('forms, popups, beacons and requests kept alive are stopped too', async ({
  tab,
  guarded,
  guard,
  server,
}) => {
  const popup = guarded.waitForEvent('page');
  await tab.getByRole('button', { name: 'Send in a tab' }).click();
  await popup;
  await expect.poll(() => guard.stoppedAny).toBe(true);
  expect(guard.takeReport()).toContain('  POST /popup-form\n');

  await tab.evaluate(() => navigator.sendBeacon('/beacon', 'x'));
  await expect.poll(() => guard.stoppedAny).toBe(true);
  expect(guard.takeReport()).toContain('  POST /beacon\n');

  await tab.evaluate(() => {
    fetch('/kept', { method: 'POST', keepalive: true }).catch(() => undefined);
  });
  await expect.poll(() => guard.stoppedAny).toBe(true);
  expect(guard.takeReport()).toContain('  POST /kept\n');

  // A popup its opener keeps a hold of sends from its own scripts.
  const opened = guarded.waitForEvent('page');
  await tab.evaluate(() => void window.open('/'));
  expect(await send(await opened, 'POST', '/from-popup')).toBe('failed');
  expect(guard.takeReport()).toContain('POST /from-popup');

  // Last: a stopped form leaves the page on the browser's own error page.
  await tab.getByRole('button', { name: 'Send', exact: true }).click();
  await expect.poll(() => guard.stoppedAny).toBe(true);
  expect(guard.takeReport()).toContain('  POST /form\n');
  expect(writesOf(server)).toEqual([]);
});

// Without the check in the page each of these reaches the server in one engine or another, with no
// route and no request event.
for (const leaving of ['navigates', 'closes', 'closes with its context'] as const) {
  test(`a page that ${leaving} sends only declared writes on its way out`, async ({
    tab,
    guarded,
    guard,
    server,
  }) => {
    await tab.evaluate(() => {
      const quiet = () => undefined;
      addEventListener('pagehide', () => {
        navigator.sendBeacon('/beacon-out?token=abc', 'x');
        navigator.sendBeacon('/allowed', 'x');
        fetch('/kept-out', { method: 'POST', keepalive: true }).catch(quiet);
        fetch(new Request('/request-out', { method: 'PUT' })).catch(quiet);
        const xhr = new XMLHttpRequest();
        xhr.open('PATCH', '/xhr-out');
        xhr.send();
      });
      document.addEventListener('visibilitychange', () => navigator.sendBeacon('/hidden-out', 'x'));
    });
    if (leaving === 'navigates') await tab.goto('/data');
    else if (leaving === 'closes') await tab.close();
    else {
      guard.closing(guarded);
      await guarded.close();
    }
    if (leaving === 'navigates') {
      // Both arrive on their own time: the declared write at the server, the report at the guard.
      await expect.poll(() => writesOf(server)).toContain('POST /allowed');
      await expect.poll(() => guard.stoppedAny).toBe(true);
    }
    // Longer than another request takes to reach a server on this machine.
    await new Promise((resolve) => setTimeout(resolve, 250));
    // Closing drops even the declared beacon in some engines, and there the report too.
    expect(writesOf(server).filter((write) => write !== 'POST /allowed')).toEqual([]);
    const report = guard.takeReport();
    if (leaving === 'closes with its context')
      expect(report, 'what the run closes fails nothing').toBeNull();
    if (leaving !== 'navigates') return;
    for (const write of ['POST /beacon-out', 'POST /kept-out', 'PUT /request-out'])
      expect(report).toContain(write);
    expect(report).not.toContain('abc');
    expect(await tab.evaluate(() => sessionStorage.length), 'nothing is left behind').toBe(0);
  });
}

test('a mock that answers is fine; one that lets a write go on is held to the rules', async ({
  tab,
  guard,
  server,
}) => {
  await mockJson(tab, '**/mocked', { ok: true });
  await failWith(tab, '**/broken', 503);
  expect(await send(tab, 'POST', '/mocked')).toBe('answered 200');
  expect(await send(tab, 'POST', '/broken')).toBe('answered 503');
  expect(guard.takeReport()).toBeNull();

  await delay(tab, '**/slow', 10);
  await tab.route('**/continued', (route) => route.continue());
  await tab.route('**/fetched', async (route) => route.fulfill({ response: await route.fetch() }));
  await tab.route('**/turned', (route) => route.continue({ method: 'POST' }));
  await tab.context().route('**/in-context', (route) => route.continue());
  for (const path of ['/slow', '/continued', '/fetched', '/in-context'])
    expect(await send(tab, 'POST', path), path).toBe('failed');
  expect(await send(tab, 'GET', '/turned')).toBe('failed');
  const report = guard.takeReport() ?? '';
  for (const path of ['/slow', '/continued', '/fetched', '/in-context', '/turned'])
    expect(report).toContain(`POST ${path}`);
  expect(writesOf(server)).toEqual([]);
});

test('mocks keep working on reads and declared writes, and can be removed', async ({
  tab,
  guard,
  server,
}) => {
  const answer = (route: Parameters<Parameters<Page['route']>[1]>[0]) =>
    route.fulfill({ status: 418 });
  await tab.route('**/data', answer);
  expect(await send(tab, 'GET', '/data')).toBe('answered 418');
  await tab.unroute('**/data', answer);
  expect(await send(tab, 'GET', '/data')).toBe('answered 200');

  await tab.route('**/allowed', (route) => route.continue());
  expect(await send(tab, 'POST', '/allowed')).toBe('answered 200');
  const served = await servePseudoLocalized(tab, '**/messages.json');
  expect(await tab.evaluate(() => fetch('/messages.json').then((r) => r.text()))).toContain('⟦');
  expect(served).toHaveLength(1);
  expect(guard.takeReport()).toBeNull();
  expect(writesOf(server)).toEqual(['POST /allowed']);
});

test('a third-party host stays blocked without a word', async ({ tab, guarded, guard, server }) => {
  await blockThirdParties(guarded, ['localhost']);
  const elsewhere = server.url.replace('127.0.0.1', 'localhost');
  expect(await send(tab, 'POST', `${elsewhere}/analytics`)).toBe('failed');
  expect(guard.takeReport()).toBeNull();
  expect(writesOf(server)).toEqual([]);
});

test('a declared write the browser repeats after a redirect is reported as sent', async ({
  browser,
  server,
}) => {
  const guard = guardWith([entry('POST', '/moved-307-to/orders'), entry('POST', '/moved-303-to/')]);
  const context = await browser.newContext({ baseURL: `${server.url}/` });
  await guard.guardContext(context, `${server.url}/`);
  const page = await context.newPage();
  await page.goto('/');
  expect(await send(page, 'POST', '/moved-303-to/')).toBe('answered 200');
  expect(guard.takeReport(), 'a 303 is followed by a read').toBeNull();
  await send(page, 'POST', '/moved-307-to/orders');
  await expect.poll(() => guard.stoppedAny).toBe(true);
  expect(guard.takeReport()).toMatch(/POST \/orders \(it was sent: .* after a redirect\)/);
  await context.close();
});

test("the page's own API client and one of the core refuse before they send", async ({
  tab,
  guard,
  server,
  playwright,
}) => {
  const api = await newApiContext(playwright, { baseURL: `${server.url}/api/` }, guard);
  for (const client of [tab.request, tab.context().request, api]) {
    expect((await client.get('/data')).status()).toBe(200);
    expect((await client.post('/allowed', { data: { a: 1 } })).status()).toBe(200);
    await expect(client.delete('/orders/7?token=abc')).rejects.toThrow(
      /^Write guard: DELETE \/orders\/7 was not sent/,
    );
    await expect(client.fetch('/orders', { method: 'put' })).rejects.toThrow(BlockedWriteError);
    expect(guard.takeReport()).toContain('  DELETE /orders/7\n  PUT /orders\n');
  }
  await expect(api.post('orders')).rejects.toThrow(/POST \/api\/orders was not sent/);

  // A Request object carries its own method; here it is one a mock answered.
  await mockJson(tab, '**/replayed', {});
  const [request] = await Promise.all([
    tab.waitForRequest('**/replayed'),
    send(tab, 'POST', '/replayed'),
  ]);
  await expect(api.fetch(request)).rejects.toThrow(/POST \/replayed was not sent/);
  await expect(api.post('http://[')).rejects.toThrow(/an address that is not a URL/);
  expect(writesOf(server)).toEqual(['POST /allowed', 'POST /allowed', 'POST /allowed']);
  await api.dispose();
});

test('an API client follows the redirect of a declared write one address at a time', async ({
  playwright,
  server,
}) => {
  const paths = ['/moved-307-to/orders', '/moved-308-to/allowed', '/moved-302-to/data', '/allowed'];
  const guard = guardWith(paths.map((path) => entry('POST', path)));
  const api = await newApiContext(playwright, { baseURL: `${server.url}/` }, guard);
  await expect(api.post('/moved-307-to/orders')).rejects.toThrow(/POST \/orders was not sent/);
  expect((await api.post('/moved-308-to/allowed', { form: { a: 'b' } })).url()).toMatch(/allowed$/);
  const read = await api.post('/moved-302-to/data', { data: 'x', params: { q: '1' } });
  expect(read.url()).toBe(`${server.url}/data`);
  expect((await api.post('/moved-302-to/data', { maxRedirects: 0 })).status()).toBe(302);
  expect(server.hits).toEqual([
    'POST /moved-307-to/orders',
    'POST /moved-308-to/allowed',
    'POST /allowed',
    'POST /moved-302-to/data',
    'GET /data',
    'POST /moved-302-to/data',
  ]);
  await api.dispose();
});

test('with every write allowed nothing is installed', async ({ browser, server }) => {
  const guard = guardWith(null);
  const context = await browser.newContext({ baseURL: `${server.url}/` });
  const { route } = context;
  const { fetch } = context.request;
  await guard.guardContext(context, `${server.url}/`);
  expect(context.route).toBe(route);
  expect(context.request.fetch).toBe(fetch);
  const page = await context.newPage();
  await page.goto('/');
  expect(await send(page, 'DELETE', '/orders')).toBe('answered 200');
  expect((await page.request.delete('/orders')).status()).toBe(200);
  expect(writesOf(server)).toEqual(['DELETE /orders', 'DELETE /orders']);
  expect(guard.takeReport()).toBeNull();
  await context.close();
});
