// An actor whose session is invented (CORE-30), so the pages behind a login a person has to complete
// also run where nobody can sign in. The browser state is data of the pack,
// `apps/<pack>/simulated-sessions.json`; its provider gives the answers of the API (`simulate`).
//
//   {
//     "customer": {
//       "path": "/account",                          a page only a signed-in user reaches
//       "cookies": { "signed_in": "1" },
//       "localStorage": { "token": { "jwt": { "sub": "invented-1" } } },
//       "sessionStorage": { "tab": "home" },
//       "site_data": ["/assets/i18n/*"]              data files the site itself serves
//     }
//   }
//
// A value is a text, or `{ "jwt": <claims> }`: a token built when the run starts, unsigned and good
// for a day, so no token-shaped text is kept in the repository.
//
// Everything the page asks for as data is answered by the pack or fails the case. The site serves
// its own documents, scripts, styles, images and fonts, and what `site_data` names.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { APIRequestContext, BrowserContext, Request } from '@playwright/test';
import { pathPattern, READ_METHODS } from '../scripts/lib/write-policy.mjs';
import type { SignedIn } from './actors';
import { HeldRequests, type Answer } from './held-requests';

export const SIMULATED_FILE = 'simulated-sessions.json';

type StateValue = string | { jwt: Record<string, unknown> };

export interface SimulatedState {
  path: string;
  cookies?: Record<string, StateValue>;
  localStorage?: Record<string, StateValue>;
  sessionStorage?: Record<string, StateValue>;
  site_data?: string[];
}

/** One answer of the invented API. The first that matches a request gives it. */
export interface SimulatedAnswer {
  /** Default: GET, or POST when `operation` is given. */
  method?: string;
  /** The path of the address, on any host; `*` stands for one whole segment. */
  path: string;
  /** The GraphQL operation the request names, for an API with one address. */
  operation?: string;
  /** Default: 200. */
  status?: number;
  /** The body, or what makes it from the request. */
  json: unknown | ((request: Request) => unknown);
}

const KEYS = ['path', 'cookies', 'localStorage', 'sessionStorage', 'site_data'];
const STORES = ['cookies', 'localStorage', 'sessionStorage'] as const;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

const isStateValue = (value: unknown) =>
  typeof value === 'string' ||
  (isRecord(value) && Object.keys(value).length === 1 && isRecord(value.jwt));

