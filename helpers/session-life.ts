// The life of a session (GATE-21): what a stolen token is still good for. A pack that declares how
// its session travels (`SessionLife`) gets these checks, asked of the server through the client of
// its security scope (ADR 0022, kind `session`):
//
//   logout           a token is refused once its session logged out
//   password-change  a token is refused once the password of its account changed
//   new-id           a login gives a new token, and never takes over one the browser brought
//   expiry           a token says when it ends, within what the pack allows, and is refused then
//   cross-origin     a state-changing request another site makes the browser send is refused
//   oauth-redirect   the authorization server sends nobody to an address it does not know
//   oauth-state      a sign-in comes back only with the `state` it left with
//
// Each check proves first that it can tell: a live token is accepted and an invented one refused, the
// application's own request passes, a whole sign-in works. Without that it is `unclear`, which fails:
// an address that answers everybody, or nobody, is never read as a safe session.
//
// Every check opens its own sessions, so give it an account nobody else uses. A finding holds names
// and statuses, never a token; each token is also remembered as a secret of the run.
//
// `apps/<pack>/session-known.json` holds the known findings, `{ check, token, key, expires }`.

import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import type { ScopedAnswer, ScopedRequest, ScopedSend } from '../scripts/lib/scoped-client.mjs';
import { rememberSecret } from './run-secrets';

export const SESSION_CHECKS = [
  'logout',
  'password-change',
  'new-id',
  'expiry',
  'cross-origin',
  'oauth-redirect',
  'oauth-state',
] as const;
export type SessionCheck = (typeof SESSION_CHECKS)[number];

export interface SessionRequest extends Omit<ScopedRequest, 'redirect' | 'timeoutMs'> {
  method: string;
  path: string;
}

/** The tokens of one session, by the name the pack gives each. */
export type SessionTokens = Record<string, string>;

/** One thing a session travels in: a bearer token, a session cookie, a refresh cookie. */
export interface SessionToken {
  name: string;
  /** The cookie that carries it. Without one it travels in a header the page's code adds. */
  cookie?: string;
  /** A request that only a live token is answered, with the token in its place. */
  use(token: string): SessionRequest;
  /** Whether the answer to `use` means the token is live. Default: a 2xx. */
  live?(answer: ScopedAnswer): boolean;
  /** The longest it may live, in minutes. */
  maxMinutes: number;
  /** When it ends. Default: the `exp` of a JWT, else the expiry of its cookie. */
  endsAt?(token: string, login: ScopedAnswer): Date | null;
  /**
   * The minutes it may outlive a logout or a password change, for a short-lived token the server
   * keeps no list of. It is accepted only if the token ends within them.
   */
  outlivesBy?: number;
}

export interface SessionLife {
  tokens: readonly SessionToken[];
  /** The login of the account, by default with its own password; `cookies` are the browser's. */
  login(password?: string): SessionRequest;
  /** The tokens a login answered. Throws when it signed nobody in. */
  read(login: ScopedAnswer): SessionTokens;
  /** Log a session out. Null when the application only forgets it in the browser. */
  logout: ((session: SessionTokens) => SessionRequest) | null;
  /** Change the password of the account; resolves once it is changed. */
  changePassword?(session: SessionTokens, next: string, send: ScopedSend): Promise<void>;
  /** A harmless change a page of the application makes with the session's cookies. */
  change?: {
    request(session: SessionTokens): SessionRequest;
    /** Whether the answer means it was made. Default: a 2xx. */
    made?(answer: ScopedAnswer): boolean;
  };
  oauth?: {
    /** The request that starts a sign-in, with this address to come back to. */
    authorize(redirectUri: string): SessionRequest;
    redirectUri: string;
    /** Whether the answer to `authorize` turns the address down. Default: a 4xx. */
    refused?(answer: ScopedAnswer): boolean;
    /** Sign in at the provider up to the way back: what the browser brings to the callback. */
    begin(send: ScopedSend): Promise<{ code: string; state: string; headers?: HeaderMap }>;
    callback(back: { code: string; state: string | null; headers?: HeaderMap }): SessionRequest;
    /** Whether the answer to the callback signed somebody in. */
    signedIn(answer: ScopedAnswer): boolean;
  };
}

type HeaderMap = Record<string, string>;

export interface KnownSession {
  check: SessionCheck;
  token: string;
  key: string;
  expires: string;
}

