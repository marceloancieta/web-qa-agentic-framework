// The containers of a project (ADR 0020): the lanes' file and the packs' are read as one, the
// project carries its own name, and the application of a pack is started, restarted and removed.
import { after, test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { appService, composeRunner, runEnvironment } from '../lib/app-service.mjs';
import { REPO_ROOT } from '../lib/cli.mjs';
import {
  composeBase,
  composeFiles,
  composeProject,
  composeServices,
  hasService,
  laneContainerArgs,
  packServices,
  serviceUrl,
} from '../lib/compose.mjs';
import { exploreServiceOf } from '../lib/explore-session.mjs';
import { loadKnownAlerts, scanServiceOf, ZAP_SERVICE } from '../zap-lane.mjs';

const made = [];
after(() => made.forEach((root) => rmSync(root, { recursive: true, force: true })));

/** A project named `name` with these files beside its lanes and its configuration. */
function project(name, files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'compose-'));
  made.push(root);
  const all = {
    'qa-config.json': JSON.stringify({ project: { name }, app: {} }),
    'docker/compose.yml': 'services:\n  playwright:\n    profiles: [lanes]\n    image: p\n',
    ...files,
  };
  for (const [file, text] of Object.entries(all)) {
    mkdirSync(dirname(join(root, file)), { recursive: true });
    writeFileSync(join(root, file), text);
  }
  return root;
}
const SHOP = `services:
  shop:
    image: shop
    ports: ['127.0.0.1:4000:3000']
  shop-db:
    image: db
  shop-scan:
    profiles: [zap]
    image: shop
`;
const withShop = (more = {}) =>
  project('store', { 'apps/shop/service/compose.yml': SHOP, ...more });

/** A `docker compose` that records its commands and answers `status`. */
function recorder(status = 0) {
  const calls = [];
  return { calls, compose: (args) => (calls.push(args), { status, stdout: '', stderr: '' }) };
}

test('the files of the packs are read after the one of the lanes, as one project', () => {
  const root = withShop({ 'apps/site/app.json': '{}' });
  assert.deepEqual(composeFiles(root), ['docker/compose.yml', 'apps/shop/service/compose.yml']);
  assert.deepEqual(Object.keys(composeServices(root)), [
    'playwright',
    'shop',
    'shop-db',
    'shop-scan',
  ]);
  assert.deepEqual(packServices(root, 'shop'), ['shop', 'shop-db']);
  assert.equal(serviceUrl(root, 'shop'), 'http://shop:3000');
  assert.equal(hasService(root, 'site'), false);
});

test('two packs with a service of one name are refused, and so is a pack without its own', () => {
  const twice = withShop({ 'apps/other/service/compose.yml': 'services:\n  shop-db: {}\n' });
  assert.throws(() => composeServices(twice), /"shop-db" is in apps\/other.* and in apps\/shop/);
  const nameless = withShop({ 'apps/other/service/compose.yml': 'services:\n  web: {}\n' });
  assert.throws(() => packServices(nameless, 'other'), /no service "other"/);
});

test('two projects on one machine start different containers', () => {
  const [one, two] = [withShop(), project('second')];
  assert.equal(composeProject(one, {}), 'store');
  assert.notEqual(composeProject(one, {}), composeProject(two, {}));
  assert.deepEqual(composeBase(one, composeProject(one, {})).slice(0, 3), [
    'compose',
    '-p',
    'store',
  ]);
  assert.equal(composeProject(one, { COMPOSE_PROJECT_NAME: 'build-7' }), 'build-7');
  const ran = [];
  composeRunner(one, {}, (command, args) => ran.push([command, ...args]))(['ps']);
  assert.deepEqual(ran[0].slice(0, 4), ['docker', 'compose', '-p', 'store']);
});

test("a lane's container gets the variables that are set, by name and never by value", () => {
  const packs = {
    shop: { actors: { admin: { username_env: 'SHOP_USER', password_env: 'SHOP_PASS' } } },
    site: {},
  };
  const env = { QA_SHOP_BASE_URL: 'http://shop:3000', SHOP_USER: 'someone', OTHER: 'x' };
  const args = laneContainerArgs(withShop(), ['scripts/visual-lane.mjs', '--project=shop-*'], {
    packs,
    env,
  });
  assert.deepEqual(args.slice(args.indexOf('run')), [
    'run',
    '--rm',
    '-e',
    'QA_SHOP_BASE_URL',
    '-e',
    'SHOP_USER',
    'playwright',
    'node',
    'scripts/visual-lane.mjs',
    '--project=shop-*',
  ]);
});

