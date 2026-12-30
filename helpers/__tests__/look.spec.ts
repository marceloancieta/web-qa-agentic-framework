// A look at a page (CORE-33), against real servers: what reached them says what a look changes, and
// the files it wrote say what it keeps.

import { existsSync, readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { expect, test as base } from '@playwright/test';
import { parseStep } from '../../scripts/lib/look-steps.mjs';
import type { AppPack } from '../app-pack';
import type { QaRuntime } from '../config';
import { look, type LookOptions, type LookResult } from '../look';

const PERSON = 'casey.rivers@example.test';

interface Site {
  url: string;
  hits: string[];
}

/** The page: a person's address at a known place, and one control per way out of reading. */
const page = (api: string, other: string) => `<!doctype html><html lang="en"><head>
<title>Orders</title><style>body { margin: 0; background: #fff }
#who { position: absolute; top: 0; left: 0; width: 300px; height: 40px }
main { margin-top: 60px }</style></head><body>
<div id="who"></div>
<main><h1>Loading</h1>
<p id="nick"></p>
<button id="filters">Filters</button><section id="panel" hidden><h2>Filter by</h2></section>
<button id="save">Save</button><button id="leave">Leave</button><button id="again">Again</button><button>Again</button>
<label>Search <input id="search"></label><p id="echo"></p>
<form method="post" action="/orders"><button>Order</button></form>
<a href="/logout">Sign out</a><a href="/help" target="_blank">Help</a><a href="/next">Next</a>
</main><script>
const at = (id) => document.getElementById(id);
at('filters').onclick = () => { at('panel').hidden = false; };
at('save').onclick = () => { fetch('/api/orders/42', { method: 'PUT', body: '{}' }).catch(() => {}); };
at('leave').onclick = () => { navigator.sendBeacon('/api/left', 'x'); location.href = '/next'; };
at('search').oninput = (event) => { at('echo').textContent = 'You search ' + event.target.value; };
new WebSocket(location.origin.replace('http', 'ws') + '/live');
fetch('${other}/track').catch(() => {});
fetch('${api}/orders', { method: 'POST' }).catch(() => {});
fetch('${api}/me').then((r) => r.json()).then((me) => {
  document.querySelector('h1').textContent = 'Orders';
  at('who').textContent = me.email;
  at('nick').textContent = me.username;
}).catch(() => { document.querySelector('h1').textContent = 'No data'; });
</script></body></html>`;

const test = base.extend<{
  shop: Site;
  api: Site;
  other: Site;
  serve: (answer: (request: IncomingMessage, response: ServerResponse) => void) => Promise<Site>;
  looked: (options?: Partial<LookOptions> & { does?: string[] }) => Promise<LookResult>;
}>({
  serve: async ({}, use) => {
    const servers: ReturnType<typeof createServer>[] = [];
    await use(async (answer) => {
      const hits: string[] = [];
      const server = createServer((request, response) => {
        if (request.url !== '/favicon.ico') hits.push(`${request.method} ${request.url}`);
        request.resume();
        answer(request, response);
      });
      server.on('upgrade', (request, socket) => {
        hits.push(`SOCKET ${request.url}`);
        socket.destroy();
      });
      await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
      servers.push(server);
      return { url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`, hits };
    });
    for (const server of servers) {
      server.closeAllConnections();
      server.close();
    }
  },
  api: async ({ serve }, use) => {
    await use(
      await serve((_request, response) => {
        response.writeHead(200, {
          'content-type': 'application/json',
          'access-control-allow-origin': '*',
        });
        response.end(JSON.stringify({ email: PERSON, username: 'Casey' }));
      }),
    );
  },
  other: async ({ serve }, use) => {
    await use(await serve((_request, response) => response.end('{}')));
  },
  shop: async ({ serve, api, other }, use) => {
    await use(
      await serve((request, response) => {
        if (request.url === '/private') response.writeHead(302, { location: '/login' });
        else response.writeHead(200, { 'content-type': 'text/html' });
        const body =
          request.url === '/orders'
            ? page(api.url, other.url)
            : `<!doctype html><title>Page</title><h1>${request.url === '/login' ? 'Sign in' : 'Next page'}</h1>`;
        // Later than the moment a step gives a navigation to start.
        setTimeout(() => response.end(body), request.url === '/next' ? 1_500 : 0);
      }),
    );
  },
  looked: async ({ browser, shop, api }, use, testInfo) => {
    await use(({ does = [], ...options } = {}) =>
      look({
        browser,
        device: { viewport: { width: 800, height: 600 } },
        app: {
          dir: testInfo.outputDir,
          login_path: '/login',
          app_map: { routes: ['/orders'], exclude: ['^/logout'], read_origins: [api.url] },
        } as unknown as AppPack,
        qa: { pack: 'shop', environment: 'local', baseUrl: shop.url } as QaRuntime,
        route: '/orders',
        steps: does.map((text) => ({ text, step: parseStep(text) })),
        role: null,
        signedIn: null,
        policy: { identityFields: ['email', 'username'], knownSecrets: [] },
        keepsPage: true,
        dir: testInfo.outputPath('look'),
        secretsDir: testInfo.outputPath('secrets'),
        ...options,
      }),
    );
  },
});

const kept = (name: string) =>
  readFileSync(join(test.info().outputPath('look'), name)).toString('utf8');

test('a look reads the application and its declared origin, and sends nothing else', async ({
  looked,
  shop,
  api,
  other,
}) => {
  const result = await looked({ does: ['click button "Filters"', 'click button "Save"'] });
  expect(result.error).toBeUndefined();
  expect(result.blocked_writes).toEqual(
    [`POST ${api.url}/orders`, 'PUT /api/orders/:id', 'WebSocket /live'].sort(),
  );
  expect(result.blocked_origins).toEqual([other.url]);
  expect(result.requests).toContainEqual({
    request: `GET ${api.url}/me`,
    type: 'fetch',
    status: 200,
  });
  expect(shop.hits).toEqual(['GET /orders']);
  expect(api.hits).toEqual(['GET /me']);
  expect(other.hits).toEqual([]);
  // Each view shows what its step changed.
  expect(kept('01.aria.yml')).not.toContain('Filter by');
  expect(kept('02.aria.yml')).toContain('Filter by');
  expect(result.views.map(({ after }) => after)).toEqual([
    'open /orders',
    'click button "Filters"',
    'click button "Save"',
  ]);
});

test('an origin nothing declares gives no data, and is named', async ({ looked, api, other }) => {
  const app = { app_map: { routes: ['/orders'] } } as unknown as AppPack;
  const result = await looked({ app });
  expect(result.blocked_origins).toEqual([api.url, other.url].sort());
  expect(kept('01.aria.yml')).toContain('No data');
  expect(api.hits).toEqual([]);
});

test('a write from a page that is leaving is stopped and listed', async ({ looked, shop }) => {
  const result = await looked({ does: ['click button "Leave"'] });
  expect(result.error).toBeUndefined();
  expect(result.blocked_writes).toContain('POST /api/left');
  expect(result.views[1]?.route).toBe('/next');
  expect(kept('02.aria.yml')).toContain('Next page');
  expect(shop.hits).toEqual(['GET /orders', 'GET /next']);
});

test('a control does not sign out, send a form or open a tab, and the page stays', async ({
  looked,
  shop,
}) => {
  const result = await looked({
    does: ['click link "Sign out"', 'click button "Order"', 'click link "Help"'],
  });
  expect(result.error).toBeUndefined();
  expect(result.blocked_writes).toContain('POST /orders');
  expect(result.requests.map(({ request }) => request)).not.toContain('GET /logout');
  expect(result.not_followed).toEqual(['/logout', 'a new tab']);
  expect(shop.hits).toEqual(['GET /orders']);
});

test('personal values are hidden in the tree and covered in the picture', async ({
  looked,
  page: reader,
}) => {
  await looked({ does: [`fill textbox "Search" with ${PERSON}`] });
  for (const name of ['01.aria.yml', '02.aria.yml']) {
    expect(kept(name)).not.toContain(PERSON);
    expect(kept(name)).not.toContain('Casey');
  }
  const picture = readFileSync(join(test.info().outputPath('look'), '01.png')).toString('base64');
  const pixels = await reader.evaluate(async (data) => {
    const image = new Image();
    image.src = `data:image/png;base64,${data}`;
    await image.decode();
    const canvas = document.createElement('canvas');
    canvas.width = image.width;
    canvas.height = image.height;
    const drawing = canvas.getContext('2d')!;
    drawing.drawImage(image, 0, 0);
    const at = (x: number, y: number) => [...drawing.getImageData(x, y, 1, 1).data.slice(0, 3)];
    return { person: at(5, 5), empty: at(600, 5) };
  }, picture);
  // Playwright's own cover colour, over the element that shows the address and nowhere else.
  expect(pixels).toEqual({ person: [255, 0, 255], empty: [255, 255, 255] });
});

test('without page evidence only the facts are kept', async ({ looked }) => {
  const result = await looked({ keepsPage: false });
  expect(result.views).toEqual([{ after: 'open /orders', route: '/orders', title: 'Orders' }]);
  expect(existsSync(test.info().outputPath('look'))).toBe(false);
});

test('a session that is over is said, and no step runs on the login', async ({ looked }) => {
  const result = await looked({
    route: '/private',
    role: 'customer',
    signedIn: { storageState: { cookies: [], origins: [] } },
    does: ['press Escape'],
  });
  expect(result.error).toBe('/private showed the login: the session of "customer" is over');
  expect(result.views).toHaveLength(1);
});

test('a step that fits no control, or more than one, ends the look with its reason', async ({
  looked,
}) => {
  const two = await looked({ does: ['click button "Again"', 'click button "Filters"'] });
  expect(two.error).toBe(
    'step `click button "Again"`: the page shows 2 of button "Again", and a step needs one',
  );
  expect(two.views).toHaveLength(1);
});