export type SessionVerdict = 'passed' | 'open' | 'known' | 'expired' | 'fixed' | 'unclear';

export interface SessionFinding {
  check: SessionCheck;
  /** The token, or the part of the sign-in, it is about. */
  token: string;
  verdict: SessionVerdict;
  /** What was seen, in names and statuses. */
  saw: string;
  key?: string;
}

export interface SessionRun {
  send: ScopedSend;
  baseUrl: string;
  life: SessionLife;
  /** Wait for a token to end when that is at most this far away, to see it refused. Default: 0. */
  waitMinutes?: number;
  now?: () => number;
  sleep?: (ms: number) => Promise<unknown>;
}

const OTHER_SITE = 'https://other-site.example';
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const MINUTE = 60_000;
/** How far past its end a token is asked for, so that a clock a little behind does not matter. */
const PAST_END_MS = 2_000;
const ok = ({ status }: ScopedAnswer) => status >= 200 && status < 300;
const invented = () => `invented-${randomBytes(16).toString('hex')}`;

/** The known findings of a pack, checked entry by entry. A missing file is an empty list. */
export function loadKnownSessions(file: string): KnownSession[] {
  if (!existsSync(file)) return [];
  const entries = JSON.parse(readFileSync(file, 'utf8')) as Partial<KnownSession>[];
  if (!Array.isArray(entries)) throw new Error(`${file} must be a list.`);
  const problems = entries.flatMap((entry, index) => [
    ...(['check', 'token', 'key', 'expires'] as const)
      .filter((field) => typeof entry[field] !== 'string' || !entry[field])
      .map((field) => `entry ${index} has no ${field}`),
    ...(entry.check && !SESSION_CHECKS.includes(entry.check)
      ? [`entry ${index} has an unknown check "${entry.check}"`]
      : []),
    ...(entry.expires && !DATE.test(entry.expires)
      ? [`entry ${index} expires is not YYYY-MM-DD`]
      : []),
  ]);
  if (problems.length > 0) throw new Error(`${file}: ${problems.join('; ')}.`);
  return entries as KnownSession[];
}

interface SetCookie {
  value: string;
  sameSite: string | null;
  endsAt: Date | null;
}

/** A cookie an answer sets, or null. */
export function cookieOf(answer: ScopedAnswer, name: string, now = Date.now()): SetCookie | null {
  const line = answer.headers.getSetCookie().find((set) => set.startsWith(`${name}=`));
  if (line === undefined) return null;
  const [pair = '', ...attributes] = line.split(';').map((part) => part.trim());
  const attribute = (wanted: string) =>
    attributes
      .find((part) => part.toLowerCase().startsWith(`${wanted}=`))
      ?.slice(wanted.length + 1);
  const maxAge = attribute('max-age');
  const expires = attribute('expires');
  let endsAt = expires === undefined ? null : new Date(expires);
  if (maxAge !== undefined) endsAt = new Date(now + Number(maxAge) * 1000);
  return {
    value: pair.slice(name.length + 1),
    sameSite: attribute('samesite')?.toLowerCase() ?? null,
    endsAt: endsAt && Number.isNaN(endsAt.getTime()) ? null : endsAt,
  };
}

/** The end a JWT declares, or null for anything else. */
export function jwtEnd(token: string): Date | null {
  const [, payload, signature] = token.split('.');
  if (!payload || signature === undefined) return null;
  try {
    const { exp } = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      exp?: unknown;
    };
    return typeof exp === 'number' ? new Date(exp * 1000) : null;
  } catch {
    return null;
  }
}

/**
 * Whether a browser sends a cookie with a request another site starts. One without `SameSite` counts
 * as sent: not every browser treats it as `Lax`. `Lax` goes only with a page opened by address.
 */
export function crossSiteSends(sameSite: string | null, method: string): boolean {
  if (sameSite === 'strict') return false;
  if (sameSite === 'lax') return method === 'GET';
  return true;
}

