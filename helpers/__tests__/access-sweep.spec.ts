import { expect, test } from '@playwright/test';
import { accessReport, sessionHeaders, sweepCall, type CallSweep } from '../access-sweep';
import type { SignedIn } from '../actors';
import type { CallRow } from '../../scripts/lib/access-table.mjs';
import { untrustedHeaders } from '../../scripts/lib/untrusted-headers.mjs';

const BASE = 'http://shop.test';
const session = (who: string): SignedIn => ({
  storageState: { cookies: [], origins: [] },
  apiHeaders: { Authorization: who },
});

interface Asked {
  path: string;
  who: string;
  headers: Record<string, string>;
}

/** A shop that answers from `serve`, and the requests it received. */
function shop(serve: (asked: Asked) => number | [number, string]) {
  const asked: Asked[] = [];
  const send: CallSweep['send'] = async (_method, address, { headers = {} } = {}) => {
    const url = new URL(address);
    const request = { path: url.pathname, who: headers.Authorization ?? 'nobody', headers };
    asked.push(request);
    const answer = serve(request);
    const [status, text] = Array.isArray(answer) ? answer : [answer, '{"id":7}'];
    const type = text.startsWith('<') ? 'text/html' : 'application/json';
    return { status, url: address, headers: new Headers({ 'content-type': type }), text };
  };
  const sweep = (row: CallRow, address: string | null = row.call.split(' ')[1] ?? null) =>
    sweepCall(
      { row, address },
      {
        send,
        sendUntrusted: send,
        baseUrl: BASE,
        plan: { roles: ['customer', 'admin'], headers: untrustedHeaders(), loginPath: '/login' },
        sessionOf: async (role) => (role === 'anonymous' ? null : session(role)),
        otherOf: async (role) => session(`other-${role}`),
        ownedBy: async (role, { call }) =>
          call.includes('*') ? call.slice(4).replaceAll('*', role) : null,
        today: '2027-01-01',
      },
    );
  return { asked, sweep };
}

const ADMIN: CallRow = { call: 'GET /api/users', access: ['admin'] };

test('a call that refuses everybody but its role passes, whatever headers a visitor sends', async () => {
  const { asked, sweep } = shop(({ who, path }) =>
    path === '/' ? [200, '<h1>Shop</h1>'] : who === 'admin' ? 200 : 403,
  );
  const findings = await sweep(ADMIN);
  expect(accessReport(findings)).toBeNull();
  expect(findings.map(({ as }) => as)).toEqual(
    expect.arrayContaining(['admin', 'customer', 'anonymous', 'anonymous with X-Original-URL']),
  );
  expect(asked.filter(({ headers }) => headers['X-Forwarded-For'])).toHaveLength(1);
});

test('a role and a visitor who get in are named', async () => {
  const { sweep } = shop(() => 200);
  const report = accessReport(await sweep(ADMIN));
  expect(report).toContain('GET /api/users: customer gets in and should not (200).');
  expect(report).toContain('GET /api/users: anonymous gets in and should not (200).');
});

test('a server that trusts a header is found, by the header', async () => {
  const trusting = shop(({ who, headers, path }) =>
    path === '/' ? [200, '<h1>Shop</h1>'] : who === 'admin' || headers['X-Real-IP'] ? 200 : 401,
  );
  expect(accessReport(await trusting.sweep(ADMIN))).toBe(
    'GET /api/users: anonymous with X-Real-IP gets in and should not (200).',
  );
  const rewriting = shop(({ who, headers, path }) => {
    if (path === '/' && headers['X-Original-URL'] === '/api/users') return 200;
    return path === '/' ? [200, '<h1>Shop</h1>'] : who === 'admin' ? 200 : 401;
  });
  expect(accessReport(await rewriting.sweep(ADMIN))).toBe(
    'GET /api/users: anonymous with X-Original-URL gets in and should not (200).',
  );
});

test("another account's object is asked for with its owner's id", async () => {
  const row: CallRow = { call: 'GET /api/orders/*', access: ['customer'], others: 'refused' };
  const open = shop(({ who }) => (/customer/.test(who) ? 200 : 403));
  expect(accessReport(await open.sweep(row))).toBe(
    'GET /api/orders/*: another customer gets in and should not (200).',
  );
  expect(open.asked.at(-1)?.path ?? '').not.toContain('other');
  // Hiding the object is a refusal, since its owner is answered.
  const hidden = shop(({ who }) => (who === 'customer' ? 200 : 404));
  expect(accessReport(await hidden.sweep(row))).toBeNull();
});

test('an answer that proves nothing fails, and a write without a body is never sent', async () => {
  const broken = shop(({ who }) => (who === 'admin' ? 200 : 500));
  expect(accessReport(await broken.sweep(ADMIN))).toContain(
    'customer got an answer that proves nothing (500)',
  );
  const { asked, sweep } = shop(({ who }) => (who === 'admin' ? 200 : 403));
  expect(await sweep({ call: 'POST /api/users', access: ['admin'] })).toEqual([]);
  expect(asked).toEqual([]);
  // With a body, only those the row refuses send it.
  await sweep({ call: 'POST /api/users', access: ['admin'], body: {} });
  expect(asked.map(({ who }) => who)).toEqual(['customer', 'nobody']);
});

test('a session sends the cookies of the address, and no other', () => {
  const cookie = (name: string, domain: string, path: string) => ({
    ...{ name, value: '1', domain, path, expires: -1 },
    ...{ httpOnly: true, secure: false, sameSite: 'Lax' as const },
  });
  const cookies = [
    cookie('here', 'shop.test', '/'),
    cookie('auth', 'shop.test', '/auth'),
    cookie('away', 'other.test', '/'),
  ];
  const signedIn = { storageState: { cookies, origins: [] }, apiHeaders: { 'X-Key': 'k' } };
  expect(sessionHeaders(signedIn, new URL(`${BASE}/api`))).toEqual({
    'X-Key': 'k',
    Cookie: 'here=1',
  });
  expect(sessionHeaders(null, new URL(BASE))).toEqual({});
});
