import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { configErrors, configWarnings } from '../config-check.mjs';
import { REPO_ROOT } from '../lib/cli.mjs';
import { openScope, rateFile, ScopeRefusal, takeTurn } from '../lib/scoped-client.mjs';
import {
  SCOPE_CHECKS,
  scopeLines,
  scopeProblem,
  scopeShapeProblems,
} from '../lib/security-scope.mjs';

const TODAY = '2027-03-31';
const BASE = 'https://qa.demo.test';
const scope = {
  hosts: [BASE],
  checks: ['authorization', 'exposure'],
  max_requests_per_minute: 60,
  authorization: 'SEC-142',
  expires: TODAY,
};

test('a check needs a complete scope of its kind that has not expired', () => {
  const ask = (changes, today = TODAY) =>
    scopeProblem(
      { production: false, scope, check: 'exposure', baseUrl: `${BASE}/app`, ...changes },
      today,
    );
  assert.equal(ask({}), null, 'the last day still holds');
  assert.match(ask({}, '2027-04-01'), /expired on 2027-03-31: renew it with whoever gave SEC-142/);
  assert.match(ask({ scope: undefined }), /has no security_scope/);
  assert.match(ask({ check: 'session' }), /does not allow "session"; it allows authorization/);
  assert.match(ask({ check: 'flood' }), /not a kind of active check/);
  assert.match(ask({ baseUrl: 'https://www.demo.test' }), /outside security_scope\.hosts/);
  assert.match(ask({ baseUrl: 'http://qa.demo.test' }), /outside/, 'the protocol counts');
  for (const field of Object.keys(scope))
    assert.match(ask({ scope: { ...scope, [field]: undefined } }), new RegExp(`has no ${field}`));
});

test('production is refused whatever the scope says', () => {
  const asked = { production: true, scope, check: 'exposure', baseUrl: BASE };
  assert.match(scopeProblem(asked, TODAY), /production; active security checks never run there/);
});

test('a scope names exact origins, known kinds, a whole rate and a real day', () => {
  const problems = (changes) => scopeShapeProblems({ ...scope, ...changes }).join('\n');
  assert.equal(problems({}), '');
  for (const host of [
    'https://*.demo.test',
    `${BASE}/`,
    `${BASE}/app`,
    'qa.demo.test',
    'ftp://qa.demo.test',
  ])
    assert.match(problems({ hosts: [host] }), /not an exact origin/, host);
  assert.match(problems({ checks: ['exposure', 'flood'] }), /has "flood"/);
  for (const rate of [0.5, -1, '60'])
    assert.match(problems({ max_requests_per_minute: rate }), /whole number/, String(rate));
  assert.match(problems({ expires: '2027-02-31' }), /not a date/);
});

test('the report names the scope and what reached each host', () => {
  const lines = scopeLines({
    environment: 'qa',
    pack: 'demo',
    check: 'exposure',
    scope,
    sent: { [BASE]: 3 },
  }).join('\n');
  for (const part of ['exposure on demo in qa', 'SEC-142', TODAY, `${BASE} (3 requests)`, '60'])
    assert.ok(lines.includes(part), part);
});

test('the schema and the code know the same kinds', () => {
  const schema = JSON.parse(
    readFileSync(join(REPO_ROOT, 'schemas', 'qa-config.schema.json'), 'utf8'),
  );
  const { checks } = schema.$defs.pack.properties.security_scope.properties;
  assert.deepEqual(checks.items.enum, SCOPE_CHECKS);
});

test('config:check refuses a scope in production or badly written, and warns of an expired one', () => {
  const config = (name, changes = {}) => {
    const base = JSON.parse(readFileSync(join(REPO_ROOT, 'qa-config.example.json'), 'utf8'));
    const pack = { base_url: BASE, actors: {}, security_scope: { ...scope, ...changes } };
    base.app.environments[name] = { packs: { demo: pack } };
    return base;
  };
  const errors = (...args) => configErrors(config(...args)).filter((e) => e.includes(args[0]));
  assert.deepEqual(errors('qa'), []);
  assert.match(errors('production').join(), /never run: remove it/);
  assert.match(errors('qa', { expires: '2027-02-31' }).join(), /expires/);
  assert.match(errors('qa', { hosts: [`${BASE}/app`] }).join(), /hosts/);
  const warned = (today) => configWarnings(config('qa'), today).filter((w) => w.includes('.qa.'));
  assert.deepEqual(warned(TODAY), []);
  assert.match(warned('2027-04-01').join(), /expired on 2027-03-31/);
});