/** The requests a session's checks are made of. */
function client({ send, life, now = Date.now }: SessionRun) {
  const ask = ({ method, path, headers, body }: SessionRequest, extra: HeaderMap = {}) =>
    send(method, path, {
      headers: { ...headers, ...extra },
      redirect: false,
      ...(body === undefined ? {} : { body }),
    });
  const open = async (password?: string, extra?: HeaderMap) => {
    const login = await ask(life.login(password), extra);
    const tokens = life.read(login);
    for (const { name } of life.tokens) {
      const value = tokens[name];
      if (!value) throw new Error(`The login answered no "${name}".`);
      rememberSecret(value);
    }
    return { login, tokens };
  };
  const use = async (token: SessionToken, value: string) => {
    const answer = await ask(token.use(value));
    return { live: (token.live ?? ok)(answer), status: answer.status };
  };
  const endOf = (token: SessionToken, value: string, login: ScopedAnswer) =>
    token.endsAt
      ? token.endsAt(value, login)
      : (jwtEnd(value) ??
        (token.cookie ? (cookieOf(login, token.cookie, now())?.endsAt ?? null) : null));
  /** Null when `use` tells a live token from an invented one; else why it does not. */
  const tells = async (token: SessionToken, password?: string) => {
    const { tokens } = await open(password);
    const live = await use(token, tokens[token.name] as string);
    if (!live.live) return `a live token got ${live.status}, so a refusal proves nothing`;
    const fake = await use(token, invented());
    return fake.live ? `an invented token got ${fake.status}, so this asks for no session` : null;
  };
  return { ask, open, use, endOf, tells };
}

type Seen = Omit<SessionFinding, 'check' | 'key'>;

/** After something that should end a session: is each token refused? */
async function refusedAfter(
  run: SessionRun,
  what: string,
  end: (tokens: SessionTokens) => Promise<string | undefined>,
): Promise<Seen[]> {
  const { life, now = Date.now } = run;
  const { open, use, endOf, tells } = client(run);
  const reasons = new Map<string, string | null>();
  for (const token of life.tokens) reasons.set(token.name, await tells(token));
  const { login, tokens } = await open();
  // A password that changed signs the later sessions in; nothing here opens one.
  const how = await end(tokens);
  const seen: Seen[] = [];
  for (const token of life.tokens) {
    const reason = reasons.get(token.name);
    if (reason) {
      seen.push({ token: token.name, verdict: 'unclear', saw: reason });
      continue;
    }
    const value = tokens[token.name] as string;
    const { live, status } = await use(token, value);
    const left = endOf(token, value, login);
    const minutes = left ? (left.getTime() - now()) / MINUTE : Infinity;
    const allowed = token.outlivesBy !== undefined && minutes <= token.outlivesBy;
    const saw = live
      ? `still accepted after ${what}${how ?? ''} (${status})${
          allowed ? `, and ends within the ${token.outlivesBy} minutes the pack allows` : ''
        }`
      : `refused after ${what} (${status})`;
    seen.push({ token: token.name, verdict: live && !allowed ? 'open' : 'passed', saw });
  }
  return seen;
}

/** A token is refused once its session logged out. */
export async function checkLogout(run: SessionRun): Promise<SessionFinding[]> {
  const { ask } = client(run);
  const seen = await refusedAfter(run, 'the logout', async (tokens) => {
    if (run.life.logout === null) return ', which the server is never told of';
    const answer = await ask(run.life.logout(tokens));
    if (answer.status >= 400) throw new Error(`The logout was refused: ${answer.status}.`);
    return undefined;
  });
  return seen.map((one) => ({ check: 'logout', ...one }));
}

/** A token is refused once the password of its account changed, in this session or another. */
export async function checkPasswordChange(
  run: SessionRun,
  next: string,
): Promise<SessionFinding[]> {
  const { changePassword } = run.life;
  if (!changePassword) throw new Error('The pack does not say how its password changes.');
  rememberSecret(next);
  const { open } = client(run);
  // Another session changes it: the stolen token is never the one of who changes the password.
  const other = await open();
  const seen = await refusedAfter(run, 'the password change', async () => {
    await changePassword.call(run.life, other.tokens, next, run.send);
    await open(next);
    return undefined;
  });
  return seen.map((one) => ({ check: 'password-change', ...one }));
}

