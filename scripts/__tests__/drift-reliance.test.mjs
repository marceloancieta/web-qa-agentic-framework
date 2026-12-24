import { test } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { relianceSection } from '../app-map-drift.mjs';
import { mapDrift } from '../lib/app-map-drift.mjs';
import {
  driftReliance,
  fieldRoles,
  parseChange,
  relianceMarkdown,
} from '../lib/drift-reliance.mjs';

const FIXTURES = join(import.meta.dirname, '..', '__fixtures__', 'app-map-drift');
const tracked = JSON.parse(readFileSync(join(FIXTURES, 'tracked.json'), 'utf8'));
// The code of the fixture pack `shop`, whose map is tracked.json, beside a pack `other`.
const pack = { root: join(FIXTURES, 'repo'), pack: 'shop', baseUrl: 'http://shop.test' };

/** The tracked map after `edit` changed a copy of one route. */
function edited(route, edit) {
  const live = structuredClone(tracked);
  edit(live.routes.find((entry) => entry.route === route));
  return live;
}
const relianceOn = (live) =>
  driftReliance({ ...pack, changes: mapDrift(tracked, live), tracked, live });

const where = (entries) => entries.map((entry) => entry.in ?? `${entry.file}:${entry.line}`);
const casesOf = ({ specs }) => specs.flatMap(({ rows }) => rows.map(({ id }) => id));

const withoutBasketButton = edited('/#/', (route) => route.interactive.shift());

test('a renamed button lists the locators by role and name, their tests and registry rows', () => {
  const [change] = relianceOn(withoutBasketButton);
  assert.equal(change.change, 'element removed: button "Add to Basket"');
  // Not listed: the link of that name, the exact name "Add", the comment in toolbar.ts, the pack
  // `other`.
  assert.deepEqual(where(change.locators), ['HomePage.firstAdd', 'HomePage.addToBasket']);
  // TC-SHOP-01 reaches the locator through the page object's own `add`; TC-SHOP-02 and -03 use the
  // same page object and do not.
  assert.deepEqual(change.specs, [
    {
      file: 'apps/shop/specs/home.spec.ts',
      rows: [
        {
          id: 'TC-SHOP-01',
          registry: 'apps/shop/registry/shop.md',
          status: 'automated',
          title: 'the button adds a product',
        },
      ],
      without_case: ['the first card has a button @smoke'],
    },
  ]);
  // A role without a name, the same name on a page that opens another route, and a name that is a
  // parameter are each kept apart.
  assert.deepEqual(where(change.by_role), ['Toolbar.buttons']);
  assert.deepEqual(where(change.elsewhere), ['RegisterPage.add']);
  assert.deepEqual(where(change.unresolved), ['Toolbar.entry']);
});

test('a component applies to every route, through the page object that holds it', () => {
  const [change] = relianceOn(
    edited('/#/', (route) => {
      route.interactive = route.interactive.filter((entry) => !entry.includes('Open search'));
    }),
  );
  assert.deepEqual(where(change.locators), ['Toolbar.openSearch']);
  assert.deepEqual(casesOf(change), ['TC-SHOP-02']);
});

test('a removed route lists what opens it and not a similar route', () => {
  const live = structuredClone(tracked);
  live.routes = live.routes.filter(({ route }) => route !== '/#/about');
  const [change] = relianceOn(live);
  assert.equal(change.change, 'route removed');
  assert.deepEqual(where(change.locators), ['AboutPage.open']);
  assert.deepEqual(casesOf(change), ['TC-SHOP-06']);
  assert.deepEqual(where(change.unresolved), ['AboutPage.openSection']);
});

test('a route is followed through constants, regular expressions, hooks and the base URL', () => {
  const live = structuredClone(tracked);
  live.routes = live.routes.filter(({ route }) => route === '/#/about');
  const [home, register] = relianceOn(live);
  assert.equal(home.route, '/#/');
  assert.deepEqual(where(home.locators), ['HomePage.open', 'apps/shop/specs/account.spec.ts:31']);
  assert.equal(register.route, '/#/register');
  assert.deepEqual(where(register.locators), [
    'RegisterPage.open',
    'apps/shop/specs/account.spec.ts:32',
  ]);
  // The describe's beforeEach opens the route for both of its tests.
  assert.deepEqual(casesOf(register), ['TC-SHOP-04', 'TC-SHOP-05', 'TC-SHOP-99']);
  const missing = register.specs[0].rows.find(({ id }) => id === 'TC-SHOP-99');
  assert.deepEqual(missing, { id: 'TC-SHOP-99', registry: null });
});

