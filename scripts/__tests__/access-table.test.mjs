import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  addressOf,
  coverage,
  expected,
  judge,
  outcomeOf,
  rowOf,
  tableProblems,
} from '../lib/access-table.mjs';

const known = { key: 'SHOP-12', roles: ['customer'], expires: '2027-06-30' };
const table = {
  roles: ['customer', 'admin'],
  calls: [
    { call: 'GET /api/products', access: 'public' },
    { call: 'GET /api/orders/*', access: ['customer', 'admin'], others: 'refused' },
    { call: 'GET /api/orders/export', access: ['admin'] },
    { call: 'GET /api/users', access: ['admin'], known },
  ],
  routes: [{ route: '/#/account', access: ['customer', 'admin'] }],
};
const actors = ['customer', 'admin'];
const maps = [
  { routes: [{ route: '/#/account', api_calls: ['GET /api/orders/7', 'GET /api/products'] }] },
  { routes: [{ route: '/#/users', api_calls: ['GET /api/users', 'POST /api/orders/7'] }] },
];

test('a table in order has no problem, and each mistake is named with its place', () => {
  assert.deepEqual(tableProblems(table, actors), []);
  const broken = (changes) => tableProblems({ ...table, ...changes }, actors).join('\n');
  const call = (row) => broken({ calls: [{ call: 'GET /a/*', access: ['admin'], ...row }] });
  assert.match(broken({ roles: undefined }), /roles must list/);
  assert.match(broken({ roles: [...actors, 'guest'] }), /"guest", which is not an actor/);
  assert.match(call({ call: 'GET /a?id=1' }), /calls\[0\]\.call must be "METHOD \/path"/);
  assert.match(call({ access: 'everyone' }), /access must be "public" or the list/);
  assert.match(call({ access: ['guest'] }), /access has "guest"/);
  assert.match(call({ others: 'maybe' }), /others must be/);
  assert.match(call({ call: 'GET /a', others: 'refused' }), /needs a \*/);
  assert.match(call({ note: 'x' }), /has "note"/);
  assert.match(call({ refused_with: 500 }), /refused_with must be a list/);
  assert.match(call({ refused_with: [500], allowed_with: [500] }), /500 both lets in and refuses/);
  assert.match(call({ known: { ...known, key: '' } }), /no tracker key/);
  assert.match(call({ known: { ...known, expires: '2027-02-31' } }), /not a date/);
  assert.match(call({ known: { ...known, roles: ['admin'] } }), /which the row does not refuse/);
  const twice = { route: '/a', access: 'public' };
  assert.match(broken({ routes: [twice, twice] }), /routes\[1\] repeats \/a/);
});

test('a visitor without a session gets in only where everybody does', () => {
  assert.equal(expected(table.calls[0], 'anonymous'), 'allowed');
  assert.equal(expected(table.calls[1], 'anonymous'), 'refused');
  assert.equal(expected(table.calls[2], 'customer'), 'refused');
});

test('the exact row wins over the one with a *, and a method is never mistaken for another', () => {
  assert.equal(rowOf(table, 'calls', 'GET /api/orders/export'), table.calls[2]);
  assert.equal(rowOf(table, 'calls', 'GET /api/orders/7'), table.calls[1]);
  assert.equal(rowOf(table, 'calls', 'POST /api/orders/7'), undefined);
  assert.equal(rowOf(table, 'calls', 'GET /api/orders/7/lines'), undefined);
});

test('what the maps hold without a row is missing, and a row they do not mention says why', () => {
  assert.deepEqual(coverage(table, maps), {
    missing: ['POST /api/orders/7', '/#/users'],
    gone: ['GET /api/orders/export'],
  });
  const calls = table.calls.map((row) => ({ ...row, why: 'linked from a mail' }));
  assert.deepEqual(coverage({ ...table, calls }, maps).gone, []);
});

test('the address comes from the row or the maps, never from an id nobody saw', () => {
  const row = table.calls[1];
  assert.equal(addressOf(table, row, maps), '/api/orders/7');
  assert.equal(addressOf(table, table.calls[3], maps), '/api/users');
  const masked = [{ routes: [{ route: '/', api_calls: ['GET /api/orders/:id'] }] }];
  assert.equal(addressOf(table, row, masked), null);
  assert.equal(addressOf(table, { ...row, example: '/api/orders/1' }, masked), '/api/orders/1');
});

test('an answer that proves nothing is unclear, never a pass', () => {
  const of = (status, options, location) => outcomeOf({ status, location }, options);
  assert.equal(of(200), 'allowed');
  assert.equal(of(401), 'refused');
  assert.equal(of(403), 'refused');
  for (const status of [400, 404, 405, 429, 500, 503]) assert.equal(of(status), 'unclear');
  assert.equal(of(404, { hides: true }), 'refused');
  const login = { loginPath: '/login' };
  assert.equal(of(302, login, '/login/?next=%2Fa'), 'refused');
  assert.equal(of(302, login, 'https://shop.test/login'), 'refused');
  assert.equal(of(302, login, '/welcome'), 'unclear');
  assert.equal(of(500, { row: { refused_with: [500] } }), 'refused');
  assert.equal(of(400, { row: { allowed_with: [400] } }), 'allowed');
});

test('a gap is open until a key excuses it, for its roles and until its day', () => {
  const [, orders, , users] = table.calls;
  assert.deepEqual(judge(users, 'admin', 'allowed'), { verdict: 'ok' });
  assert.deepEqual(judge(users, 'admin', 'refused'), { verdict: 'closed' });
  assert.deepEqual(judge(users, 'customer', 'allowed', '2027-06-30'), {
    verdict: 'known',
    key: 'SHOP-12',
  });
  assert.equal(judge(users, 'customer', 'allowed', '2027-07-01').verdict, 'expired');
  assert.deepEqual(judge(users, 'customer', 'refused'), { verdict: 'fixed', key: 'SHOP-12' });
  assert.deepEqual(judge(users, 'anonymous', 'allowed', '2027-06-30'), { verdict: 'open' });
  assert.deepEqual(judge(orders, 'others', 'allowed'), { verdict: 'open' });
  assert.deepEqual(judge(orders, 'others', 'refused'), { verdict: 'ok' });
  assert.deepEqual(judge(orders, 'customer', 'unclear'), { verdict: 'unclear' });
});