/** A login gives a token of its own, whatever the browser brought. */
export async function checkNewId(run: SessionRun): Promise<SessionFinding[]> {
  const { life, sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = run;
  const { open, use, tells } = client(run);
  const findings: SessionFinding[] = [];
  for (const token of life.tokens) {
    const note = (verdict: SessionVerdict, saw: string) =>
      findings.push({ check: 'new-id', token: token.name, verdict, saw });
    const reason = await tells(token);
    if (reason) {
      note('unclear', reason);
      continue;
    }
    const first = (await open()).tokens[token.name] as string;
    // Two tokens signed in one second may be equal without being one session.
    await sleep(1_100);
    const planted = invented();
    const bring = (value: string): HeaderMap =>
      token.cookie ? { Cookie: `${token.cookie}=${value}` } : {};
    const second = (await open(undefined, bring(first))).tokens[token.name];
    if (second === first) {
      note('open', 'a second login answers the token of the first');
      continue;
    }
    if (token.cookie) {
      const third = (await open(undefined, bring(planted))).tokens[token.name];
      const { live, status } = await use(token, planted);
      if (third === planted || live) {
        note('open', `a login takes over the cookie the browser brought (${status})`);
        continue;
      }
    }
    note('passed', 'every login answers a new token');
  }
  return findings;
}

/** A token declares an end the pack allows and, when that is near enough to wait for, has one. */
export async function checkExpiry(run: SessionRun): Promise<SessionFinding[]> {
  const { life, waitMinutes = 0, now = Date.now } = run;
  const { sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms)) } = run;
  const { open, use, endOf, tells } = client(run);
  const findings: SessionFinding[] = [];
  for (const token of life.tokens) {
    const note = (verdict: SessionVerdict, saw: string) =>
      findings.push({ check: 'expiry', token: token.name, verdict, saw });
    const { login, tokens } = await open();
    const value = tokens[token.name] as string;
    const end = endOf(token, value, login);
    if (!end) {
      note('open', 'says nowhere when it ends');
      continue;
    }
    const minutes = (end.getTime() - now()) / MINUTE;
    const lasts = `lasts ${Math.round(minutes * 10) / 10} minutes`;
    // A minute of slack, for a clock of the server that differs from this one.
    if (minutes > token.maxMinutes + 1) {
      note('open', `${lasts}, and the pack allows ${token.maxMinutes}`);
      continue;
    }
    if (minutes > waitMinutes) {
      note('passed', `${lasts}, as it declares; its end was not waited for`);
      continue;
    }
    const reason = await tells(token);
    if (reason) {
      note('unclear', reason);
      continue;
    }
    await sleep(Math.max(0, end.getTime() - now()) + PAST_END_MS);
    const { live, status } = await use(token, value);
    if (live) note('open', `still accepted after its end (${status})`);
    else note('passed', `${lasts}, and was refused after its end (${status})`);
  }
  return findings;
}

/** A change another site makes the browser send, with the cookies the browser would add. */
export async function checkCrossOrigin(run: SessionRun): Promise<SessionFinding[]> {
  const { life, baseUrl } = run;
  const { change } = life;
  if (!change) throw new Error('The pack names no change to ask for from another site.');
  const { ask, open } = client(run);
  const { login, tokens } = await open();
  const own = change.request(tokens);
  const made = change.made ?? ok;
  const finding = (verdict: SessionVerdict, saw: string): SessionFinding[] => [
    { check: 'cross-origin', token: 'cookies', verdict, saw },
  ];

  const origin = new URL(baseUrl).origin;
  const control = await ask(own, { Origin: origin, Referer: `${origin}/` });
  if (!made(control))
    return finding(
      'unclear',
      `the application's own request got ${control.status}, so a refusal proves nothing`,
    );

  const cookies = life.tokens.flatMap(({ name, cookie }) => {
    if (!cookie) return [];
    const set = cookieOf(login, cookie);
    return crossSiteSends(set?.sameSite ?? null, own.method)
      ? [`${cookie}=${tokens[name] as string}`]
      : [];
  });
  if (cookies.length === 0)
    return finding('passed', 'the browser sends no cookie of the session from another site');
  // A form of another site sets no header, and sends a body only in a form's own types.
  const type = Object.entries(own.headers ?? {}).find(
    ([name]) => name.toLowerCase() === 'content-type',
  )?.[1];
  const form = type?.startsWith('application/x-www-form-urlencoded') ? type : 'text/plain';
  const answer = await ask(
    { ...own, headers: {} },
    {
      Cookie: cookies.join('; '),
      Origin: OTHER_SITE,
      Referer: `${OTHER_SITE}/`,
      'Sec-Fetch-Site': 'cross-site',
      ...(own.body === undefined ? {} : { 'Content-Type': form }),
    },
  );
  return made(answer)
    ? finding('open', `a change sent from another site was made (${answer.status})`)
    : finding('passed', `a change sent from another site was refused (${answer.status})`);
}

