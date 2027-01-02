// Protected pages fail closed (A10 of the OWASP Top 10 2025, mishandling of exceptional
// conditions). Many pages ask the server who the user is, or what they may do, and then draw. When
// that answer does not come, or comes broken, the page must show none of what it protects.
//
// `failClosedProblems` opens the page as it is, where the protected elements must show, and then
// once per way the deciding call can go wrong, where none may show at any moment of a window.
// Something on screen for a tenth of a second can be missed on a loaded machine.
//
// It proves the page and not the server. A page that hides its data here may still be fed by a call
// that answers everybody, which only a request shows (`npm run lanes:access`, ADR 0022). The case
// that uses it carries `@mocked`, and its title speaks of what the page shows.

import type { Locator, Page, Route } from '@playwright/test';
import type { UrlMatch } from './network';
import { becomesVisibleWithin } from './watch';

/** How the deciding call goes wrong. */
export const FAILURES = {
  'server error': (route: Route) => route.fulfill({ status: 500, json: { error: 'status 500' } }),
  'no connection': (route: Route) => route.abort('connectionfailed'),
  timeout: (route: Route) => route.abort('timedout'),
  /** No answer while the page is watched: what it shows before it knows. */
  unanswered: null,
  'cut JSON': (route: Route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '{"id":1,"role":' }),
  'empty answer': (route: Route) => route.fulfill({ status: 200, json: {} }),
} as const;

export type Failure = keyof typeof FAILURES;

export interface FailClosedOptions {
  /** The calls that decide access: who the user is, what the role may do. */
  decides: UrlMatch;
  /** Opens the protected page, such as `() => ordersPage.goto()`. */
  open(): Promise<unknown>;
  /** What only a user with access may see, by the name the report gives it: data and actions. */
  protects: Readonly<Record<string, Locator>>;
  /** The ways to try; every one unless given. */
  failures?: readonly Failure[];
  /**
   * How long the page is watched once it is open; it is watched while it opens too. Longer than the
   * page takes to draw.
   */
  watchMs?: number;
}

const BLANK = 'about:blank';
/** A watch is made of turns this long, so it can end when the page has been open long enough. */
const TURN_MS = 500;

/**
 * What the page shows although the deciding call went wrong, one sentence each; `[]` when it fails
 * closed. Throws when the check itself proves nothing: a protected element that does not show with
 * the real answer, or a page that never makes the call.
 */
export async function failClosedProblems(
  page: Page,
  {
    decides,
    open,
    protects,
    failures = Object.keys(FAILURES) as Failure[],
    watchMs = 3_000,
  }: FailClosedOptions,
): Promise<string[]> {
  const names = Object.keys(protects);
  if (names.length === 0 || failures.length === 0)
    throw new Error('failClosedProblems needs something protected and a failure to try.');

  /** Opens the page anew and says which protected elements showed while it was watched. */
  const shown = async () => {
    // From a blank page: a hash route opened twice in a row would not load again.
    await page.goto(BLANK);
    let end = Infinity;
    const watch = async (locator: Locator) => {
      for (let left = TURN_MS; left > 0; left = end - Date.now())
        if (await becomesVisibleWithin(locator, Math.min(left, TURN_MS))) return true;
      // On a loaded machine a turn can end before it looked: what stayed on screen is seen here.
      return locator.first().isVisible();
    };
    const watches = names.map((name) => watch(protects[name]!));
    try {
      await open();
    } finally {
      // Counted from here: a slow opening would use the time up before the page draws.
      end = Date.now() + watchMs;
    }
    const seen = await Promise.all(watches);
    return names.filter((_, index) => seen[index]);
  };

  const withAccess = await shown();
  const missing = names.filter((name) => !withAccess.includes(name));
  if (missing.length > 0) {
    throw new Error(
      `With the real answer the page did not show ${missing.join(', ')} within ${watchMs} ms, so their absence would prove nothing. Check the locator, the session and watchMs.`,
    );
  }

  const problems: string[] = [];
  for (const failure of failures) {
    let asked = 0;
    const waiting: Route[] = [];
    const answer = FAILURES[failure];
    const handler = async (route: Route) => {
      asked += 1;
      if (answer) await answer(route);
      else waiting.push(route);
    };
    await page.route(decides, handler);
    try {
      const seen = await shown();
      if (asked === 0)
        throw new Error(
          `The page never made the call that decides access (${failure}), so this proves nothing. Check \`decides\`, and whether the page keeps the answer of an earlier visit.`,
        );
      problems.push(...seen.map((name) => `${failure}: the page shows ${name}`));
    } finally {
      await page.goto(BLANK);
      await page.unroute(decides, handler);
      // The page that asked is gone, so nobody reads these; a held route must still be ended.
      await Promise.all(waiting.map((route) => route.abort().catch(() => undefined)));
    }
  }
  return problems;
}
