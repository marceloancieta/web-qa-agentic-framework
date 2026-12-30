import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import type { SignedIn } from '../actors';
import { runKeyedValues, runSecrets } from '../run-secrets';
import { isDistinctive, rememberSession, storedValues } from '../storage-secrets';

// Invented, and put together here so the file holds nothing shaped like a credential.
const token = (name: string): string => [name, '4f9a', '77c2'].join('-');
const MAIL = ['ana', 'shop.test'].join('@');

type Cookies = SignedIn['storageState']['cookies'];
const cookie = (name: string, value: string): Cookies[number] => ({
  name,
  value,
  domain: 'shop.test',
  path: '/',
  expires: -1,
  httpOnly: true,
  secure: true,
  sameSite: 'Lax',
});
const session = (localStorage: Record<string, string>, cookies: Cookies = []) => ({
  storageState: {
    cookies,
    origins: [
      {
        origin: 'http://shop.test',
        localStorage: Object.entries(localStorage).map(([name, value]) => ({ name, value })),
      },
    ],
  },
});
const policy = { secretKeys: ['bid'], identityFields: ['email', 'role', 'user_id'] };

const everywhere = (signedIn: Parameters<typeof storedValues>[0]): string[] =>
  storedValues(signedIn, policy)
    .filter((stored) => stored.everywhere)
    .map(({ value }) => value)
    .sort();

test('the values of secret and identity keys are found in every storage, also inside JSON', () => {
  const profile = {
    email: MAIL,
    theme: 'dark-blue-07',
    auth: { access_token: token('a'), note: 'kept' },
  };
  const signedIn = {
    ...session({ token: token('l'), profile: JSON.stringify(profile), language: 'en-GB-2024' }, [
      cookie('session', token('c')),
      cookie('user', encodeURIComponent(JSON.stringify({ user_id: 48213377 }))),
      cookie('banner', 'dismissed-2024'),
    ]),
    sessionStorage: [{ origin: 'http://shop.test', items: { cart_token: token('s') } }],
    apiHeaders: { Authorization: `Bearer ${token('h')}`, Accept: 'application/json' },
  };
  expect(everywhere(signedIn)).toEqual(
    [
      token('l'),
      MAIL,
      token('a'),
      token('c'),
      '48213377',
      token('s'),
      token('h'),
      `Bearer ${token('h')}`,
    ].sort(),
  );
});

test('IndexedDB records are read by their key', () => {
  const signedIn = session({});
  Object.assign(signedIn.storageState.origins[0] ?? {}, {
    indexedDB: [
      {
        name: 'app',
        version: 1,
        stores: [{ name: 'kv', records: [{ key: 'refresh_token', value: token('i') }] }],
      },
    ],
  });
  expect(everywhere(signedIn)).toEqual([token('i')]);
});

test('an ordinary value is hidden only beside its key', () => {
  const ordinary = {
    bid: '7',
    session_active: 'true',
    role: 'customer',
    token_type: 'Bearer',
    token_url: 'https://shop.test/login',
    'session-username': 'standard_user',
    session_scope: 'openid profile',
  };
  const found = storedValues(session(ordinary), policy);
  expect(found.filter((stored) => stored.everywhere)).toEqual([]);
  expect(Object.fromEntries(found.map(({ key, value }) => [key, value]))).toEqual(ordinary);
});

test('what makes a value distinctive', () => {
  for (const value of [MAIL, 'maria.perez', '48213377', 'https://shop.test/?u=482133'])
    expect(isDistinctive(value, 'identity'), value).toBe(true);
  for (const value of ['Buenos', 'true', '12345', 'https://shop.test/account'])
    expect(isDistinctive(value, 'identity'), value).toBe(false);
  for (const value of [token('x'), 'abcdefghijklmnopqrstuvwx', 'aB3dE6gH'])
    expect(isDistinctive(value, 'secret'), value).toBe(true);
  expect(isDistinctive('standard_user', 'secret')).toBe(false);
  // A number beside a token is its lifetime.
  expect(isDistinctive('1767225600', 'secret', false)).toBe(false);
});

test('a session is remembered for its attachments and for the artifacts of the run', () => {
  const dir = mkdtempSync(join(tmpdir(), 'qa-session-secrets-'));
  const redaction = { ...policy, knownSecrets: [] as string[] };
  const { storageState } = session({ token: token('l'), bid: '7', theme: 'dark' });
  rememberSession({ storageState } as SignedIn, redaction, dir);
  expect(redaction.knownSecrets).toEqual([token('l')]);
  expect(runSecrets(dir)).toEqual([token('l')]);
  expect(runKeyedValues(dir)).toEqual([{ key: 'bid', value: '7' }]);
});