/** A repository with one pack, and the options that open its scope. */
function project(t, entry, environment = {}) {
  const root = mkdtempSync(join(tmpdir(), 'scope-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  mkdirSync(join(root, 'apps', 'demo'), { recursive: true });
  const write = { method: 'POST', path: '/api/login', reason: 'signing in changes no data' };
  writeFileSync(
    join(root, 'apps', 'demo', 'app.json'),
    JSON.stringify({ writes: { always: [write] } }),
  );
  const packs = { demo: { base_url: BASE, security_scope: scope, actors: {}, ...entry } };
  writeFileSync(
    join(root, 'qa-config.json'),
    JSON.stringify({
      app: { default_environment: 'qa', environments: { qa: { ...environment, packs } } },
    }),
  );
  return { root, pack: 'demo', check: 'exposure', env: {}, today: TODAY, turn: async () => {} };
}

/** A fetch that answers from a list and records what it was asked. */
function answering(...answers) {
  const asked = [];
  const fetchImpl = async (url, options) => {
    asked.push({ url, ...options });
    const { status = 200, location } = answers.shift() ?? {};
    return new Response(status === 204 ? null : 'answer', {
      status,
      headers: location ? { location } : {},
    });
  };
  return { asked, fetchImpl };
}

test('a refused check sends nothing and says which entry to read', (t) => {
  const { asked, fetchImpl } = answering();
  const open = (entry, environment, options) =>
    openScope({ ...project(t, entry, environment), fetchImpl, ...options });
  assert.throws(() => open({ security_scope: undefined }), /environments\.qa\.packs\.demo/);
  assert.throws(() => open({}, { production: true }), ScopeRefusal);
  assert.throws(() => open({}, {}, { today: '2027-04-01' }), /expired/);
  assert.throws(
    () => open({}, {}, { env: { QA_DEMO_BASE_URL: 'https://www.demo.test' } }),
    /outside security_scope\.hosts/,
  );
  assert.equal(asked.length, 0);
});

test('a host outside the scope is never contacted, by an address or by a redirect', async (t) => {
  const { asked, fetchImpl } = answering({ status: 302, location: 'https://evil.test/a?token=x' });
  const client = openScope({ ...project(t), fetchImpl });
  await assert.rejects(client.send('GET', 'https://evil.test/'), ScopeRefusal);
  await assert.rejects(client.send('GET', '//evil.test/'), ScopeRefusal);
  assert.equal(asked.length, 0);
  await assert.rejects(client.send('GET', '/go'), (error) => {
    assert.ok(error instanceof ScopeRefusal);
    assert.ok(!error.message.includes('token'), 'the query stays out of the message');
    return true;
  });
  assert.deepEqual(
    asked.map((request) => request.url),
    [`${BASE}/go`],
  );
  assert.deepEqual(client.sent, { [BASE]: 1 });
});

test('a redirect inside the scope is followed as a browser does, without the session elsewhere', async (t) => {
  const api = 'https://api.demo.test';
  const { asked, fetchImpl } = answering(
    { status: 302, location: '/next' },
    { status: 307, location: `${api}/end` },
    { status: 200 },
  );
  const entry = { allow_writes: true, security_scope: { ...scope, hosts: [BASE, api] } };
  const client = openScope({ ...project(t, entry), fetchImpl });
  const headers = { Cookie: 'sid=1', Authorization: 'Bearer 1', accept: 'text/html' };
  const answer = await client.send('POST', '/start', { headers, body: 'a=1' });
  assert.equal(answer.url, `${api}/end`);
  assert.deepEqual(
    asked.map(({ method, body }) => [method, body]),
    [
      ['POST', 'a=1'],
      ['GET', undefined],
      ['GET', undefined],
    ],
  );
  assert.equal(asked[1].headers.Cookie, 'sid=1');
  assert.deepEqual(asked[2].headers, { accept: 'text/html' });
  assert.deepEqual(client.sent, { [BASE]: 2, [api]: 1 });
});

test('a redirect can be read instead of followed, and a loop ends', async (t) => {
  const loop = { status: 302, location: '/again' };
  const { asked, fetchImpl } = answering(...Array(20).fill(loop));
  const client = openScope({ ...project(t), fetchImpl });
  assert.equal((await client.send('GET', '/again', { redirect: false })).status, 302);
  assert.equal(asked.length, 1);
  await assert.rejects(client.send('GET', '/again'), /redirected more than 5 times/);
});

test('a scope allows no write by itself, nor does a redirect bring one', async (t) => {
  const { asked, fetchImpl } = answering({}, { status: 307, location: '/api/orders' });
  const client = openScope({ ...project(t), fetchImpl });
  await assert.rejects(client.send('DELETE', '/api/orders/1'), /allow_writes does not let/);
  assert.equal(asked.length, 0);
  assert.equal((await client.send('post', '/api/login')).status, 200, 'the pack always allows it');
  await assert.rejects(client.send('POST', '/api/login'), /POST \/api\/orders is a write/);
  assert.equal(asked.length, 2);
});

test('an error is an answer, sent once', async (t) => {
  const { asked, fetchImpl } = answering({ status: 503 });
  const client = openScope({ ...project(t), fetchImpl });
  assert.equal((await client.send('GET', '/')).status, 503);
  assert.equal(asked.length, 1);
});

test('turns are spread over the minute, and an idle client does not save them up', async (t) => {
  const { root } = project(t);
  const file = join(root, 'reports', 'security', '.rate-test');
  let clock = 1_000_000;
  const waits = [];
  const take = () =>
    takeTurn(file, 60, { now: () => clock, wait: async (ms) => void waits.push(ms) });
  await take();
  await take();
  await take();
  assert.deepEqual(waits, [1000, 2000]);
  clock += 60_000;
  await take();
  await take();
  assert.deepEqual(waits, [1000, 2000, 1000]);
});

test('two processes share the rate against a real server', async (t) => {
  const times = [];
  const server = createServer((request, response) => {
    times.push(Date.now());
    response.end('ok');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  const origin = `http://127.0.0.1:${server.address().port}`;
  const entry = {
    base_url: origin,
    security_scope: { ...scope, hosts: [origin], max_requests_per_minute: 600 },
  };
  const { root } = project(t, entry);
  const client = pathToFileURL(join(REPO_ROOT, 'scripts', 'lib', 'scoped-client.mjs')).href;
  const code = `import { openScope } from ${JSON.stringify(client)};
    const scope = openScope({ root: ${JSON.stringify(root)}, pack: 'demo', check: 'exposure', env: {}, today: '${TODAY}' });
    await Promise.all([1, 2, 3].map(() => scope.send('GET', '/')));`;
  const run = () =>
    new Promise((resolve) => {
      const child = spawn(process.execPath, ['--input-type=module', '-e', code], {
        stdio: 'inherit',
      });
      child.on('exit', resolve);
    });
  // The next turn is set ahead of both processes, so how long each takes to start changes nothing.
  const first = Date.now() + 2000;
  const file = rateFile(root, 'qa', 'demo');
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, String(first));
  assert.deepEqual(await Promise.all([run(), run()]), [0, 0]);
  assert.equal(times.length, 6);
  // Six turns, 100 ms apart, all from the one record: a turn two processes took at once is lost here.
  assert.ok(Number(readFileSync(file, 'utf8')) >= first + 600);
  // A timer may fire a few milliseconds early.
  assert.ok(Math.min(...times) >= first - 20, 'nothing left before its turn');
  assert.ok(Math.max(...times) >= first + 480, 'the last one waited for the other five');
});
