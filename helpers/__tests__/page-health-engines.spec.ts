// What the page health guard makes of the messages and request types that differ by engine: each
// case runs in Chromium, Firefox and WebKit against a local server, because the texts are the
// browsers' own and cannot be written by hand.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, type Page } from '@playwright/test';
import { isStaticFile, watchPageHealth, type PageHealthOptions } from '../page-health';

const ENGINES = ['chromium', 'firefox', 'webkit'] as const;

interface Answer {
  status?: number;
  type?: string;
  headers?: Record<string, string>;
  body?: string;
}

/** A server that answers `routes` by path, and 404 to anything else. */
async function serve(routes: (path: string) => Answer | undefined): Promise<[string, Server]> {
  const server = createServer((request, response) => {
    const path = new URL(request.url ?? '/', 'http://x').pathname;
    const answer = routes(path) ?? { status: 404, type: 'text/html', body: 'not found' };
    response.writeHead(answer.status ?? 200, {
      'content-type': answer.type ?? 'text/html',
      ...answer.headers,
    });
    response.end(answer.body ?? '');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  return [`http://127.0.0.1:${(server.address() as AddressInfo).port}`, server];
}

const html = (head: string, body = '') =>
  `<!doctype html><html lang="en"><head><meta charset="utf-8"><title>t</title>${head}</head><body><main><h1>Page</h1>${body}</main></body></html>`;

for (const engine of ENGINES) {
  test.describe(`in ${engine}`, () => {
    const servers: Server[] = [];
    const started = async (routes: (path: string) => Answer | undefined) => {
      const [url, server] = await serve(routes);
      servers.push(server);
      return url;
    };
    test.afterEach(() => {
      for (const server of servers.splice(0)) {
        server.closeAllConnections();
        server.close();
      }
    });

    /** Open `url` in the engine under a guard, wait for `ready`, and return what the guard says. */
    const guarded = async (
      launch: { launch(): Promise<import('@playwright/test').Browser> },
      url: string,
      options: PageHealthOptions,
      ready: (page: Page) => Promise<void>,
    ) => {
      const browser = await launch.launch();
      try {
        const page = await browser.newPage();
        const guard = watchPageHealth(page, options);
        await page.goto(url);
        await ready(page);
        return { problems: await guard.problems(), guard };
      } finally {
        await browser.close();
      }
    };

    /** The page's own script marks the end of what it loads. */
    const settled = async (page: Page) => {
      await expect(page.locator('html')).toHaveAttribute('data-done', 'yes');
      // The browser writes its own console lines about a resource after the page has seen it fail.
      await page.waitForTimeout(300);
    };
    const DONE = "document.documentElement.setAttribute('data-done', 'yes')";

    for (const nosniff of [false, true]) {
      const headers: Record<string, string> = nosniff
        ? { 'x-content-type-options': 'nosniff' }
        : {};
      const routes = (path: string): Answer | undefined => {
        if (path === '/')
          return {
            headers,
            body: html(
              '<link rel="stylesheet" href="/theme.css">',
              `<img src="/logo.png" alt="Logo"><script>
                Promise.all(['/i18n/en.json', '/api/products/9', '/api/me', '/api/orders'].map((url) => fetch(url)))
                  .then(() => fetch('/api/orders.json', { method: 'POST' }))
                  .then(() => { window.addEventListener('load', () => ${DONE}); if (document.readyState === 'complete') ${DONE}; });
              </script>`,
            ),
          };
        if (path === '/api/me') return { status: 401, type: 'application/json', body: '{}' };
        if (path === '/api/orders') return { status: 403, type: 'application/json', body: '{}' };
        if (path.startsWith('/api/'))
          return { status: 404, type: 'application/json', headers, body: '{}' };
        return { status: 404, type: 'text/html', headers, body: 'not found' };
      };

      test(`a missing stylesheet and a missing JSON file are failed requests, a refused API call is not${nosniff ? ' (nosniff)' : ''}`, async ({
        playwright,
      }) => {
        const url = await started(routes);
        const { problems } = await guarded(playwright[engine], url, {}, settled);
        const found = problems.map(
          (p) => `${p.kind} ${/\/[\w/]+\.\w+/.exec(p.detail.replaceAll(url, ''))?.[0]}`,
        );
        expect(found.sort(), JSON.stringify(problems)).toEqual([
          'broken-image /logo.png',
          'failed-request /i18n/en.json',
          'failed-request /theme.css',
        ]);
      });

      test(`allowRequests excuses a missing file, with the lines the browser adds about it${nosniff ? ' (nosniff)' : ''}`, async ({
        playwright,
      }) => {
        const url = await started(routes);
        const options = { allowRequests: ['/theme.css', /\/logo\.png$/] };
        const { problems } = await guarded(playwright[engine], url, options, settled);
        expect(problems).toEqual([
          { kind: 'failed-request', detail: `GET ${url}/i18n/en.json: 404` },
        ]);
      });
    }

    test('a missing script, font and background image are reported once each', async ({
      playwright,
    }) => {
      const url = await started((path) =>
        path === '/'
          ? {
              body: html(
                `<style>@font-face { font-family: Brand; src: url(/brand.woff2) }
                 h1 { font-family: Brand; background: url(/hero.png) }</style>
                 <script src="/app.js"></script>`,
                `<script>window.addEventListener('load', () => document.fonts.ready.then(() => ${DONE}))</script>`,
              ),
            }
          : undefined,
      );
      const { problems } = await guarded(playwright[engine], url, {}, settled);
      expect(problems.map((p) => `${p.kind} ${p.detail.replace(url, '')}`).sort()).toEqual([
        'failed-request GET /app.js: 404',
        'failed-request GET /brand.woff2: 404',
        'failed-request GET /hero.png: 404',
      ]);
    });

    test('a route that answers 404 with a working page is not a missing file', async ({
      playwright,
    }) => {
      const url = await started((path) =>
        path === '/inventory.html'
          ? { status: 404, body: html('', `<script>${DONE}</script>`) }
          : undefined,
      );
      const { problems } = await guarded(playwright[engine], `${url}/inventory.html`, {}, settled);
      expect(problems).toEqual([]);
    });
  });
}

test('a request is for a static file by its type, or, from a script, by the name its URL ends in', () => {
  const asks = (type: string, url: string, method = 'GET') =>
    isStaticFile({ type, method, url: `http://shop.test${url}` });
  expect(asks('stylesheet', '/theme')).toBe(true);
  expect(asks('fetch', '/i18n/en.json')).toBe(true);
  expect(asks('xhr', '/i18n/en.json?v=3')).toBe(true);
  expect(asks('other', '/sprite.svg')).toBe(true);
  for (const [type, url, method] of [
    ['fetch', '/api/products/9'],
    ['fetch', '/api/files?name=en.json'],
    ['fetch', '/api/orders.json', 'POST'],
    ['xhr', '/api/export.csv'],
    ['document', '/inventory.html'],
    ['ping', '/collect', 'POST'],
  ] as const)
    expect(asks(type, url, method), `${type} ${url}`).toBe(false);
  // What the URL cannot tell, as documented: an API whose routes end in .json, and a bare file.
  expect(asks('fetch', '/api/orders/1.json')).toBe(true);
  expect(asks('fetch', '/i18n/en')).toBe(false);
});
