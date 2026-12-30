// What a read-only browser may ask for: the walk, a look and an exploratory session share it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import { walk } from '../app-map.mjs';
import { mapDrift } from '../lib/app-map-drift.mjs';
import {
  blockedOriginsNote,
  readOriginProblems,
  requestDecision,
  requestName,
  socketOrigin,
} from '../lib/read-scope.mjs';

const API = 'https://api.shop.test';
const SCOPE = {
  origin: 'http://localhost:4000',
  sessionWrites: ['POST /api/renew'],
  readOrigins: [API],
};
const decide = (method, url, scope = SCOPE) => requestDecision({ method, url }, scope);

test('reads of the application pass, and its writes do not unless they renew the session', () => {
  assert.deepEqual(decide('GET', 'http://localhost:4000/inventory?q=1'), { allow: true });
  assert.deepEqual(decide('options', 'http://localhost:4000/api'), { allow: true });
  assert.deepEqual(decide('GET', 'data:image/png;base64,AAAA'), { allow: true });
  assert.deepEqual(decide('post', 'http://localhost:4000/api/renew'), { allow: true });
  assert.equal(decide('PUT', 'http://localhost:4000/api/renew').allow, false);
  assert.deepEqual(decide('POST', 'http://localhost:4000/api/orders/42?q=1'), {
    allow: false,
    reason: 'write',
    write: 'POST /api/orders/:id',
  });
});

test('a declared origin is read and never written, whatever the session may write', () => {
  assert.deepEqual(decide('GET', `${API}/orders`), { allow: true });
  assert.deepEqual(decide('GET', `${API}/fonts/a.woff2`), { allow: true });
  const refused = { allow: false, reason: 'write', write: `POST ${API}/orders/:id` };
  assert.deepEqual(decide('POST', `${API}/orders/42`), refused);
  const writing = { ...SCOPE, writes: 'allowed' };
  assert.deepEqual(decide('DELETE', 'http://localhost:4000/api/orders/1', writing), {
    allow: true,
  });
  assert.deepEqual(decide('POST', `${API}/orders/42`, writing), refused);
  // The renewal belongs to the application, not to the same path of another host.
  assert.equal(decide('POST', `${API}/api/renew`).allow, false);
});

test('any other origin is blocked and named without its path or query', () => {
  for (const url of [
    'https://fonts.test/a.css?q=1',
    'http://localhost:4001/',
    'http://api.shop.test/orders',
    'https://api.shop.test.evil.test/',
  ])
    assert.deepEqual(decide('GET', url), {
      allow: false,
      reason: 'origin',
      origin: new URL(url).origin,
    });
  assert.equal(blockedOriginsNote([], 'shop'), null);
  assert.match(blockedOriginsNote([API], 'shop'), /1 other origin.*api\.shop\.test.*apps\/shop/);
});

test('names carry no query, and a socket belongs to the origin of its host', () => {
  const name = (url) => requestName({ method: 'GET', url }, SCOPE.origin);
  assert.equal(name('http://localhost:4000/orders/7?q=1'), 'GET /orders/:id');
  assert.equal(name(`${API}/orders/7?q=1`), `GET ${API}/orders/:id`);
  assert.equal(socketOrigin('wss://api.shop.test/live?q=1'), API);
  assert.equal(socketOrigin('ws://localhost:4000/live'), 'http://localhost:4000');
});

test('a declared origin is an origin and nothing more', () => {
  assert.deepEqual(readOriginProblems(undefined), []);
  assert.deepEqual(readOriginProblems([API, 'http://localhost:4001']), []);
  for (const wrong of [`${API}/`, `${API}/v1`, 'api.shop.test', 'https://*.shop.test/', '*', 7])
    assert.equal(readOriginProblems([wrong]).length, 1, String(wrong));
  assert.match(readOriginProblems('x')[0], /must be a list/);
});

test('the walk reads a declared origin, and names the writes and the origins it blocked', async () => {
  const hits = { api: [], other: [] };
  const servers = [];
  const listen = async (answer) => {
    const server = createServer(answer);
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    servers.push(server);
    return `http://127.0.0.1:${server.address().port}`;
  };
  const record = (name) => (request, response) => {
    hits[name].push(`${request.method} ${request.url}`);
    response.writeHead(200, {
      'content-type': 'application/json',
      'access-control-allow-origin': '*',
      'access-control-allow-methods': '*',
    });
    response.end('{"name":"Juice"}');
  };
  const api = await listen(record('api'));
  const other = await listen(record('other'));
  const app = await listen((_request, response) => {
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end(`<!doctype html><title>Shop</title><main><h1>Loading</h1></main><script>
      new WebSocket('${other}'.replace('http', 'ws') + '/live?q=1');
      fetch('${other}/track/7?q=1').catch(() => {});
      fetch('${api}/orders/42', { method: 'DELETE' }).catch(() => {});
      fetch('${api}/products/42').then((r) => r.json())
        .then(({ name }) => { document.querySelector('h1').textContent = name; })
        .catch(() => { document.querySelector('h1').textContent = 'No data'; });</script>`);
  });
  try {
    const declared = await walk({ baseUrl: app, readOrigins: [api] });
    assert.deepEqual(declared.routes[0].headings, ['h1 Juice']);
    assert.deepEqual(declared.routes[0].api_calls, [
      `DELETE ${api}/orders/:id`,
      `GET ${api}/products/:id`,
    ]);
    assert.deepEqual(declared.blocked_writes, [`DELETE ${api}/orders/:id`]);
    assert.deepEqual(declared.blocked_origins, [other]);
    assert.ok(!hits.api.some((hit) => hit.startsWith('DELETE')), 'the write reached the API');

    const undeclared = await walk({ baseUrl: app });
    assert.deepEqual(undeclared.routes[0].headings, ['h1 No data']);
    assert.deepEqual(undeclared.blocked_origins, [api, other].sort());
    assert.deepEqual(hits.other, []);
    // What the walk blocked is its own bookkeeping, not the application.
    assert.deepEqual(mapDrift({ ...declared, blocked_origins: [] }, declared), []);
  } finally {
    for (const server of servers) server.close();
  }
});