/** The authorization server answers an address it does not know with no way there. */
export async function checkOAuthRedirect(run: SessionRun): Promise<SessionFinding[]> {
  const { oauth } = run.life;
  if (!oauth) throw new Error('The pack declares no OAuth sign-in.');
  const { ask } = client(run);
  const findings: SessionFinding[] = [];
  const refused = oauth.refused ?? (({ status }) => status >= 400 && status < 500);
  const registered = await ask(oauth.authorize(oauth.redirectUri));
  const good = new URL(oauth.redirectUri);
  const tries = {
    'another site': `${OTHER_SITE}${good.pathname}`,
    'a longer host': `${good.protocol}//${good.hostname}.other-site.example${good.pathname}`,
    'another path': `${good.origin}/other-path-of-this-check`,
  };
  for (const [token, address] of Object.entries(tries)) {
    const note = (verdict: SessionVerdict, saw: string) =>
      findings.push({ check: 'oauth-redirect', token, verdict, saw });
    if (refused(registered)) {
      note('unclear', `the registered address got ${registered.status}`);
      continue;
    }
    const answer = await ask(oauth.authorize(address));
    const location = answer.headers.get('location');
    const sent =
      location !== null && new URL(location, answer.url).href.startsWith(new URL(address).href);
    // A sign-in page for the unknown address will send the person there once they sign in.
    if (sent || !refused(answer))
      note('open', `the sign-in goes on for ${token} (${answer.status})`);
    else note('passed', `refused (${answer.status})`);
  }
  return findings;
}

/** A callback signs in only with the `state` its sign-in left with. */
export async function checkOAuthState(run: SessionRun): Promise<SessionFinding[]> {
  const { oauth } = run.life;
  if (!oauth) throw new Error('The pack declares no OAuth sign-in.');
  const { ask } = client(run);
  const back = async (stateOf: (own: string) => string | null) => {
    const begun = await oauth.begin(run.send);
    rememberSecret(begun.code);
    const answer = await ask(oauth.callback({ ...begun, state: stateOf(begun.state) }));
    return { signedIn: oauth.signedIn(answer), status: answer.status };
  };
  const own = await back((state) => state);
  const findings: SessionFinding[] = [];
  const tries: Record<string, () => string | null> = {
    'no state': () => null,
    'an invented state': invented,
  };
  for (const [token, stateOf] of Object.entries(tries)) {
    const note = (verdict: SessionVerdict, saw: string) =>
      findings.push({ check: 'oauth-state', token, verdict, saw });
    if (!own.signedIn) {
      note('unclear', `a whole sign-in got ${own.status}, so a refusal proves nothing`);
      continue;
    }
    const { signedIn, status } = await back(stateOf);
    if (signedIn) note('open', `signed in with ${token} (${status})`);
    else note('passed', `refused (${status})`);
  }
  return findings;
}

/** Hold the findings of some checks against the pack's known ones. */
export function judgeSessions(
  findings: readonly SessionFinding[],
  known: readonly KnownSession[],
  today = new Date().toISOString().slice(0, 10),
): SessionFinding[] {
  return findings.map((finding) => {
    const entry = known.find(
      ({ check, token }) => check === finding.check && token === finding.token,
    );
    if (!entry || finding.verdict === 'unclear') return finding;
    let verdict: SessionVerdict = 'fixed';
    if (finding.verdict === 'open') verdict = entry.expires >= today ? 'known' : 'expired';
    return { ...finding, verdict, key: entry.key };
  });
}

const MEANING: Partial<Record<SessionVerdict, string>> = {
  open: '',
  expired: 'its entry in session-known.json has expired',
  fixed: 'take its entry out of session-known.json',
  unclear: 'this proves nothing',
};

/** The findings that fail, one line each, or null. */
export function sessionReport(findings: readonly SessionFinding[]): string | null {
  const lines = findings.flatMap(({ check, token, verdict, saw, key }) => {
    const meaning = MEANING[verdict];
    if (meaning === undefined) return [];
    const why = [meaning, key].filter(Boolean).join(', ');
    // No colon after the name: the redaction would take what follows `token:` for its value.
    return [`${check} (${token}) ${saw}${why ? ` (${why})` : ''}.`];
  });
  return lines.length > 0 ? lines.join('\n') : null;
}
