// The session a person starts (CORE-25): what is kept of it, when it can be used, and the command
// that saves it, driven here by a script in the person's place against a small site whose login goes
// through another origin.

import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { roleStateFile, readState } from '../lib/auth-state.mjs';
import {
  ownState,
  readSavedSession,
  savedSessionPath,
  savedSessionProblems,
  writeSavedSession,
} from '../lib/saved-session.mjs';
import { isAt, planSave, routeIn, saveSession } from '../session-save.mjs';

const MINUTE = 60_000;
const temp = () => mkdtempSync(join(tmpdir(), 'saved-session-'));
const where = (authDir) => ({ authDir, environment: 'local', pack: 'shop', role: 'member' });
const settings = { lasts_minutes: 60, run_minutes: 20 };
const empty = { cookies: [], origins: [], sessionStorage: [] };

test('a saved session is used while it lasts, and a run asks for enough of it', () => {
  const at = where(temp());
  const start = Date.parse('2026-01-01T10:00:00Z');
  writeSavedSession({ ...at, state: empty, now: new Date(start) });
  const read = (minutes, options) =>
    readSavedSession({ ...at, settings, now: start + minutes * MINUTE, ...options });

  assert.equal(read(39, { forRun: true }).session.endsAt, '2026-01-01T11:00:00.000Z');
  assert.match(
    read(41, { forRun: true }).problem,
    /19 minute\(s\) left, and a run needs 20.*npm run session:save -- --pack shop --actor member/,
  );
  // A case in the middle of the run takes what is left.
  assert.equal(read(59).problem, null);
  assert.match(read(65).problem, /ended 5 minute\(s\) ago/);
});

test('a missing, broken or unmarked session is refused without naming its file', () => {
  const at = where(temp());
  const read = (use = settings) => readSavedSession({ ...at, settings: use }).problem;
  const file = savedSessionPath(at.authDir, at.environment, at.pack, at.role);
  const problems = [read()];
  assert.match(problems[0], /has no saved session/);
  mkdirSync(join(file, '..'), { recursive: true });
  for (const [text, expected] of [
    ['{', /cannot be read/],
    [JSON.stringify({ cookies: [], origins: [] }), /without the mark/],
    [JSON.stringify({ session: { kind: 'simulated', savedAt: '2026-01-01' } }), /without the mark/],
  ]) {
    writeFileSync(file, text);
    problems.push(read());
    assert.match(problems.at(-1), expected);
  }
  problems.push(read({}));
  assert.match(problems.at(-1), /does not say how long/);
  for (const problem of problems) assert.doesNotMatch(problem, /-saved\.json|saved-session-/);
});

test('the settings of the pack are checked', () => {
  assert.deepEqual(savedSessionProblems(undefined), []);
  assert.deepEqual(savedSessionProblems({ lasts_minutes: 480, origins: ['https://api.test'] }), []);
  for (const [value, expected] of [
    [[], /must be an object/],
    [{}, /lasts_minutes must be/],
    [{ lasts_minutes: 1.5 }, /lasts_minutes must be/],
    [{ lasts_minutes: 60 }, /run_minutes \(60, the default\) must be less/],
    [{ lasts_minutes: 90, run_minutes: 0 }, /run_minutes must be/],
    [{ lasts_minutes: 90, signed_in_path: 'home' }, /signed_in_path/],
    [{ lasts_minutes: 90, origins: ['https://api.test/v1'] }, /origins/],
    [{ lasts_minutes: 90, hours: 2 }, /"hours"/],
  ])
    assert.match(savedSessionProblems(value).join('; '), expected);
});

test("only the application's own state is kept", () => {
  const cookies = ['shop.test', '.shop.test', '.test', 'id.test', 'other-shop.test'].map(
    (domain) => ({ domain }),
  );
  const origins = ['https://www.shop.test', 'https://id.test'].map((origin) => ({ origin }));
  const tabs = origins.map(({ origin }) => ({ origin, items: { tab: '1' } }));
  const own = ownState({ cookies, origins }, tabs, ['https://www.shop.test']);
  assert.deepEqual(
    own.cookies.map(({ domain }) => domain),
    ['.shop.test', '.test'],
  );
  assert.deepEqual(own.origins, [origins[0]]);
  assert.deepEqual(own.sessionStorage, [tabs[0]]);
  const both = ownState({ cookies, origins }, tabs, ['https://www.shop.test', 'https://id.test']);
  assert.equal(both.origins.length, 2);
  assert.ok(both.cookies.some(({ domain }) => domain === 'id.test'));
});

test('a tool that walks as a role takes the kind of session the role declares', () => {
  const authDir = temp();
  const at = where(authDir);
  const ask = (actor) =>
    roleStateFile({ ...at, actor, app: { saved_session: settings }, device: 'desktop' });
  const dir = join(authDir, 'local', 'shop');
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'member-0.json'), JSON.stringify({ cookies: [], origins: [] }));
  // What an earlier run wrote is not the session a person starts, nor the other way round.
  assert.throws(() => ask({ session: 'saved' }), /has no saved session/);
  writeSavedSession({ ...at, state: empty });
  assert.equal(ask({ session: 'saved' }), savedSessionPath(authDir, 'local', 'shop', 'member'));
  assert.equal(ask({ account: 'existing' }), join(dir, 'member-0.json'));
  assert.throws(() => ask({ session: 'simulated' }), /simulated session/);
  assert.deepEqual(Object.keys(readState(ask({ session: 'saved' })).storageState).sort(), [
    'cookies',
    'origins',
  ]);
});

