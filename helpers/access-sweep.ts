// The authorization sweep (GATE-20): every route and API call of a pack's app maps, asked for with
// every role and without a session, against the access its reviewed table expects
// (apps/<pack>/access.json, scripts/lib/access-table.mjs).
//
// A call is asked for directly, through the client of the pack's security scope (ADR 0022), so the
// answer is the server's and not what the page makes of it. A route is opened in a browser as each
// role, and where it ends says whether the visitor got in. An answer that proves nothing, such as a
// 500, fails: it is never taken for a refusal.
//
// The plan is read while Playwright collects the tests, so it never throws: a broken table or a call
// without a row comes back as a problem, which the spec turns into a failing test.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Page } from '@playwright/test';
import { routeOf } from './accessibility';
import type { SignedIn } from './actors';
import { readTree, untilSteady } from './a11y-sweep';
import { loadAppPack } from './app-pack';
import { ANONYMOUS_ACTOR, loadRuntime, REPO_ROOT } from './config';
import {
  ACCESS_FILE,
  addressOf,
  coverage,
  expected,
  judge,
  outcomeOf,
  tableProblems,
  type AccessMap,
  type AccessTable,
  type CallRow,
  type Outcome,
  type RouteRow,
  type Verdict,
} from '../scripts/lib/access-table.mjs';
import type { ScopedAnswer, ScopedSend } from '../scripts/lib/scoped-client.mjs';
import { untrustedHeaders, type UntrustedHeader } from '../scripts/lib/untrusted-headers.mjs';
import { isWrite } from '../scripts/lib/write-policy.mjs';

export interface AccessPlan {
  roles: string[];
  calls: { row: CallRow; address: string | null }[];
  routes: RouteRow[];
  headers: UntrustedHeader[];
  loginPath: string;
  /** Where the application sends whoever it refuses, besides the login. */
  refusedAt: string[];
  /** Why the sweep cannot be planned in full; each one should fail the lane. */
  problems: string[];
}

/** One request, or one opened route, and what it says. Never the answer's text. */
export interface AccessFinding {
  asked: string;
  as: string;
  /** The HTTP status, or the route where the visitor ended. */
  answer: number | string;
  outcome: Outcome | 'unclear';
  verdict: Verdict;
  key?: string;
}

const APP_MAP = /^app-map(\.[a-z][a-z0-9-]*)?\.json$/;
const readJson = (file: string): unknown => JSON.parse(readFileSync(file, 'utf8'));

/** The sweep of a pack, from its table, its app maps and its app.json. */
export function accessPlan(pack: string, root = REPO_ROOT): AccessPlan {
  const plan: AccessPlan = {
    roles: [],
    calls: [],
    routes: [],
    headers: [],
    loginPath: '',
    refusedAt: [],
    problems: [],
  };
  const dir = join(root, 'apps', pack);
  try {
    const app = loadAppPack(dir);
    plan.headers = untrustedHeaders(app.untrusted_headers);
    plan.loginPath = app.login_path ?? '';
    plan.refusedAt = app.access_refused_at ?? [];
    const table = readJson(join(dir, ACCESS_FILE)) as AccessTable;
    plan.problems = tableProblems(table, Object.keys(loadRuntime(pack, process.env, root).actors));
    if (plan.problems.length > 0) return plan;
    const docs = join(dir, 'docs');
    const maps = (existsSync(docs) ? readdirSync(docs) : [])
      .filter((file) => APP_MAP.test(file))
      .sort()
      .map((file) => readJson(join(docs, file)) as AccessMap);
    const { missing, gone } = coverage(table, maps);
    plan.problems = [
      ...missing.map((name) => `${name} is in the app maps and has no row in ${ACCESS_FILE}`),
      ...gone.map((name) => `${name} has a row in ${ACCESS_FILE} and no app map mentions it`),
    ];
    plan.roles = table.roles;
    plan.routes = table.routes ?? [];
    plan.calls = (table.calls ?? []).map((row) => ({ row, address: addressOf(table, row, maps) }));
  } catch (error) {
    plan.problems.push((error as Error).message);
  }
  return plan;
}

