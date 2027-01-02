import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { after, test } from 'node:test';
import { planRaces, summary } from '../race-lane.mjs';

const root = mkdtempSync(join(tmpdir(), 'race-lane-'));
after(() => rmSync(root, { recursive: true, force: true }));
mkdirSync(join(root, 'apps', 'shop'), { recursive: true });
mkdirSync(join(root, 'helpers'));
writeFileSync(
  join(root, 'helpers', 'device-projects.json'),
  JSON.stringify({
    default: ['desktop-chromium'],
    projects: { 'desktop-chromium': { descriptor: 'Desktop Chrome', formFactor: 'desktop' } },
  }),
);
writeFileSync(
  join(root, 'apps', 'shop', 'app.json'),
  JSON.stringify({ name: 'shop', app_map: { exclude: ['/logout'] } }),
);
const packs = { shop: { base_url: 'http://shop.invalid', actors: { customer: {} } } };
// CI names its own environment, which the plan reads too.
const environment = process.env.QA_ENV || 'local';
writeFileSync(
  join(root, 'qa-config.json'),
  JSON.stringify({
    app: { default_environment: 'local', environments: { [environment]: { packs } } },
  }),
);
const plan = (...args) => planRaces(args, { root, now: new Date('2027-01-02T10:20:30Z') });

test('a sweep is planned with its defaults, and with what it is given', () => {
  assert.deepEqual(plan('--pack', 'shop', '--route', '/cart'), {
    pack: 'shop',
    role: 'anonymous',
    route: '/cart',
    device: 'desktop-chromium',
    delayMs: 3000,
    limitMs: 600_000,
    file: join(root, 'reports', 'races', '2027-01-02T102030-shop.json'),
  });
  const given = plan(
    ...['--pack', 'shop', '--route', '/#/cart', '--actor', 'customer'],
    ...['--delay', '500', '--limit', '30'],
  );
  assert.equal(given.role, 'customer');
  assert.deepEqual([given.delayMs, given.limitMs], [500, 30_000]);
});

test('a sweep that cannot run is refused with the reason', () => {
  const on = ['--pack', 'shop', '--route', '/cart'];
  for (const [args, reason] of [
    [['--pack', 'shop'], /--route <\/route> are required/],
    [['--pack', 'other', '--route', '/'], /no app pack "other"/],
    [['--pack', 'shop', '--route', 'https://else.invalid/'], /a path inside the application/],
    [['--pack', 'shop', '--route', '/logout'], /app_map\.exclude/],
    [[...on, '--actor', 'admin'], /no actor "admin" in "[^"]+"; the roles are customer/],
    [[...on, '--device', 'watch'], /no device project "watch"/],
    [[...on, '--delay', '0'], /--delay is a whole number/],
    [[...on, '--limit', 'soon'], /--limit is a whole number/],
  ])
    assert.throws(() => plan(...args), reason);
});

test('the summary names each race, and what was not tried', () => {
  const error = { kind: 'uncaught-error', detail: 'config is undefined' };
  const text = summary(
    {
      ...{ pack: 'shop', environment: 'local', role: 'anonymous', device: 'desktop-chromium' },
      ...{ route: '/cart', delayMs: 3000, always: [], tried: ['/config.json', '/a.js'] },
      races: [{ file: '/config.json', problems: [error] }],
      not_asked: [],
      not_tried: ['/b.js'],
    },
    'reports/races/x.json',
  ).join('\n');
  assert.match(text, /1 race\(s\) in 2 file\(s\) delayed 3000 ms/);
  assert.match(
    text,
    /RACE {2}when \/config\.json comes late:\n {4}uncaught-error: config is undefined/,
  );
  assert.match(text, /not tried, the time limit came first:\n {4}\/b\.js/);
  assert.doesNotMatch(text, /not asked for again|found with no delay/);
});