/** What is wrong with one role's entry, one sentence each. */
export function simulatedStateProblems(role: string, entry: unknown): string[] {
  if (!isRecord(entry)) return [`${role} must be an object with a path`];
  const problems = Object.keys(entry)
    .filter((key) => !KEYS.includes(key))
    .map((key) => `${role} has "${key}", which is not one of ${KEYS.join(', ')}`);
  if (typeof entry.path !== 'string' || !entry.path.startsWith('/'))
    problems.push(`${role}.path must be a route only a signed-in user reaches, starting with /`);
  for (const store of STORES) {
    const items = entry[store] ?? {};
    if (!isRecord(items)) problems.push(`${role}.${store} must map names to values`);
    else
      for (const [name, value] of Object.entries(items))
        if (!isStateValue(value))
          problems.push(`${role}.${store}.${name} must be a text or { "jwt": { claims } }`);
  }
  if (STORES.every((store) => Object.keys(isRecord(entry[store]) ? entry[store] : {}).length === 0))
    problems.push(`${role} has no state: give it cookies, localStorage or sessionStorage`);
  const data = entry.site_data ?? [];
  const isPath = (path: unknown) =>
    typeof path === 'string' && /^\/[^\s?#]*$/.test(path) && /[^/*]/.test(path);
  if (!Array.isArray(data) || !data.every(isPath))
    problems.push(`${role}.site_data must list paths, each with at least one named segment`);
  return problems;
}

/** The invented state of a role; throws with what is missing or wrong. */
export function loadSimulatedState(packDir: string, role: string): SimulatedState {
  const file = join(packDir, SIMULATED_FILE);
  const entry = existsSync(file)
    ? (JSON.parse(readFileSync(file, 'utf8')) as Record<string, unknown>)[role]
    : undefined;
  if (entry === undefined)
    throw new Error(`Actor "${role}" has a simulated session, but ${file} does not describe it.`);
  const problems = simulatedStateProblems(role, entry);
  if (problems.length > 0) throw new Error(`${file}: ${problems.join('; ')}.`);
  return entry as SimulatedState;
}

const DAY_S = 24 * 60 * 60;
const encode = (part: object) => Buffer.from(JSON.stringify(part)).toString('base64url');

function textOf(value: StateValue, now: number): string {
  if (typeof value === 'string') return value;
  const issued = Math.floor(now / 1000);
  const claims = { iat: issued, exp: issued + DAY_S, ...value.jwt };
  return `${encode({ alg: 'none', typ: 'JWT' })}.${encode(claims)}.${encode({ simulated: true })}`;
}

/** The state as a session a context opens with. */
export function simulatedSession(
  state: SimulatedState,
  baseUrl: string,
  now = Date.now(),
): SignedIn {
  const { origin, hostname, protocol } = new URL(baseUrl);
  const items = (store: Record<string, StateValue> = {}) =>
    Object.entries(store).map(([name, value]) => ({ name, value: textOf(value, now) }));
  return {
    storageState: {
      cookies: items(state.cookies).map((cookie) => ({
        ...cookie,
        domain: hostname,
        path: '/',
        expires: -1,
        httpOnly: false,
        secure: protocol === 'https:',
        sameSite: 'Lax',
      })),
      origins: [{ origin, localStorage: items(state.localStorage) }],
    },
    sessionStorage: [
      {
        origin,
        items: Object.fromEntries(
          items(state.sessionStorage).map(({ name, value }) => [name, value]),
        ),
      },
    ],
  };
}

/** What a site serves to anybody; a page asks for everything else as data. */
const SITE_TYPES = new Set([
  'document',
  'stylesheet',
  'script',
  'image',
  'font',
  'media',
  'manifest',
  'texttrack',
]);

function matches(answer: SimulatedAnswer, request: Request): boolean {
  const method = answer.method ?? (answer.operation === undefined ? 'GET' : 'POST');
  if (method.toUpperCase() !== request.method()) return false;
  if (!new RegExp(pathPattern(answer.path)).test(new URL(request.url()).pathname)) return false;
  if (answer.operation === undefined) return true;
  try {
    return (
      (request.postDataJSON() as { operationName?: string })?.operationName === answer.operation
    );
  } catch {
    return false;
  }
}

/** The requests of one simulated context: answered by the pack, or stopped and reported. */
export function simulatedRequests(options: {
  role: string;
  pack: string;
  baseUrl: string;
  state: SimulatedState;
  answers: readonly SimulatedAnswer[];
}): HeldRequests {
  const { role, pack, baseUrl, state, answers } = options;
  const { origin } = new URL(baseUrl);
  const siteData = (state.site_data ?? []).map((path) => new RegExp(pathPattern(path)));
  return new HeldRequests({
    label: `Simulated session of "${role}"`,
    advice:
      `Add the answer to \`simulate\` in apps/${pack}/fixtures.ts, mock it in the case, or name a ` +
      `data file the site itself serves in site_data of apps/${pack}/${SIMULATED_FILE}.`,
    holds(request) {
      const reads = READ_METHODS.has(request.method());
      if (reads && SITE_TYPES.has(request.resourceType())) return false;
      const url = new URL(request.url());
      return !(reads && url.origin === origin && siteData.some((path) => path.test(url.pathname)));
    },
    async answer(request): Promise<Answer | null> {
      const found = answers.find((answer) => matches(answer, request));
      if (!found) return null;
      const make = found.json;
      const json: unknown =
        typeof make === 'function' ? await (make as (r: Request) => unknown)(request) : make;
      return { status: found.status ?? 200, json };
    },
  });
}

/** Hold a whole context and its API client: data requests, sockets and calls made from the test. */
export async function simulateContext(
  held: HeldRequests,
  context: BrowserContext,
  api: APIRequestContext,
): Promise<void> {
  await held.install(context);
  // A socket the pack mocks on the page itself comes first; any other never connects.
  await context.routeWebSocket(/.*/, async (socket) => {
    held.note('WebSocket', socket.url());
    await socket.close();
  });
  held.refuseApi(context.request);
  held.refuseApi(api);
}

/**
 * Why a simulated session cannot show the application, or null: the server itself sends the visitor
 * of a signed-in page to the login, so it checks the session and no mock can stand in for it.
 */
export function redirectProblem(options: {
  role: string;
  path: string;
  asked: string;
  answeredAt: string;
  status: number;
}): string | null {
  const { role, path, asked, answeredAt, status } = options;
  const at = new URL(answeredAt);
  const from = new URL(asked);
  const [asks, gets] = [from, at].map(({ pathname }) => pathname.replace(/\/+$/, '')) as [
    string,
    string,
  ];
  // A trailing slash or a language prefix still shows the page that was asked for.
  const kept = at.origin === from.origin && (gets === asks || (asks !== '' && gets.endsWith(asks)));
  const refused = status === 401 || status === 403;
  if (kept && !refused) return null;
  return (
    `Actor "${role}" has a simulated session, but the server ` +
    (refused
      ? `answers ${status} for ${path}`
      : `sends ${path} to ${at.origin === from.origin ? at.pathname : at.origin}`) +
    ' whatever the browser holds, so it checks the session itself. Such an application cannot be ' +
    'simulated: use the login form, a saved session or a test account.'
  );
}