/** The headers a session sends to an address: the API client's, and the cookies of its path. */
export function sessionHeaders(session: SignedIn | null, address: URL): Record<string, string> {
  if (!session) return {};
  const cookies = session.storageState.cookies.filter(({ domain, path }) => {
    const host = domain.replace(/^\./, '');
    const here = address.hostname === host || address.hostname.endsWith(`.${host}`);
    return here && `${address.pathname}/`.startsWith(path.endsWith('/') ? path : `${path}/`);
  });
  return {
    ...session.apiHeaders,
    ...(cookies.length > 0
      ? { Cookie: cookies.map(({ name, value }) => `${name}=${value}`).join('; ') }
      : {}),
  };
}

export interface CallSweep {
  send: ScopedSend;
  /** Sends the headers a server must not trust: a kind of check of its own in the scope. */
  sendUntrusted: ScopedSend;
  baseUrl: string;
  plan: Pick<AccessPlan, 'roles' | 'headers' | 'loginPath'>;
  /** The session of a role; null for the anonymous visitor. */
  sessionOf(role: string): Promise<SignedIn | null>;
  /** The session of another account of the role. */
  otherOf(role: string): Promise<SignedIn>;
  /** The address of an object that the role's account owns, or null when the pack names none. */
  ownedBy(role: string, row: CallRow): Promise<string | null>;
  today?: string;
}

/**
 * Ask for one call as every role, as a visitor, as another account of a role (`others`) and, where a
 * visitor is refused, as a visitor with each header the server must not trust.
 */
export async function sweepCall(
  { row, address }: AccessPlan['calls'][number],
  { send, sendUntrusted, baseUrl, plan, sessionOf, otherOf, ownedBy, today }: CallSweep,
): Promise<AccessFinding[]> {
  const [method = 'GET'] = row.call.split(' ');
  const writes = isWrite(method);
  const findings: AccessFinding[] = [];
  const who = [...plan.roles, ANONYMOUS_ACTOR];
  const entering = who.filter((role) => expected(row, role) === 'allowed');
  // A write by somebody who gets in would change data, and proves nothing the cases do not.
  const asking = writes ? who.filter((role) => !entering.includes(role)) : who;
  if (writes && row.body === undefined) return findings;

  const addressFor = async (role: string) =>
    (role === ANONYMOUS_ACTOR ? null : await ownedBy(role, row)) ?? address;
  const ask = async (target: string, session: SignedIn | null, extra?: Record<string, string>) => {
    const url = new URL(target, `${baseUrl}/`);
    const headers = {
      Accept: 'application/json, */*',
      ...(writes ? { 'Content-Type': 'application/json' } : {}),
      ...sessionHeaders(session, url),
      ...extra,
    };
    return (extra ? sendUntrusted : send)(method, url.href, {
      headers,
      redirect: false,
      ...(writes ? { body: JSON.stringify(row.body) } : {}),
    });
  };
  const read = ({ status, headers }: ScopedAnswer, hides: boolean) =>
    outcomeOf(
      { status, location: headers.get('location') },
      { loginPath: plan.loginPath, hides, row },
    );
  const note = (as: string, role: string, answer: ScopedAnswer, outcome: Outcome | 'unclear') =>
    findings.push({
      asked: row.call,
      as,
      answer: answer.status,
      outcome,
      ...judge(row, role, outcome, today),
    });

  // Who gets in goes first: what they are answered tells a hidden object from a missing one.
  let granted = null as { answer: ScopedAnswer; address: string } | null;
  const ordered = [
    ...asking.filter((role) => entering.includes(role)),
    ...asking.filter((role) => !entering.includes(role)),
  ];
  for (const role of ordered) {
    const target: string | null = entering.includes(role)
      ? await addressFor(role)
      : (granted?.address ?? (await addressFor(plan.roles[0] ?? ANONYMOUS_ACTOR)));
    if (target === null)
      throw new Error(
        `${row.call}: no address to ask for. Give the row an example, or an owned object in the spec.`,
      );
    const answer = await ask(target, await sessionOf(role));
    const outcome = read(answer, granted !== null);
    if (outcome === 'allowed' && entering.includes(role)) granted ??= { answer, address: target };
    note(role, role, answer, outcome);
  }

  if (row.others !== undefined && !writes)
    for (const role of entering.filter((name) => name !== ANONYMOUS_ACTOR)) {
      const target = await ownedBy(role, row);
      if (target === null)
        throw new Error(`${row.call}: the row has others, and the spec names no object it owns.`);
      const answer = await ask(target, await otherOf(role));
      note(`another ${role}`, 'others', answer, read(answer, granted !== null));
    }

  const visitor = findings.find(({ as }) => as === ANONYMOUS_ACTOR);
  if (visitor?.outcome === 'refused' && granted) {
    const { pathname, search } = new URL(granted.address, `${baseUrl}/`);
    const typeOf = (answer: ScopedAnswer) => answer.headers.get('content-type')?.split(';')[0];
    let front = null as ScopedAnswer | null;
    for (const { name, value, rewrites } of plan.headers) {
      const sent = { [name]: value.replace('{path}', `${pathname}${search}`) };
      const answer = await ask(rewrites ? '/' : granted.address, null, sent);
      let outcome = read(answer, true);
      if (rewrites && outcome !== 'refused') {
        // The front page answers everybody; only the protected answer in its place is a way in.
        front ??= await ask('/', null);
        const sameKind =
          typeOf(answer) === typeOf(granted.answer) && typeOf(answer) !== typeOf(front);
        const served = answer.text === granted.answer.text && answer.text !== front.text;
        outcome = outcome === 'allowed' && (served || sameKind) ? 'allowed' : 'refused';
      }
      note(`${ANONYMOUS_ACTOR} with ${name}`, ANONYMOUS_ACTOR, answer, outcome);
    }
  }
  return findings;
}

