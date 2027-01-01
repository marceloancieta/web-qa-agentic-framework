import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import {
  baselineProblems,
  compareStructure,
  run,
  samePage,
  samePageProblems,
  structureGaps,
} from '../lint-structure.mjs';

const page = (route, over = {}) => ({
  file: 'apps/shop/docs/app-map.json',
  route,
  title: `Page ${route}`,
  headings: ['h1 Welcome', 'h2 Offers'],
  landmarks: ['main', 'navigation "Shop"'],
  ...over,
});

const rules = (pages, same) => structureGaps(pages, same).map((gap) => `${gap.rule} ${gap.route}`);

test('a page with its own title, a level 1 heading and a main landmark has no finding', () => {
  assert.deepEqual(
    rules([page('/'), page('/cart', { landmarks: ['main "Your cart"'], headings: ['h1 Cart'] })]),
    [],
  );
});

test('each defect is its own finding, and what looks like the element does not count', () => {
  assert.deepEqual(rules([page('/', { title: '  ' })]), ['no-title /']);
  assert.deepEqual(rules([page('/', { headings: ['h2 h1 Welcome'] })]), ['no-h1 /']);
  assert.deepEqual(rules([page('/', { headings: [] })]), ['no-h1 /']);
  assert.deepEqual(rules([page('/', { landmarks: ['navigation "main"'] })]), ['no-main /']);
});

test('a title is shared by different pages, not by one page seen as two roles', () => {
  const customer = { file: 'apps/shop/docs/app-map.customer.json' };
  assert.deepEqual(rules([page('/'), page('/', customer)]), []);
  const site = ['/', '/cart', '/help'].map((route) => page(route, { title: 'Shop' }));
  assert.deepEqual(rules(site), ['shared-title /', 'shared-title /cart', 'shared-title /help']);
  assert.equal(structureGaps(site)[0].message, '/ has the title of /cart and 1 more: "Shop"');
  // Across the maps of two roles too.
  assert.deepEqual(
    rules([page('/', { title: 'Shop' }), page('/orders', { ...customer, title: 'Shop' })]),
    ['shared-title /', 'shared-title /orders'],
  );
});

test('two addresses of one page are declared, by route or with a star for one segment', () => {
  const titled = (...routes) => routes.map((route) => page(route, { title: 'Shop' }));
  assert.deepEqual(rules(titled('/', '/login'), samePage([['/', '/login']])), []);
  const orders = samePage([['/orders/*']]);
  assert.deepEqual(rules(titled('/orders/1', '/orders/2'), orders), []);
  assert.deepEqual(rules(titled('/orders/1', '/orders/2/edit'), orders), [
    'shared-title /orders/1',
    'shared-title /orders/2/edit',
  ]);
  // A dot in a route is a dot, and two groups do not join each other.
  assert.equal(samePage([['/a.html', '/b']])('/aXhtml', '/b'), false);
  assert.equal(
    samePage([
      ['/', '/a'],
      ['/b', '/c'],
    ])('/a', '/b'),
    false,
  );
});

test('a broken same_page is named', () => {
  assert.deepEqual(samePageProblems(undefined), []);
  assert.deepEqual(samePageProblems([['/', '/login'], ['/orders/*']]), []);
  assert.deepEqual(samePageProblems('/'), ['app_map.same_page must be a list of groups of routes']);
  assert.deepEqual(samePageProblems([['/'], ['login', '/']]), [
    'app_map.same_page group 0 names one address only, which is the same page as nothing',
    'app_map.same_page group 1 must be a list of routes that start with /',
  ]);
});