test('an application starts with what it needs, restarts alone and leaves nothing behind', async () => {
  const root = withShop();
  const { calls, compose } = recorder();
  for (const action of ['up', 'restart', 'down'])
    assert.equal((await appService(root, action, { pack: 'shop', compose })).code, 0);
  assert.deepEqual(calls, [
    ['up', '-d', '--wait', 'shop', 'shop-db'],
    ['restart', 'shop'],
    ['rm', '--stop', '--force', '--volumes', 'shop', 'shop-db'],
  ]);
  const failed = await appService(root, 'up', { pack: 'shop', compose: recorder(1).compose });
  assert.equal(failed.code, 1);
  assert.match(failed.lines[0], /shop: up failed/);
});

test('a pack that brings no application starts nothing', async () => {
  const { calls, compose } = recorder();
  const result = await appService(withShop(), 'up', { pack: 'site', compose });
  assert.equal(result.code, 2);
  assert.match(result.lines[0], /site brings no application/);
  assert.deepEqual(calls, []);
});

test("a pack's own module starts it, and makes up what a CI agent does not hold", async () => {
  const root = withShop({
    'apps/shop/service/service.mjs': `
      export const up = ({ env, entry, compose }) => (compose(['up', 'shop']), { code: 0, lines: [env.WHO + entry.at] });
      export const runEnv = (env) => ({ env: { ...env, WHO: 'made up ' }, filled: ['WHO'] });`,
  });
  const { env, filled } = await runEnvironment(root, 'shop', {}, { PATH: 'x' });
  assert.deepEqual(filled, ['WHO']);
  const { calls, compose } = recorder();
  const { lines } = await appService(root, 'up', {
    pack: 'shop',
    entry: { at: 'here' },
    env,
    compose,
  });
  assert.deepEqual(lines, ['made up here']);
  assert.deepEqual(calls, [['up', 'shop']]);
  // Removing it needs nothing of its own.
  await appService(root, 'down', { pack: 'shop', compose });
  assert.equal(calls[1][0], 'rm');
  assert.deepEqual(await runEnvironment(root, 'site', {}, { A: '1' }), {
    env: { A: '1' },
    filled: [],
  });
});

// The files of this repository, whichever packs it holds.
const services = composeServices(REPO_ROOT);
const packs = readdirSync(join(REPO_ROOT, 'apps')).filter((pack) => hasService(REPO_ROOT, pack));

test('every image is pinned by digest, and every published port is on this machine only', () => {
  for (const [name, { image, ports = [] }] of Object.entries(services)) {
    assert.match(image, /^[\w./-]+:[\w.-]+@sha256:[0-9a-f]{64}$/, name);
    for (const port of ports) assert.match(String(port), /^127\.0\.0\.1:\d+:\d+$/, name);
  }
});

test('ZAP writes its reports to the repository, from its own profile', () => {
  assert.deepEqual(services[ZAP_SERVICE].profiles, ['zap']);
  assert.ok(services[ZAP_SERVICE].volumes.includes('../reports/zap:/zap/wrk:rw'));
});

test('each copy of an application runs its image and health check, apart from its data', () => {
  for (const pack of packs) {
    const main = services[pack];
    const base = packServices(REPO_ROOT, pack);
    for (const name of [`${pack}-scan`, `${pack}-explore`].filter((copy) => services[copy])) {
      assert.equal(services[name].image, main.image, name);
      assert.deepEqual(services[name].healthcheck, main.healthcheck, name);
      for (const needed of Object.keys(services[name].depends_on ?? {}))
        assert.ok(!base.includes(needed), `${name} uses ${needed}, which holds the data in use`);
    }
    if (services[`${pack}-scan`]) assert.ok(scanServiceOf(services, pack), `${pack}-scan`);
    if (services[`${pack}-explore`]) assert.ok(exploreServiceOf(services, pack), `${pack}-explore`);
    for (const { key } of loadKnownAlerts(join(REPO_ROOT, 'apps', pack, 'zap-known.json')))
      assert.match(key, /^[A-Z][A-Z0-9]*-\d+$/);
  }
});