test('a route is read inside the application, and covers what is below it', () => {
  assert.equal(routeIn('http://a.test/shop', 'http://a.test/shop/home?x=1#/me'), '/home#/me');
  assert.equal(routeIn('http://a.test/shop', 'http://a.test/other'), null);
  assert.equal(routeIn('http://a.test', 'http://id.test/home'), null);
  assert.ok(isAt('/home/news', '/home'));
  assert.ok(!isAt('/homepage', '/home'));
});

/** A repository with one pack, for the command's own checks. */
function repository({ actor = { session: 'saved' }, app = {}, url = 'http://shop.test' } = {}) {
  const root = temp();
  mkdirSync(join(root, 'apps', 'shop'), { recursive: true });
  writeFileSync(
    join(root, 'apps', 'shop', 'app.json'),
    JSON.stringify({
      name: 'shop',
      login_path: '/login',
      saved_session: { ...settings, signed_in_path: '/home' },
      ...app,
    }),
  );
  const packs = { shop: { base_url: url, actors: { member: actor } } };
  writeFileSync(
    join(root, 'qa-config.json'),
    JSON.stringify({ app: { default_environment: 'local', environments: { local: { packs } } } }),
  );
  return root;
}

const plan = (root) => planSave({ root, pack: 'shop', actor: 'member', env: {} });

test('the command says what is missing before it opens a browser', () => {
  assert.equal(plan(repository()).environment, 'local');
  for (const [options, expected] of [
    [{ actor: { account: 'provisioned' } }, /does not use a saved session/],
    [{ app: { saved_session: undefined } }, /saved_session is missing/],
    [{ app: { login_path: undefined } }, /login_path is missing/],
    [{ app: { saved_session: { ...settings, signed_in_path: '/' } } }, /covers login_path/],
  ])
    assert.throws(() => plan(repository(options)), expected);
  assert.throws(
    () => planSave({ root: repository(), pack: 'none', actor: 'x', env: {} }),
    /no app/,
  );
});

/** Two origins: an application, and the provider its login goes through. */
async function site() {
  const servers = [];
  const serve = async (answer) => {
    const server = createServer((request, response) => {
      const [headers, body] = answer(request.url);
      response.writeHead(headers.location ? 302 : 200, { 'content-type': 'text/html', ...headers });
      response.end(body);
    });
    await new Promise((done) => server.listen(0, done));
    servers.push(server);
    return server.address().port;
  };
  let provider;
  const shop = await serve((path) => {
    if (path === '/login')
      return [{}, `<a href="http://localhost:${provider}/">Sign in elsewhere</a>`];
    if (path === '/nothing') return [{}, 'signed in, and nothing kept'];
    return [
      { 'set-cookie': 'sid=mine; Path=/; HttpOnly' },
      '<script>localStorage.setItem("who", "me"); sessionStorage.setItem("tab", "1");</script>',
    ];
  });
  provider = await serve(() => [
    { 'set-cookie': 'account=everywhere; Path=/' },
    `<script>localStorage.setItem("account", "everywhere");</script>
     <a href="http://127.0.0.1:${shop}/home">Allow</a>`,
  ]);
  return {
    url: `http://127.0.0.1:${shop}`,
    close: () => servers.forEach((server) => (server.closeAllConnections(), server.close())),
  };
}

test('a person signs in through another origin, and only the session of the application is kept', async () => {
  const { url, close } = await site();
  try {
    const root = repository({ url });
    const authDir = temp();
    const save = (options) =>
      saveSession({ plan: plan(root), authDir, launch: { headless: true }, ...options });

    const late = await save({ timeoutMs: 700 });
    assert.match(late.failure, /nobody signed in/);
    const closed = await save({ onOpen: (page) => void page.context().close() });
    assert.match(closed.failure, /window was closed/);
    const nothing = await save({
      pressed: new Promise((done) => setTimeout(done, 1_000)),
      onOpen: (page) => void page.goto(`${url}/nothing`),
    });
    assert.match(nothing.failure, /kept nothing/);
    assert.deepEqual(readdirSync(authDir), [], 'a failed login leaves no file');

    const { endsAt, failure } = await save({
      onOpen: async (page) => {
        await page.getByRole('link', { name: 'Sign in elsewhere' }).click();
        await page.getByRole('link', { name: 'Allow' }).click();
      },
    });
    assert.equal(failure, undefined);
    assert.ok(endsAt > new Date());
    const file = savedSessionPath(authDir, 'local', 'shop', 'member');
    const text = readFileSync(file, 'utf8');
    assert.doesNotMatch(text, /everywhere/, "the provider's own session stays out");
    const { storageState, sessionStorage } = readState(file);
    assert.deepEqual(
      storageState.cookies.map(({ name, value }) => [name, value]),
      [['sid', 'mine']],
    );
    assert.deepEqual(storageState.origins[0].localStorage, [{ name: 'who', value: 'me' }]);
    assert.deepEqual(sessionStorage, [{ origin: url, items: { tab: '1' } }]);
  } finally {
    close();
  }
});