const plain = (route: string) => route.replace(/\/+$/, '') || '/';

/** Open a route and say where the visitor ended: on it, where it refuses, or somewhere else. */
export async function sweepRoute(
  page: Page,
  row: RouteRow,
  role: string,
  { loginPath, refusedAt }: Pick<AccessPlan, 'loginPath' | 'refusedAt'>,
  today?: string,
): Promise<AccessFinding> {
  await page.goto(row.route);
  await untilSteady(async () => `${page.url()}\n${await readTree(page)}`, row.route);
  const ended = plain(routeOf(page.url()));
  const gotIn = [row.route, ...(row.lands ? [row.lands] : [])].map(plain);
  let outcome: AccessFinding['outcome'] = 'unclear';
  if (gotIn.includes(ended)) outcome = 'allowed';
  else if ([loginPath, ...refusedAt].filter(Boolean).map(plain).includes(ended))
    outcome = 'refused';
  return {
    asked: row.route,
    as: role,
    answer: ended,
    outcome,
    ...judge(row, role, outcome, today),
  };
}

const MEANING: Partial<Record<Verdict, string>> = {
  open: 'gets in and should not',
  expired: 'gets in and should not, and the exception of the row has expired',
  fixed: 'is refused now: take the exception out of the row',
  closed: 'should get in and does not',
  unclear: 'got an answer that proves nothing',
};

/** The findings that fail the sweep, one line each, or null. */
export function accessReport(findings: readonly AccessFinding[]): string | null {
  const lines = findings.flatMap(({ asked, as, answer, verdict, key }) => {
    const meaning = MEANING[verdict];
    return meaning ? [`${asked}: ${as} ${meaning} (${answer}${key ? `, ${key}` : ''}).`] : [];
  });
  return lines.length > 0 ? lines.join('\n') : null;
}
