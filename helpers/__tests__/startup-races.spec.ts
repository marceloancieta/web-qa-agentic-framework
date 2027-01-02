// The start-up race sweep (GATE-33) on a page with a seeded race and on one that waits for its files.

import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import { findStartupRaces } from '../startup-races';

// `app.js` reads what `config.json` sets: after a fixed time, which is the race, or once it is there.
const RACY = `fetch('/config.json').then((r) => r.json()).then((c) => { window.config = c; });
  setTimeout(() => { document.querySelector('h1').textContent = window.config.title; }, 400);`;
const WAITING = `fetch('/config.json').then((r) => r.json())
  .then((c) => { document.querySelector('h1').textContent = c.title; });`;

const page = (script: string, extra = '') =>
  `<!doctype html><html lang="en"><title>Shop</title><link rel="stylesheet" href="/theme.css">
   <main><h1>Loading</h1></main><script src="${script}?v=1"></script>${extra}</html>`;
const ANSWERS: Record<string, [type: string, body: string]> = {
  '/racy': ['text/html', page('/racy.js')],
  '/waiting': ['text/html', page('/waiting.js')],
  '/broken': ['text/html', page('/waiting.js', '<script>console.error("always")</script>')],
  '/racy.js': ['text/javascript', RACY],
  '/waiting.js': ['text/javascript', WAITING],
  '/config.json': ['application/json', '{"title":"Our shop"}'],
  '/theme.css': ['text/css', 'h1 { color: navy }'],
  '/favicon.ico': ['image/x-icon', ''],
};

let server: Server;
let baseUrl: string;
test.beforeAll(async () => {
  server = createServer((request, response) => {
    const [type, body] = ANSWERS[new URL(request.url ?? '/', 'http://x').pathname] ?? [];
    response.writeHead(type ? 200 : 404, { 'content-type': type ?? 'text/plain' });
    response.end(body ?? '');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
});
test.afterAll(() => {
  server.close();
});

const sweep = (
  browser: import('@playwright/test').Browser,
  route: string,
  more: { limitMs?: number; now?: () => number } = {},
) =>
  findStartupRaces({
    open: async () => (await browser.newContext()).newPage(),
    route,
    baseUrl,
    delayMs: 1_500,
    limitMs: 60_000,
    ...more,
  });

test('names the file whose delay breaks the page, and only that one', async ({ browser }) => {
  const result = await sweep(browser, '/racy');
  expect(result.always).toEqual([]);
  expect(result.races).toEqual([
    {
      file: '/config.json',
      problems: [{ kind: 'uncaught-error', detail: expect.stringContaining('title') }],
    },
  ]);
  expect(result.tried).toEqual(['/config.json', '/racy.js', '/theme.css']);
});

test('passes a page that waits for its files', async ({ browser }) => {
  const result = await sweep(browser, '/waiting');
  expect(result.races).toEqual([]);
  expect(result.tried).toHaveLength(3);
});

test('a problem the page always has is no race', async ({ browser }) => {
  const result = await sweep(browser, '/broken');
  expect(result.always).toEqual([{ kind: 'console-error', detail: 'always' }]);
  expect(result.races).toEqual([]);
});

test('the time limit stops new visits and names the files left', async ({ browser }) => {
  let calls = 0;
  const result = await sweep(browser, '/racy', { limitMs: 10, now: () => (calls++ < 2 ? 0 : 10) });
  expect(result.tried).toEqual(['/config.json']);
  expect(result.races).toHaveLength(1);
  expect(result.not_tried).toEqual(['/racy.js', '/theme.css']);
});
