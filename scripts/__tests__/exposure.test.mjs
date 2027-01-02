import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { checkPack, compare, findExposed, readBaseline } from '../exposure.mjs';
import { errorPageLeaks, EXPOSED_PATHS, isSourceMap, ownScripts } from '../lib/exposure-paths.mjs';

const SHELL =
  '<!-- a licence --><!doctype html><html><title>Shop</title><div id="app"></div></html>';
/** What each address would hold, and a page or a text that only looks like it. */
const SAMPLES = {
  'environment file': ['# settings\nAPP_MODE=dev\n', 'Set APP_MODE = dev to start'],
  'git repository': ['ref: refs/heads/main\n', 'The [core] of our values'],
  'subversion repository': ['SQLite format 3\0', 'About SQLite format 3'],
  'mercurial repository': ['dotencode\nstore\n', 'Our store is open'],
  'folder index': ['\0\0\0\u0001Bud1\0', 'Buddy'],
  'password file': ['ana:$apr1$x$y\n', 'Write to ana: $5 off'],
  'database dump': ['-- MySQL dump 10.13\nCREATE TABLE x', 'We create table plans'],
  'database file': ['SQLite format 3\0', 'sqlite'],
  backup: ['PK\u0003\u0004rest', 'PK is a postcode'],
  'folder listing': ['<html><title>Index of /x</title>', '<html><title>An index of plants</title>'],
  'status page': ['<html>Apache Server Status for shop', '<html>All systems work</html>'],
  metrics: ['# HELP up Whether it runs\n# TYPE up gauge\nup 1', '# Help for customers'],
};
/** Kinds whose addresses each hold something of their own. */
const OWN_SAMPLES = {
  '/.git/config': ['[core]\n\tbare = false', 'The [core] of our values'],
  '/phpinfo.php': ['<html><title>PHP 8.3 - phpinfo()</title>', '<p>How to read phpinfo()</p>'],
  '/actuator/env': ['{"propertySources":[]}', 'About propertySources'],
  '/debug/pprof/': ['<html>Types of profiles available:', '<html>Types of profile</html>'],
  '/rails/info/properties': ['Rails version 8 Ruby version 3', 'Rails version 8 is out'],
  '/trace.axd': ['<html><h1>Application Trace</h1>', '<html>Trace your parcel</html>'],
};

test('each kind is told by its content, and a page or a text that looks like it is not', () => {
  for (const { path, kind, found } of EXPOSED_PATHS) {
    const [file, lookAlike] = OWN_SAMPLES[path] ?? SAMPLES[kind];
    assert.equal(found(file), true, `${path} (${kind})`);
    assert.equal(found(lookAlike), false, `${path}: look-alike of ${kind}`);
    assert.equal(found(SHELL), false, `${path}: the application's own page`);
    assert.equal(found(''), false, `${path}: an empty answer`);
  }
  const inPage = '<!doctype html><html><pre>\nAPP_MODE=dev\n# HELP up x\n</pre></html>';
  for (const kind of ['environment file', 'metrics'])
    assert.equal(EXPOSED_PATHS.find((entry) => entry.kind === kind).found(inPage), false, kind);
});

test('a source map is one by its fields, and only own scripts are asked for theirs', () => {
  assert.equal(isSourceMap('{"version":3,"sources":["a.ts"],"mappings":"AAAA"}'), true);
  assert.equal(isSourceMap('{"version":3,"name":"shop"}'), false);
  assert.equal(isSourceMap(SHELL), false);
  const html = `<script src="main.js?v=2"></script><script src='/a/b.mjs'></script>
    <script src="https://cdn.invalid/lib.js"></script><link rel="modulepreload" href="/main.js">
    <link rel="stylesheet" href="/x.css"><script>inline()</script>`;
  assert.deepEqual(ownScripts(html, 'https://shop.invalid/'), [
    'https://shop.invalid/main.js',
    'https://shop.invalid/a/b.mjs',
  ]);
});