test('an entry excuses its own rule on its route until it expires', () => {
  const gaps = structureGaps([
    page('/', { headings: [], landmarks: [] }),
    page('/b', { headings: [] }),
  ]);
  const entry = (over) => ({
    rule: 'no-h1',
    route: '*',
    key: 'BUG-1',
    expires: '2027-02-01',
    ...over,
  });
  const shown = (entries, today = '2027-01-01') => {
    const { reported, known, unused } = compareStructure(gaps, entries, today);
    return [reported.map((gap) => `${gap.rule} ${gap.route}`), known, unused.length];
  };
  assert.deepEqual(shown([entry()]), [['no-main /'], 2, 0]);
  assert.deepEqual(shown([entry({ route: '/b' })]), [['no-h1 /', 'no-main /'], 1, 0]);
  assert.deepEqual(shown([entry({ expires: '2027-01-01' })]), [['no-main /'], 2, 0]);
  assert.deepEqual(shown([entry({ rule: 'no-title' })]), [
    ['no-h1 /', 'no-main /', 'no-h1 /b'],
    0,
    1,
  ]);
  const expired = compareStructure(gaps, [entry({ expires: '2026-12-31' })], '2027-01-01');
  assert.match(expired.reported[0].message, /\(BUG-1 expired 2026-12-31\)$/);
  assert.equal(expired.unused.length, 0);
});

test('a broken baseline is named entry by entry', () => {
  assert.deepEqual(
    baselineProblems([
      { rule: 'no-h1', route: '/', key: 'BUG-1', expires: '2027-02-01' },
      { rule: 'h1', route: '/', expires: '01/02/2027' },
    ]).map(({ message }) => message),
    ['entry 1 has no key', 'entry 1 has an unknown rule "h1"', 'entry 1 expires is not YYYY-MM-DD'],
  );
  assert.equal(baselineProblems({}).length, 1);
});

function runOn(files) {
  const root = mkdtempSync(join(tmpdir(), 'lint-structure-'));
  try {
    for (const [path, value] of Object.entries(files)) {
      mkdirSync(dirname(join(root, path)), { recursive: true });
      const text = typeof value === 'string' ? value : JSON.stringify(value, null, 2);
      writeFileSync(join(root, path), text);
    }
    const lines = [];
    const code = run(root, { today: '2027-01-01', out: { log: (line) => lines.push(line) } });
    return { code, lines };
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}

test('every map of a pack is read, and a finding points at its route and its entry', () => {
  const { code, lines } = runOn({
    'apps/shop/app.json': { app_map: { same_page: [['/', '/home']] } },
    'apps/shop/structure-known.json': [
      { rule: 'no-main', route: '/cart', key: 'BUG-2', expires: '2027-02-01' },
      { rule: 'no-title', route: '*', key: 'BUG-3', expires: '2027-02-01' },
    ],
    'apps/shop/docs/app-map.json': {
      routes: [page('/', { title: 'Shop' }), page('/home', { title: 'Shop' })],
    },
    'apps/shop/docs/app-map.customer.json': {
      routes: [page('/cart', { landmarks: [], headings: [] })],
    },
    'apps/shop/docs/app-map.notes.txt': 'not a map',
    'apps/blog/docs/app-map.json': { routes: [page('/', { title: '' })] },
  });
  assert.equal(code, 1);
  assert.deepEqual(lines, [
    'lint-structure: blog is not checked: it has no apps/blog/structure-known.json.',
    'lint-structure: shop has 1 known finding(s), each with a tracker key.',
    'apps/shop/docs/app-map.customer.json:5  no-h1  /cart has no level 1 heading',
    'apps/shop/structure-known.json:11  fixed-entry  BUG-3: no page has no-title on * any more; remove the entry',
    'lint-structure: 2 finding(s).',
  ]);
});

test('a pack with no map yet is clean, and a map that cannot be read stops the check', () => {
  assert.equal(runOn({ 'apps/shop/structure-known.json': [] }).code, 0);
  assert.throws(
    () => runOn({ 'apps/shop/structure-known.json': [], 'apps/shop/docs/app-map.json': '{' }),
    /cannot read apps\/shop\/docs\/app-map\.json/,
  );
});
