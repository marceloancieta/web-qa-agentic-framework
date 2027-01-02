import { randomUUID } from 'node:crypto';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { redactText } from '../redact';
import type { ScopedAnswer } from '../../scripts/lib/scoped-client.mjs';
import {
  checkCrossOrigin,
  checkExpiry,
  checkLogout,
  checkNewId,
  checkOAuthRedirect,
  checkOAuthState,
  checkPasswordChange,
  cookieOf,
  crossSiteSends,
  jwtEnd,
  judgeSessions,
  loadKnownSessions,
  sessionReport,
  type SessionFinding,
  type SessionLife,
  type SessionRun,
} from '../session-life';

const BASE = 'http://shop.test';
const BACK = `${BASE}/callback`;

/** What the application of a test does wrong; a safe one does nothing of it. */
interface Defects {
  keepsAfterLogout?: boolean;
  keepsAfterPasswordChange?: boolean;
  adoptsCookie?: boolean;
  sameToken?: boolean;
  neverEnds?: boolean;
  /** Declares an end and answers after it. */
  ignoresEnd?: boolean;
  trustsOtherSites?: boolean;
  sendsAnywhere?: boolean;
  ignoresState?: boolean;
  /** The address of `use` answers everybody, or nobody. */
  answers?: 'everybody' | 'nobody';
  sameSite?: string;
  minutes?: number;
}

/** An application with a session cookie, and with an OAuth sign-in, behind the client's `send`. */
function shop(defects: Defects = {}) {
  let clock = Date.parse('2027-01-02T10:00:00Z');
  let password = 'first-password';
  const live = new Map<string, number>();
  const codes = new Map<string, string>();
  const asked: { method: string; path: string; headers: Record<string, string> }[] = [];
  const minutes = defects.minutes ?? 30;

  const answer = (status: number, headers: [string, string][] = []): ScopedAnswer => ({
    status,
    url: BASE,
    headers: new Headers(headers),
    text: '',
  });
  const signIn = (sent?: string): ScopedAnswer => {
    let id: string = randomUUID();
    if (defects.sameToken) id = 'the-one-token-of-the-account';
    if (defects.adoptsCookie && sent) id = sent;
    live.set(id, clock + minutes * 60_000);
    const end = defects.neverEnds ? '' : `; Max-Age=${minutes * 60}`;
    return answer(200, [
      ['set-cookie', `sid=${id}; Path=/; SameSite=${defects.sameSite ?? 'None'}${end}`],
    ]);
  };

  const send: SessionRun['send'] = async (method, address, { headers = {}, body = '' } = {}) => {
    const { pathname, searchParams } = new URL(address, BASE);
    asked.push({ method, path: pathname, headers });
    const sid = /sid=([^;]+)/.exec(headers.Cookie ?? '')?.[1];
    const end = sid ? live.get(sid) : undefined;
    const signedIn = end !== undefined && (defects.ignoresEnd || clock < end);
    switch (pathname) {
      case '/login':
        return body === password ? signIn(sid) : answer(401);
      case '/me':
        if (defects.answers) return answer(defects.answers === 'everybody' ? 200 : 401);
        return answer(signedIn ? 200 : 401);
      case '/logout':
        if (sid && !defects.keepsAfterLogout) live.delete(sid);
        return answer(204);
      case '/password':
        if (!signedIn) return answer(401);
        password = body;
        if (!defects.keepsAfterPasswordChange) live.clear();
        return answer(204);
      case '/nickname':
        if (!signedIn) return answer(401);
        return answer(headers.Origin === BASE || defects.trustsOtherSites ? 200 : 403);
      case '/authorize': {
        const to = searchParams.get('redirect_uri') ?? '';
        if (to !== BACK && !defects.sendsAnywhere) return answer(400);
        return answer(302, [['location', `${to}?code=abc`]]);
      }
      case '/callback': {
        const state = codes.get(searchParams.get('code') ?? '');
        const same = state !== undefined && searchParams.get('state') === state;
        return same || (state !== undefined && defects.ignoresState) ? signIn() : answer(403);
      }
      default:
        return answer(404);
    }
  };

  const cookie = (value = '') => ({ Cookie: `sid=${value}` });
  const life: SessionLife = {
    tokens: [
      {
        name: 'session cookie',
        cookie: 'sid',
        use: (value) => ({ method: 'GET', path: '/me', headers: cookie(value) }),
        maxMinutes: 60,
      },
    ],
    login: (typed = 'first-password') => ({ method: 'POST', path: '/login', body: typed }),
    read: (login) => {
      if (login.status !== 200) throw new Error(`The login answered ${login.status}.`);
      return { 'session cookie': cookieOf(login, 'sid')?.value ?? '' };
    },
    logout: (tokens) => ({
      method: 'POST',
      path: '/logout',
      headers: cookie(tokens['session cookie']),
    }),
    changePassword: async (tokens, next, ask) => {
      await ask('POST', '/password', { headers: cookie(tokens['session cookie']), body: next });
    },
    change: {
      request: (tokens) => ({
        method: 'POST',
        path: '/nickname',
        headers: { ...cookie(tokens['session cookie']), 'Content-Type': 'application/json' },
        body: '{}',
      }),
    },
    oauth: {
      redirectUri: BACK,
      authorize: (to) => ({
        method: 'GET',
        path: `/authorize?redirect_uri=${encodeURIComponent(to)}`,
      }),
      begin: async () => {
        const [code, state] = [randomUUID(), randomUUID()];
        codes.set(code, state);
        return { code, state };
      },
      callback: ({ code, state }) => ({
        method: 'GET',
        path: `/callback?code=${code}${state === null ? '' : `&state=${state}`}`,
      }),
      signedIn: (back) => back.status === 200,
    },
  };
  const run: SessionRun = {
    send,
    baseUrl: BASE,
    life,
    now: () => clock,
    sleep: async (ms) => void (clock += ms),
  };
  return { run, life, asked };
}