test('an error page leaks a trace or a version, in its text or its headers', () => {
  for (const trace of [
    '<ul><li>&nbsp; &nbsp;at decode (/app/node_modules/router/index.js:12:5)</li></ul>',
    'x\n    at com.shop.Cart.add(Cart.java:42)\n',
    'Traceback (most recent call last)',
    "app/models/cart.rb:12:in 'add'",
    'Fatal error in /var/www/cart.php on line 12',
  ])
    assert.deepEqual(errorPageLeaks(trace), ['stack trace'], trace);
  assert.deepEqual(errorPageLeaks('<h1>Express ^4.22.1</h1>'), ['product version']);
  const headers = (init) => new Headers(init);
  assert.deepEqual(errorPageLeaks('', headers({ server: 'nginx/1.27.0' })), ['product version']);
  assert.deepEqual(errorPageLeaks('', headers({ 'x-powered-by': 'PHP/8.3' })), ['product version']);
  for (const plain of [
    'Not found. Look at our shop (open 9:30)',
    'Delivery in 2.5 days by Express',
    'Apache helicopters, 12.5 cm',
  ])
    assert.deepEqual(errorPageLeaks(plain, headers({ server: 'nginx' })), [], plain);
});

/** A `send` over a table of answers; anything else gets `fallback`. */
const sender = (answers, fallback = [404, 'Not found']) => {
  const asked = [];
  const send = async (method, address, { headers = {} } = {}) => {
    const url = new URL(address, 'http://shop.invalid/');
    asked.push({ method, path: url.pathname, headers });
    const [status, text] = answers[url.pathname] ?? fallback;
    return { status, text, url: url.href, headers: new Headers() };
  };
  return { send, asked };
};

test('an application that answers 200 with its page to everything has no finding', async () => {
  const { send, asked } = sender({}, [200, SHELL]);
  const result = await findExposed(send, 'http://shop.invalid');
  assert.deepEqual(result.findings, []);
  assert.equal(result.asked, asked.length);
  assert.ok(asked.every(({ method }) => method === 'GET'));
});

test('what is exposed is named by its address and kind, and never with its content', async () => {
  const marker = 'kept-out-of-reports';
  const { send, asked } = sender({
    '/.env': [200, ['APP_MODE', marker].join('=')],
    '/.git/HEAD': [403, 'ref: refs/heads/main'],
    '/backup.zip': [206, 'PK\u0003\u0004'],
    '/': [200, '<html><script src="/main.a1b2.js"></script></html>'],
    '/main.a1b2.js.map': [200, '{"version":3,"mappings":""}'],
    '/gone': [404, 'x\n at f (/app/x.js:1:2)\n'],
  });
  const { findings } = await findExposed(send, 'http://shop.invalid', '/gone');
  assert.deepEqual(findings, [
    { path: '/.env', kind: 'environment file' },
    { path: '/backup.zip', kind: 'backup' },
    { path: '/main.a1b2.js.map', kind: 'source map' },
    { path: '/<missing>', kind: 'stack trace' },
  ]);
  assert.ok(!JSON.stringify(findings).includes(marker));
  const ranged = asked.filter(({ headers }) => headers.range).map(({ path }) => path);
  assert.ok(ranged.includes('/backup.zip') && !ranged.includes('/.env'));
});

test('an answer made to slow the check down is read at once', () => {
  const { found } = EXPOSED_PATHS.find(({ kind }) => kind === 'environment file');
  const start = performance.now();
  assert.equal(found(`<!--${'--><!--'.repeat(20_000)}`), false);
  assert.deepEqual(errorPageLeaks('<'.repeat(200_000)), []);
  assert.ok(performance.now() - start < 2000);
});

test('a page after several comments is still a page', () => {
  const { found } = EXPOSED_PATHS.find(({ kind }) => kind === 'environment file');
  assert.equal(found('\n<!-- a -->\n<!-- b --> <!DOCTYPE html>\n<pre>\nMODE=dev\n</pre>'), false);
  assert.equal(found('<!-- a -->\nMODE=dev\n'), true);
});

