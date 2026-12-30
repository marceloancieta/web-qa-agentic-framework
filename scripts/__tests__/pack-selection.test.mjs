import { test } from 'node:test';
import assert from 'node:assert/strict';
import { LANE_PACKS_ENV, namedPacks, runPacks, selectPacks } from '../lib/pack-selection.mjs';

const PACKS = ['shop', 'shop-admin', 'wiki'];

test('a project or a file filter names a pack; a pattern over every pack names none', () => {
  const named = (...args) => namedPacks(args, PACKS);
  assert.deepEqual(named('--project=shop-*'), ['shop']);
  assert.deepEqual(named('--project=shop-admin-mobile-chrome'), ['shop-admin']);
  assert.deepEqual(named('--project', 'shop-*', 'Wiki-tablet', '--headed'), ['shop', 'wiki']);
  assert.deepEqual(named('--project=preflight-wiki'), ['wiki']);
  assert.deepEqual(named('--project=*-mobile-chrome', '--project=unit'), []);
  assert.deepEqual(named('--project=wikipedia-*'), [], 'a longer word is another name');
  assert.deepEqual(named('apps/shop/specs/cart.spec.ts:12'), ['shop']);
  assert.deepEqual(named('.\\apps\\shop-admin\\specs'), ['shop-admin']);
  assert.deepEqual(named('wiki/specs'), ['wiki']);
  assert.deepEqual(named('specs/wiki', '--workers=2'), [], 'a feature folder is not a pack');
});

const environment = (...packs) => ({
  source: 'qa-config.json',
  name: 'staging',
  packs: Object.fromEntries(packs.map((pack) => [pack, {}])),
});
const select = (configured, asked) =>
  selectPacks({ repository: PACKS, environment: environment(...configured), asked });

test('packs without an entry are left out and named in one line', () => {
  assert.deepEqual(select(PACKS), { packs: PACKS, leftOut: null });
  assert.deepEqual(select(['shop', 'another-repository']), {
    packs: ['shop'],
    leftOut:
      'left out, with no entry in app.environments.staging.packs of qa-config.json: shop-admin, wiki',
  });
  assert.deepEqual(select(['shop'], ['shop']), { packs: ['shop'], leftOut: null });
});

test('a pack asked for must exist and be configured, and an environment must leave one', () => {
  assert.match(select(['shop'], ['nope']).refusal, /no pack "nope" in this repository: shop, /);
  assert.match(
    select(['shop'], ['shop', 'wiki']).refusal,
    /qa-config\.json has no app\.environments\.staging\.packs\.wiki\. Configured packs: shop\./,
  );
  assert.match(select([]).refusal, /configures none of the repository's packs in .*: shop, /);
  assert.deepEqual(selectPacks({ repository: [], environment: environment() }), {
    packs: [],
    leftOut: null,
  });
});

test("a run has the projects of the lane's packs, and of every pack outside a lane", () => {
  assert.deepEqual(runPacks(PACKS, {}), PACKS);
  assert.deepEqual(runPacks(PACKS, { [LANE_PACKS_ENV]: 'shop,wiki' }), ['shop', 'wiki']);
  assert.deepEqual(runPacks(PACKS, { [LANE_PACKS_ENV]: '' }), []);
});