const verdicts = (findings: SessionFinding[]) => findings.map(({ verdict }) => verdict);

const CHECKS: {
  name: string;
  check: (run: SessionRun) => Promise<SessionFinding[]>;
  defect: Defects;
  says: string;
}[] = [
  {
    name: 'a token that outlives its logout',
    check: checkLogout,
    defect: { keepsAfterLogout: true },
    says: 'logout (session cookie) still accepted after the logout (200).',
  },
  {
    name: 'a token that outlives a password change',
    check: (run) => checkPasswordChange(run, 'second-password'),
    defect: { keepsAfterPasswordChange: true },
    says: 'password-change (session cookie) still accepted after the password change (200).',
  },
  {
    name: 'a login that takes over the cookie the browser brought',
    check: checkNewId,
    defect: { adoptsCookie: true },
    says: 'new-id (session cookie) a second login answers the token of the first.',
  },
  {
    name: 'a login that answers one token for ever',
    check: checkNewId,
    defect: { sameToken: true },
    says: 'new-id (session cookie) a second login answers the token of the first.',
  },
  {
    name: 'a session without an end',
    check: checkExpiry,
    defect: { neverEnds: true },
    says: 'expiry (session cookie) says nowhere when it ends.',
  },
  {
    name: 'a session that lasts longer than the pack allows',
    check: checkExpiry,
    defect: { minutes: 600 },
    says: 'expiry (session cookie) lasts 600 minutes, and the pack allows 60.',
  },
  {
    name: 'a session that goes on after its end',
    check: (run) => checkExpiry({ ...run, waitMinutes: 30 }),
    defect: { ignoresEnd: true },
    says: 'expiry (session cookie) still accepted after its end (200).',
  },
  {
    name: 'a change another site sends',
    check: checkCrossOrigin,
    defect: { trustsOtherSites: true },
    says: 'cross-origin (cookies) a change sent from another site was made (200).',
  },
  {
    name: 'an authorization server that sends people anywhere',
    check: checkOAuthRedirect,
    defect: { sendsAnywhere: true },
    says: 'oauth-redirect (another site) the sign-in goes on for another site (302).',
  },
  {
    name: 'a callback that ignores the state',
    check: checkOAuthState,
    defect: { ignoresState: true },
    says: 'oauth-state (no state) signed in with no state (200).',
  },
];