test('an address that does not answer stops the check', async () => {
  const send = async () => {
    throw new TypeError('fetch failed');
  };
  await assert.rejects(findExposed(send, 'http://shop.invalid'), /fetch failed/);
});

const entry = (over) => ({
  path: '/metrics',
  kind: 'metrics',
  key: 'BUG-1',
  expires: '2027-02-01',
  ...over,
});

test('an entry excuses its own kind at its address until its day, then it must go', () => {
  const found = [
    { path: '/metrics', kind: 'metrics' },
    { path: '/main.a1b2.js.map', kind: 'source map' },
  ];
  const map = entry({ path: '/main.*.js.map', kind: 'source map', key: 'BUG-2' });
  assert.deepEqual(compare(found, [entry(), map], '2027-01-01'), {
    fresh: [],
    known: [
      { ...found[0], key: 'BUG-1' },
      { ...found[1], key: 'BUG-2' },
    ],
    gone: [],
  });
  const other = compare(found, [entry({ kind: 'debug page' })], '2027-01-01');
  assert.equal(other.fresh.length, 2);
  assert.equal(other.gone.length, 1);
  const late = compare(found.slice(0, 1), [entry({ expires: '2026-12-31' })], '2027-01-01');
  assert.deepEqual(late, { fresh: [{ ...found[0], expired: 'BUG-1' }], known: [], gone: [] });
});

test('a broken baseline is named entry by entry, and a missing one is empty', () => {
  assert.deepEqual(readBaseline(null), []);
  assert.throws(() => readBaseline('{}'), /must be a list/);
  assert.throws(
    () => readBaseline(JSON.stringify([entry(), entry({ key: '', expires: '01/02/2027' })])),
    /entry 1 has no key; entry 1 expires is not YYYY-MM-DD/,
  );
});

/** A project with one pack whose application is `handler`, and its scope. */
async function withApp(handler, checks, work) {
  const server = createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const origin = `http://127.0.0.1:${server.address().port}`;
  const root = mkdtempSync(join(tmpdir(), 'exposure-'));
  mkdirSync(join(root, 'apps', 'shop'), { recursive: true });
  const scope = {
    hosts: [origin],
    checks,
    max_requests_per_minute: 60_000,
    authorization: 'this test',
    expires: '2027-12-31',
  };
  const packs = { shop: { base_url: origin, security_scope: scope } };
  writeFileSync(
    join(root, 'qa-config.json'),
    JSON.stringify({ app: { default_environment: 'local', environments: { local: { packs } } } }),
  );
  const lines = [];
  const out = { log: (line) => lines.push(line) };
  const options = { root, pack: 'shop', today: '2027-01-01', out, env: {} };
  try {
    return await work({ root, lines, options });
  } finally {
    server.close();
    rmSync(root, { recursive: true, force: true });
  }
}

test('a pack is checked inside its scope, and its report keeps no content', async () => {
  const marker = 'kept-out-of-reports';
  const handler = (request, response) => {
    if (request.url === '/metrics') return response.end(`# HELP up ${marker}\n`);
    response.statusCode = 404;
    response.end('Not found');
  };
  await withApp(handler, ['exposure'], async ({ root, lines, options }) => {
    assert.equal(await checkPack(options), 1);
    assert.ok(lines.includes('  NEW      /metrics  metrics'));
    const report = readFileSync(join(root, 'reports/security/local-shop-exposure.json'), 'utf8');
    assert.deepEqual(JSON.parse(report).new, [{ path: '/metrics', kind: 'metrics' }]);
    assert.ok(!report.includes(marker) && !lines.join('\n').includes(marker));

    writeFileSync(join(root, 'apps/shop/exposure-known.json'), JSON.stringify([entry()]));
    assert.equal(await checkPack(options), 0);
  });
});

test('a scope without this kind of check is refused before anything is sent', async () => {
  let asked = 0;
  const handler = (_, response) => {
    asked += 1;
    response.end();
  };
  await withApp(handler, ['session'], async ({ options }) => {
    await assert.rejects(checkPack(options), /does not allow "exposure"/);
    assert.equal(asked, 0);
  });
});
