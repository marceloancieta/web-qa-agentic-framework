import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import {
  MASK,
  pseudonym,
  redact,
  redactHar,
  redactHarFile,
  redactText,
  redactUrl,
} from '../redact';

// Fake secrets are assembled at run time, so the repository holds no credential-shaped literal.
const PASS = ['Correct', 'Horse', '9'].join('-');
const TOKEN = ['tok', '4f9a2c'].join('_');

const policy = {
  secretKeys: ['X-Shop-Session'],
  identityFields: ['email'],
  knownSecrets: [PASS, TOKEN],
};

test('secrets are masked by key at any depth, identities become stable pseudonyms', () => {
  const user = { email: 'ana@example.test', name: 'Ana' } as Record<string, string>;
  user['password'] = PASS;
  const value = {
    user,
    headers: { Authorization: 'Bearer abc', 'x-shop-session': 's1', accept: 'text/html' },
    history: [{ email: 'ana@example.test' }],
  };
  const out = redact(value, policy) as typeof value;
  expect(out.user['password']).toBe(MASK);
  expect(out.headers.Authorization).toBe(MASK);
  expect(out.headers['x-shop-session']).toBe(MASK);
  expect(out.headers.accept).toBe('text/html');
  expect(out.user['email']).toMatch(/^anon:[0-9a-f]{12}$/);
  expect(out.history[0]?.email).toBe(out.user['email']);
  expect(out.user['name']).toBe('Ana');
  expect(value.user['password']).toBe(PASS);
});

test('a { name, value } pair is treated by its name, at any depth and inside JSON', () => {
  const profile = JSON.stringify({ email: 'ana@example.test', theme: 'dark' });
  const state = {
    cookies: [{ name: 'session', value: 'c1', domain: 'shop.test' }],
    origins: [
      {
        origin: 'http://shop.test',
        localStorage: [
          { name: 'token', value: 'l1' },
          { name: 'email', value: 'ana@example.test' },
          { name: 'profile', value: profile },
          { name: 'theme', value: '{ "dark": true }' },
        ],
      },
    ],
  };
  const out = redact(state, policy) as typeof state;
  // `cookies` is a secret key itself, so nothing of it is kept.
  expect(out.cookies).toBe(MASK);
  const [token, email, inner, theme] = out.origins[0]?.localStorage ?? [];
  expect(token).toEqual({ name: 'token', value: MASK });
  expect(email).toEqual({ name: 'email', value: pseudonym('ana@example.test') });
  expect(JSON.parse(inner?.value ?? '')).toEqual({
    email: pseudonym('ana@example.test'),
    theme: 'dark',
  });
  // Look-alikes: JSON with nothing to hide keeps its layout, and a name with no value is no pair.
  expect(theme?.value).toBe('{ "dark": true }');
  expect(redact({ name: 'token', label: 'Token' }, policy)).toEqual({
    name: 'token',
    label: 'Token',
  });
  // A key that is secret on its own stays so, whatever the pair is named.
  expect(redact({ name: 'theme', value: 'x', password: PASS }, policy)).toEqual({
    name: 'theme',
    value: 'x',
    password: MASK,
  });
});

test('a pattern of the pack masks its matches with its name, in text and in numbers', () => {
  const patterns = [{ name: 'member', pattern: '\\bM?\\d{8}\\b', flags: 'i' }];
  expect(redactText('M48213377 and m48213378, order 1042', { patterns })).toBe(
    '***member*** and ***member***, order 1042',
  );
  expect(redact({ id: 48213377, total: 1042, note: 'for 48213377' }, { patterns })).toEqual({
    id: '***member***',
    total: 1042,
    note: 'for ***member***',
  });
});

test('a pattern finds a value anywhere in a long text, in time that does not grow with its square', () => {
  const patterns = [{ name: 'email', pattern: '[\\w.+-]+@[\\w-]+\\.[a-z]{2,}' }];
  const mail = ['ana', 'shop.test'].join('@');
  const words = 'some ordinary words, '.repeat(200);
  // Across the edges of the windows the text is read in, wherever they fall.
  for (let shift = 0; shift < 300; shift += 7) {
    const text = `${words.slice(shift)}${mail} ${words}`;
    expect(redactText(text, { patterns }), String(shift)).not.toContain(mail);
  }
  const started = Date.now();
  redactText('a'.repeat(3_000_000), { patterns });
  redactText('ab.cd-'.repeat(150) + ' ' + 'x_y '.repeat(500_000), { patterns });
  expect(Date.now() - started).toBeLessThan(5_000);
});

test('free text loses every known secret, longest first, and short values are left alone', () => {
  const text = `typed ${PASS} then got ${TOKEN}; pin 42`;
  expect(redactText(text, { knownSecrets: [...policy.knownSecrets, '42'] })).toBe(
    `typed ${MASK} then got ${MASK}; pin 42`,
  );
  expect(redact({ note: `value ${TOKEN} leaked` }, policy)).toEqual({
    note: `value ${MASK} leaked`,
  });
});

test('URLs: sensitive query values are redacted, the rest is kept', () => {
  const url = redactUrl(
    'https://shop.test/reset?token=abc123&email=ana@example.test&page=2',
    policy,
  );
  expect(url).toContain(`token=${encodeURIComponent(MASK)}`);
  expect(url).toContain('page=2');
  expect(url).not.toContain('ana@example.test');
  expect(url).toContain(encodeURIComponent(pseudonym('ana@example.test')));
  expect(redactUrl(`not a url with ${TOKEN}`, policy)).toBe(`not a url with ${MASK}`);
});

test('HAR: headers, cookies, query values and JSON or text bodies are redacted', () => {
  const body: Record<string, string> = { email: 'ana@example.test' };
  body['password'] = PASS;
  const har = {
    log: {
      version: '1.2',
      entries: [
        {
          request: {
            url: 'https://shop.test/api/login?session=s9',
            headers: [
              { name: 'Cookie', value: 'sid=1' },
              { name: 'Accept', value: 'application/json' },
            ],
            cookies: [{ name: 'sid', value: '1' }],
            postData: { text: JSON.stringify(body) },
          },
          response: {
            headers: [{ name: 'Set-Cookie', value: 'sid=2' }],
            cookies: [{ name: 'sid', value: '2' }],
            content: { text: `plain answer with ${TOKEN}` },
          },
        },
      ],
    },
  };
  const file = join(mkdtempSync(join(tmpdir(), 'har-')), 'login.har');
  writeFileSync(file, JSON.stringify(har));
  redactHarFile(file, policy);
  const text = readFileSync(file, 'utf8');
  for (const leaked of [PASS, TOKEN, 'sid=1', 'sid=2', 'ana@example.test', 's9']) {
    expect(text, leaked).not.toContain(leaked);
  }
  const [entry] = redactHar(har, policy).log.entries;
  expect(entry?.request.headers[1]).toEqual({ name: 'Accept', value: 'application/json' });
  expect(entry?.request.cookies).toEqual([]);
  expect(har.log.entries[0]?.request.cookies).toHaveLength(1);
});
