// The parts of saved and simulated sessions and of the CAPTCHA stand-in that need no page: what a
// pack writes, what the preflight says, and which adapter is loaded.

import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { manifestProblems } from '../app-pack';
import { loadCaptchaAdapter } from '../captcha';
import { REPO_ROOT, sessionKind } from '../config';
import { savedSessionsMessage, simulatedStatesMessage } from '../preflight';
import {
  loadSimulatedState,
  redirectProblem,
  SIMULATED_FILE,
  simulatedSession,
  simulatedStateProblems,
} from '../simulated-session';
import { writeSavedSession } from '../../scripts/lib/saved-session.mjs';

const temp = () => mkdtempSync(join(tmpdir(), 'person-'));

test('an actor without a session kind signs in by form', () => {
  expect(sessionKind({ account: 'provisioned' })).toBe('form');
  expect(sessionKind({ session: 'saved' })).toBe('saved');
  expect(sessionKind({ session: 'simulated' })).toBe('simulated');
});

test('the preflight names every saved actor a run cannot use', () => {
  const authDir = temp();
  const saved = { session: 'saved' } as const;
  const qa = {
    pack: 'shop',
    environment: 'local',
    actors: { buyer: saved, seller: saved, guest: { account: 'provisioned' } as const },
  };
  const app = { saved_session: { lasts_minutes: 60, run_minutes: 20 } };
  writeSavedSession({
    authDir,
    environment: 'local',
    pack: 'shop',
    role: 'buyer',
    state: { cookies: [], origins: [], sessionStorage: [] },
  });
  const message = savedSessionsMessage(qa, app, authDir) ?? '';
  expect(message).toContain('Actor "seller"');
  expect(message).not.toContain('buyer');
  expect(message).not.toContain('guest');
  const later = Date.now() + 45 * 60_000;
  expect(savedSessionsMessage(qa, app, authDir, later)).toMatch(/"buyer".*a run needs 20/);
  const onlyBuyer = { ...qa, actors: { buyer: saved } };
  expect(savedSessionsMessage(onlyBuyer, app, authDir)).toBeNull();
});

test('a simulated state is described in full or refused', () => {
  const good = { path: '/me', cookies: { a: '1' }, site_data: ['/texts/*'] };
  expect(simulatedStateProblems('demo', good)).toEqual([]);
  for (const [entry, expected] of [
    ['text', /must be an object/],
    [{ ...good, path: 'me' }, /path must be a route/],
    [{ path: '/me' }, /has no state/],
    [{ ...good, cookies: { a: 1 } }, /cookies\.a must be a text or/],
    [{ ...good, localStorage: { t: { jwt: 'x' } } }, /localStorage\.t must be/],
    [{ ...good, site_data: ['/*'] }, /site_data/],
    [{ ...good, answers: [] }, /"answers"/],
  ] as const)
    expect(simulatedStateProblems('demo', entry).join('; ')).toMatch(expected);

  const dir = temp();
  const qa = {
    actors: { demo: { session: 'simulated' }, other: { session: 'simulated' } },
  } as const;
  expect(simulatedStatesMessage(qa, dir)).toMatch(/"demo".*does not describe it/);
  writeFileSync(join(dir, SIMULATED_FILE), JSON.stringify({ demo: good, other: good }));
  expect(simulatedStatesMessage(qa, dir)).toBeNull();
  expect(loadSimulatedState(dir, 'demo')).toEqual(good);
});

test('an invented token is built for the run and is good for a day', () => {
  const now = Date.parse('2026-01-01T00:00:00Z');
  const state = { path: '/me', localStorage: { t: { jwt: { sub: 'invented', role: 'buyer' } } } };
  const { storageState } = simulatedSession(state, 'https://shop.test/app', now);
  const [origin] = storageState.origins;
  expect(origin?.origin).toBe('https://shop.test');
  const parts = (origin?.localStorage[0]?.value ?? '')
    .split('.')
    .map((part) => JSON.parse(Buffer.from(part, 'base64url').toString()) as object);
  expect(parts).toEqual([
    { alg: 'none', typ: 'JWT' },
    { iat: now / 1000, exp: now / 1000 + 86_400, sub: 'invented', role: 'buyer' },
    { simulated: true },
  ]);
});

test('a server that checks the session is told apart from one that serves the page', () => {
  const judge = (path: string, answeredAt: string, status = 200) =>
    redirectProblem({ role: 'demo', path, asked: `https://a.test${path}`, answeredAt, status });
  expect(judge('/me', 'https://a.test/me')).toBeNull();
  expect(judge('/me', 'https://a.test/me/')).toBeNull();
  expect(judge('/me', 'https://a.test/en/me')).toBeNull();
  expect(judge('/me', 'https://a.test/me', 404), 'a page of the site in any case').toBeNull();
  expect(judge('/me', 'https://a.test/login')).toMatch(/sends \/me to \/login/);
  expect(judge('/', 'https://a.test/login')).toMatch(/sends \/ to \/login/);
  expect(judge('/me', 'https://id.test/me')).toMatch(/sends \/me to https:\/\/id\.test/);
  expect(judge('/me', 'https://a.test/me', 401)).toMatch(/answers 401/);
});

test('a pack brings its own CAPTCHA adapter, names one of the framework, or loads none', async () => {
  const dir = temp();
  await expect(loadCaptchaAdapter(dir, undefined)).rejects.toThrow(/names no adapter/);
  await expect(loadCaptchaAdapter(dir, '../escape')).rejects.toThrow(/not an adapter name/);
  await expect(loadCaptchaAdapter(dir, 'unknown')).rejects.toThrow(/no adapter "unknown"/);
  expect((await loadCaptchaAdapter(dir, 'recaptcha-v2')).name).toBe('recaptcha-v2');
  mkdirSync(join(dir, 'captcha'));
  writeFileSync(
    join(dir, 'captcha', 'recaptcha-v2.ts'),
    "export default { name: 'own', install: async () => ({}) };\n",
  );
  expect((await loadCaptchaAdapter(dir, 'recaptcha-v2')).name).toBe('own');
  const manifest = { name: 'shop', version: '1', title: 'Shop' };
  expect(manifestProblems({ ...manifest, captcha: { adapter: 'my-own' } }, 'shop')).toEqual([]);
  expect(manifestProblems({ ...manifest, captcha: { adapter: '../x' } }, 'shop')).toEqual([
    expect.stringContaining('captcha.adapter'),
  ]);
});

test('no part of the core imports an adapter', () => {
  const importing = ['helpers', 'fixtures']
    .flatMap((folder) =>
      readdirSync(join(REPO_ROOT, folder))
        .filter((name) => name.endsWith('.ts'))
        .map((name) => join(REPO_ROOT, folder, name)),
    )
    .filter((file) => /from '[^']*captcha-adapters/.test(readFileSync(file, 'utf8')));
  expect(importing).toEqual([]);
});