for (const { name, check, defect, says } of CHECKS) {
  test(`${name} is found`, async () => {
    const findings = await check(shop(defect).run);
    expect(sessionReport(findings)).toContain(says);
    expect(verdicts(findings)).not.toContain('unclear');
  });
  test(`an application without ${name} passes`, async () => {
    const findings = await check(shop().run);
    expect(sessionReport(findings)).toBeNull();
    expect(findings.length).toBeGreaterThan(0);
    expect(new Set(verdicts(findings))).toEqual(new Set(['passed']));
  });
}

test('a planted cookie that comes alive is found, when the login answers another token', async () => {
  const { run, life } = shop();
  const planted: string[] = [];
  const send: SessionRun['send'] = async (method, address, options) => {
    const sid = /sid=(invented-[^;]+)/.exec(options?.headers?.Cookie ?? '')?.[1];
    if (sid && address === '/login') planted.push(sid);
    if (sid && address === '/me' && planted.includes(sid))
      return { status: 200, url: BASE, headers: new Headers(), text: '' };
    return run.send(method, address, options);
  };
  expect(sessionReport(await checkNewId({ ...run, life, send }))).toContain(
    'takes over the cookie the browser brought',
  );
});

test('an address that answers everybody, or nobody, proves nothing and fails', async () => {
  for (const [answers, why] of [
    ['everybody', 'an invented token got 200'],
    ['nobody', 'a live token got 401'],
  ] as const) {
    for (const check of [checkLogout, checkNewId]) {
      const findings = await check(shop({ answers }).run);
      expect(verdicts(findings)).toEqual(['unclear']);
      expect(sessionReport(findings)).toContain(why);
    }
  }
});

test('an application that only forgets the session in the browser is found', async () => {
  const { run, life } = shop();
  const findings = await checkLogout({ ...run, life: { ...life, logout: null } });
  expect(sessionReport(findings)).toContain('which the server is never told of');
});

test('a short token may outlive a logout only by what the pack allows', async () => {
  const allowing = (minutes: number, outlivesBy: number) => {
    const { run, life } = shop({ keepsAfterLogout: true, minutes });
    const tokens = life.tokens.map((token) => ({ ...token, outlivesBy }));
    return checkLogout({ ...run, life: { ...life, tokens } });
  };
  expect(verdicts(await allowing(5, 5))).toEqual(['passed']);
  expect(verdicts(await allowing(6, 5))).toEqual(['open']);
});

test('the end of a session is waited for only when it is near enough', async () => {
  const near = await checkExpiry({ ...shop().run, waitMinutes: 30 });
  expect(near[0]?.saw).toBe('lasts 30 minutes, and was refused after its end (401)');
  const far = await checkExpiry({ ...shop().run, waitMinutes: 29 });
  expect(far[0]?.saw).toContain('its end was not waited for');
});

test('another site sends only what a browser would', async () => {
  const unsafe = shop({ trustsOtherSites: true });
  await checkCrossOrigin(unsafe.run);
  const [, attack] = unsafe.asked.filter(({ path }) => path === '/nickname');
  expect(attack?.headers).toMatchObject({
    Origin: 'https://other-site.example',
    'Content-Type': 'text/plain',
  });
  const strict = shop({ trustsOtherSites: true, sameSite: 'Strict' });
  expect(verdicts(await checkCrossOrigin(strict.run))).toEqual(['passed']);
  expect(strict.asked.filter(({ path }) => path === '/nickname')).toHaveLength(1);
});

test('SameSite decides what goes with a request of another site', () => {
  expect(crossSiteSends(null, 'POST')).toBe(true);
  expect(crossSiteSends('none', 'POST')).toBe(true);
  expect(crossSiteSends('lax', 'POST')).toBe(false);
  expect(crossSiteSends('lax', 'GET')).toBe(true);
  expect(crossSiteSends('strict', 'GET')).toBe(false);
});

