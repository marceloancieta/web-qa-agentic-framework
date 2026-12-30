// What the page health guard makes of the messages and request types that differ by engine: each
// case runs in Chromium, Firefox and WebKit against a local server, because the texts are the
// browsers' own and cannot be written by hand.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test, type Browser } from '@playwright/test';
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

    let browser: Browser;
    test.beforeAll(async ({ playwright }) => {
      browser = await playwright[engine].launch();
    });
    test.afterAll(() => browser.close());

    /** Open `url` in the engine under a guard, wait for the page's end, and return what it found. */
    const guarded = async (url: string, options: PageHealthOptions = {}) => {
      const page = await browser.newPage();
      try {
        const guard = watchPageHealth(page, options);
        await page.goto(url);
        await expect(page.locator('html')).toHaveAttribute('data-done', 'yes');
        // The browser writes its console lines about a resource after the page has seen it fail.
        await page.waitForTimeout(300);
        return { problems: await guard.problems(), notes: guard.notes() };
      } finally {
        await page.close();
      }
    };

    /** The page's own script marks the end of what it loads. */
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

      test(`a missing stylesheet and a missing JSON file are failed requests, a refused API call is not${nosniff ? ' (nosniff)' : ''}`, async () => {
        const url = await started(routes);
        const { problems } = await guarded(url);
        const found = problems.map(
          (p) => `${p.kind} ${/\/[\w/]+\.\w+/.exec(p.detail.replaceAll(url, ''))?.[0]}`,
        );
        expect(found.sort(), JSON.stringify(problems)).toEqual([
          'broken-image /logo.png',
          'failed-request /i18n/en.json',
          'failed-request /theme.css',
        ]);
      });

      test(`allowRequests excuses a missing file, with the lines the browser adds about it${nosniff ? ' (nosniff)' : ''}`, async () => {
        const url = await started(routes);
        const options = { allowRequests: ['/theme.css', /\/logo\.png$/] };
        const { problems } = await guarded(url, options);
        expect(problems).toEqual([
          { kind: 'failed-request', detail: `GET ${url}/i18n/en.json: 404` },
        ]);
      });
    }

    test('a file the browser says twice it refused is one problem, and another file is its own', async () => {
      // Chromium wrote this line twice for one stylesheet in a CI run, and does not do it on demand.
      const url = await started((path) =>
        path === '/'
          ? {
              body: html(
                '',
                `<script>
                  for (const file of ['/theme.css', '/theme.css', '/print.css'])
                    console.error("Refused to apply style from '" + location.origin + file +
                      "' because its MIME type ('text/html') is not a supported stylesheet MIME type");
                  ${DONE};
                </script>`,
              ),
            }
          : undefined,
      );
      const { problems } = await guarded(url);
      expect(
        problems.map(({ kind, detail }) => `${kind} ${/\/\w+\.css/.exec(detail)?.[0]}`),
      ).toEqual(['failed-request /theme.css', 'failed-request /print.css']);
    });

    test('a missing script, font and background image are reported once each', async () => {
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
      const { problems } = await guarded(url);
      expect(problems.map((p) => `${p.kind} ${p.detail.replace(url, '')}`).sort()).toEqual([
        'failed-request GET /app.js: 404',
        'failed-request GET /brand.woff2: 404',
        'failed-request GET /hero.png: 404',
      ]);
    });

    /**
     * A page that breaks `default-src 'self'` with a style, an image, a frame, a request and a form
     * sent to another origin, and a framed page that breaks its own `frame-ancestors`. `header`
     * carries both policies.
     */
    const policyBreaker = async (header: string, policy = '') => {
      const other = await started((path) => {
        if (path === '/logo.svg')
          return {
            type: 'image/svg+xml',
            body: '<svg xmlns="http://www.w3.org/2000/svg" width="9" height="9"></svg>',
          };
        if (path === '/framed')
          return { headers: { [header]: "frame-ancestors 'none'" }, body: html('') };
        if (path === '/widget' || path === '/form') return { body: html('') };
        return { type: 'application/json', headers: { 'access-control-allow-origin': '*' } };
      });
      return started((path) => {
        if (path === '/')
          return {
            headers: { [header]: `default-src 'self'; form-action 'self'${policy}` },
            body: html(
              '<style>h1 { color: navy }</style>',
              `<img src="${other}/logo.svg" alt="Logo"><iframe title="Widget" src="${other}/widget"></iframe>
               <iframe title="Sent" name="sent"></iframe>
               <form action="${other}/form" method="post" target="sent"></form><script src="/page.js"></script>`,
            ),
          };
        if (path === '/framing')
          return {
            body: html(
              '',
              `<iframe title="Framed" src="${other}/framed"></iframe><script src="/done.js"></script>`,
            ),
          };
        if (path === '/done.js')
          return {
            type: 'text/javascript',
            body: `window.addEventListener('load', () => ${DONE});`,
          };
        if (path === '/page.js')
          return {
            type: 'text/javascript',
            // In Firefox, submit() throws when the policy blocks the form.
            body: `try { document.forms[0].submit(); } catch { /* blocked */ }
              fetch('${other}/data').catch(() => undefined).then(() => setTimeout(() => ${DONE}, 300));`,
          };
        return undefined;
      });
    };

    test('a report-only policy is noted and is no problem', async () => {
      // `sandbox` is one of the directives a report-only policy cannot hold, which is logged too.
      const url = await policyBreaker('content-security-policy-report-only', '; sandbox');
      const page = await guarded(url);
      expect(page.problems).toEqual([]);
      const notes = page.notes;
      expect(new Set(notes.map((n) => n.kind))).toEqual(new Set(['report-only-policy']));
      expect(notes.some((n) => /fram(?:e-src|ing)/i.test(n.detail))).toBe(true);
      expect(notes.some((n) => n.detail.includes('form-action'))).toBe(true);
      expect(new Set(notes.map((n) => n.detail)).size).toBe(notes.length);

      const framing = await guarded(`${url}/framing`);
      expect(framing.problems).toEqual([]);
      expect(framing.notes.some((n) => n.detail.includes('frame-ancestors'))).toBe(true);
    });

    test('a violation of an enforced policy is still a problem', async () => {
      const url = await policyBreaker('content-security-policy');
      const page = await guarded(url);
      const details = page.problems.filter((p) => p.kind === 'console-error').map((p) => p.detail);
      for (const blocked of [/styl/i, /\/logo\.svg/, /fram(?:e-src|ing)/i, /\/data/, /form-action/])
        expect(
          details.some((detail) => blocked.test(detail)),
          String(blocked),
        ).toBe(true);
      expect(page.notes).toEqual([]);

      const framing = await guarded(`${url}/framing`);
      expect(framing.problems.map((p) => p.detail).join('\n')).toContain('frame-ancestors');
      expect(framing.notes).toEqual([]);
    });

    test('an error the application logs about a report-only policy is its own error', async () => {
      const quoted =
        'CSP monitor: Framing \'x\' violates the following report-only Content Security Policy directive: "frame-src"';
      const url = await started((path) =>
        path === '/'
          ? { body: html('', `<script>console.error(${JSON.stringify(quoted)}); ${DONE}</script>`) }
          : undefined,
      );
      const { problems, notes } = await guarded(url);
      expect(problems).toEqual([{ kind: 'console-error', detail: quoted }]);
      expect(notes).toEqual([]);
    });

    test("a third party's uncaught error can be allowed with a reason; the application's still counts", async () => {
      const widget = await started(() => ({
        body: html(
          '',
          `<script>
            Promise.reject(new Error('captcha widget: no answer'));
            setTimeout(() => { throw new Error('captcha widget: timed out'); }, 0);
          </script>`,
        ),
      }));
      const url = await started((path) =>
        path === '/'
          ? {
              body: html(
                '',
                `<iframe title="Captcha" src="${widget}/"></iframe><script>
                  setTimeout(() => { throw new Error('basket is undefined'); }, 0);
                  window.addEventListener('load', () => setTimeout(() => ${DONE}, 100));
                </script>`,
              ),
            }
          : undefined,
      );
      const all = await guarded(url);
      expect(all.problems.map((p) => p.kind)).toEqual(Array(3).fill('uncaught-error'));
      expect(all.notes).toEqual([]);

      for (const match of ['captcha widget:', /captcha widget: \w+/g]) {
        const reason = 'the captcha throws in its own frame';
        const { problems, notes } = await guarded(url, { allowErrors: [{ match, reason }] });
        expect(problems).toEqual([{ kind: 'uncaught-error', detail: 'basket is undefined' }]);
        expect(notes.map((n) => n.kind)).toEqual(['allowed-error', 'allowed-error']);
        for (const { detail } of notes)
          expect(detail).toMatch(/captcha widget: .* \(the captcha throws in its own frame\)$/);
      }
    });

    test('a route that answers 404 with a working page is not a missing file', async () => {
      const url = await started((path) =>
        path === '/inventory.html'
          ? { status: 404, body: html('', `<script>${DONE}</script>`) }
          : undefined,
      );
      const { problems } = await guarded(`${url}/inventory.html`);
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