test('a changed constraint lists the locators of its field, by role or by label', () => {
  const live = edited('/#/register', (route) => {
    route.fields[0].constraints.maxlength = '60';
    route.fields[1].constraints.minlength = '8';
  });
  const [email, password] = relianceOn(live);
  assert.match(email.change, /^field input "Email": maxlength/);
  assert.deepEqual(where(email.locators), ['RegisterPage.email']);
  assert.deepEqual(casesOf(email), ['TC-SHOP-04']);
  assert.match(password.change, /minlength/);
  assert.deepEqual(where(password.locators), ['RegisterPage.password']);
  assert.deepEqual(casesOf(password), ['TC-SHOP-05']);
});

test('every line mapDrift writes is read back; another one is refused', () => {
  const drifted = JSON.parse(readFileSync(join(FIXTURES, 'drifted.json'), 'utf8'));
  const field = (label, type, constraints = {}) => ({ tag: 'input', type, label, constraints });
  const quoted = edited('/#/', (route) => {
    route.landmarks = ['main "The \\"big\\" one"'];
    route.headings = ['h? All: "Products"'];
    route.fields = [field('Say "x": now', 'text', { pattern: '" {' }), field('', 'number')];
  });
  for (const live of [drifted, quoted]) {
    for (const { change } of mapDrift(tracked, live)) assert.ok(parseChange(change), change);
  }
  assert.deepEqual(parseChange('landmark added: main "The \\"big\\" one"'), {
    kind: 'landmark',
    roles: ['main'],
    name: 'The "big" one',
  });
  assert.deepEqual(parseChange('title (none) -> "Shop -> two"'), {
    kind: 'title',
    titles: ['Shop -> two'],
  });
  assert.equal(parseChange('colour changed'), null);
  assert.throws(
    () => driftReliance({ ...pack, changes: [{ route: '/', change: 'colour changed' }] }),
    /"colour changed" is not one/,
  );
});

test('a field is found by the roles its tag and type can have', () => {
  assert.ok(fieldRoles('input', ['password']).includes('textbox'));
  assert.deepEqual(fieldRoles('input', ['checkbox']), ['checkbox', 'switch']);
  assert.deepEqual(fieldRoles('select', ['']), ['combobox', 'listbox']);
  assert.ok(fieldRoles('input', ['number', 'text']).includes('spinbutton'));
});

test('the section writes a change that several routes share once', () => {
  const live = structuredClone(tracked);
  for (const route of live.routes) route.interactive.push('button "Help"');
  const markdown = relianceMarkdown(relianceOn(live));
  assert.match(markdown, /^#### What relies on these changes\n/);
  assert.match(markdown, /- `\/#\/`, `\/#\/about`, `\/#\/register` element added: button "Help"/);
  assert.equal(markdown.match(/button "Help"/g).length, 1);
  assert.match(markdown, /Nothing found names it on this route\./);
  assert.match(
    relianceMarkdown(relianceOn(withoutBasketButton)),
    /Reached by `apps\/shop\/specs\/home\.spec\.ts`: TC-SHOP-01 \(rows in `apps\/shop\/registry\/shop\.md`\); 1 test without a case id/,
  );
});

test('a list that cannot be made says so, and a pack without drift gets none', async () => {
  const out = mkdtempSync(join(tmpdir(), 'drift-reliance-'));
  const file = join(out, 'shop.reliance.json');
  const sectionFor = (live, change = {}) =>
    relianceSection({ ...pack, out, changes: mapDrift(tracked, live), tracked, live, ...change });
  try {
    assert.match(await sectionFor(withoutBasketButton), /HomePage\.addToBasket/);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).length, 1);
    // The list of an earlier run goes, whether this one has no drift or fails.
    assert.equal(await sectionFor(tracked), '');
    assert.equal(existsSync(file), false);
    await sectionFor(withoutBasketButton);
    assert.equal(JSON.parse(readFileSync(file, 'utf8')).length, 1);
    const failed = await sectionFor(withoutBasketButton, { root: join(out, 'missing') });
    assert.match(failed, /could not be listed: .*ENOENT/);
    assert.equal(existsSync(file), false);
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