test('a change the application itself cannot make proves nothing', async () => {
  const { run, life } = shop();
  const change = { request: () => ({ method: 'POST', path: '/gone' }) };
  expect(verdicts(await checkCrossOrigin({ ...run, life: { ...life, change } }))).toEqual([
    'unclear',
  ]);
});

test('a sign-in that never works proves nothing about its state or its address', async () => {
  const { run, life } = shop();
  const broken = {
    ...life,
    oauth: { ...life.oauth!, redirectUri: `${BASE}/old`, signedIn: () => false },
  };
  expect(verdicts(await checkOAuthState({ ...run, life: broken }))).toEqual(['unclear', 'unclear']);
  expect(new Set(verdicts(await checkOAuthRedirect({ ...run, life: broken })))).toEqual(
    new Set(['unclear']),
  );
});

test('the end of a JWT is read from it, and nothing else is taken for one', () => {
  const jwt = (payload: unknown) =>
    `e30.${Buffer.from(JSON.stringify(payload)).toString('base64url')}.signature`;
  expect(jwtEnd(jwt({ exp: 1_800_000_000 }))?.getTime()).toBe(1_800_000_000_000);
  expect(jwtEnd(jwt({ sub: 'somebody' }))).toBeNull();
  expect(jwtEnd('not.json.here')).toBeNull();
  expect(jwtEnd('opaque')).toBeNull();
});

test('a known finding passes until its day, and is asked for out once it is fixed', () => {
  const open: SessionFinding = {
    check: 'logout',
    token: 'session cookie',
    verdict: 'open',
    saw: 'still accepted after the logout (200)',
  };
  const known = [
    { check: 'logout', token: 'session cookie', key: 'SHOP-1', expires: '2027-01-31' },
  ] as const;
  const judge = (finding: SessionFinding, today: string) => judgeSessions([finding], known, today);
  expect(sessionReport(judge(open, '2027-01-31'))).toBeNull();
  expect(sessionReport(judge(open, '2027-02-01'))).toContain('has expired, SHOP-1');
  expect(sessionReport(judge({ ...open, verdict: 'passed' }, '2027-01-01'))).toContain(
    'take its entry out of session-known.json, SHOP-1',
  );
  expect(verdicts(judge({ ...open, verdict: 'unclear' }, '2027-01-01'))).toEqual(['unclear']);
  expect(verdicts(judge({ ...open, check: 'expiry' }, '2027-01-01'))).toEqual(['open']);
});

test('a broken list of known findings is refused, and a missing one is empty', () => {
  const dir = mkdtempSync(join(tmpdir(), 'session-known-'));
  try {
    const file = join(dir, 'session-known.json');
    expect(loadKnownSessions(file)).toEqual([]);
    writeFileSync(file, '[{"check":"log-out","token":"sid","key":"SHOP-1","expires":"soon"},{}]');
    expect(() => loadKnownSessions(file)).toThrow(
      /unknown check "log-out".*not YYYY-MM-DD.*entry 1 has no check/,
    );
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
});

test('the redaction of the evidence leaves a report readable', () => {
  const report = sessionReport([
    { check: 'expiry', token: 'access token', verdict: 'open', saw: 'says nowhere when it ends' },
  ]);
  expect(redactText(report ?? '')).toBe('expiry (access token) says nowhere when it ends.');
});

test('no finding holds a token', async () => {
  const { run } = shop({ keepsAfterLogout: true });
  const tokens: string[] = [];
  const read = run.life.read;
  const life: SessionLife = {
    ...run.life,
    read: (login) => {
      const session = read(login);
      tokens.push(...Object.values(session));
      return session;
    },
  };
  const text = JSON.stringify(await checkLogout({ ...run, life }));
  expect(tokens.length).toBeGreaterThan(0);
  for (const token of tokens) expect(text).not.toContain(token);
});
