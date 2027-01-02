// The start-up race sweep (GATE-33): a page that works while every file comes quickly can break when
// one of them comes late. For one route, each file of the application's own origin that the page
// loads is delayed in turn, in a context of its own so nothing comes from the cache, and what the
// page health guard finds then, and did not find with no delay, is reported with the file's name.
//
// A file is told by its path: a query may change on every visit. The document itself is never
// delayed, since nothing of the page runs before it. The files most likely to race come first
// (data and settings, then scripts and styles, then the rest), so a sweep that reaches its time
// limit has tried them; it names those it did not try.

import type { Page, Request } from '@playwright/test';
import { pageReady } from '../scripts/lib/page-reading.mjs';
import { watchPageHealth, type HealthProblem } from './page-health';

export interface RaceOptions {
  /** A page of a new context, before its first navigation. Called once per visit. */
  open(): Promise<Page>;
  route: string;
  baseUrl: string;
  /** How long a file is held. */
  delayMs: number;
  /** No visit starts after this long. */
  limitMs: number;
  now?: () => number;
}

export interface Race {
  file: string;
  problems: HealthProblem[];
}

export interface RaceResult {
  /** What the page shows with no delay: it is no race, and is left out of every other visit. */
  always: HealthProblem[];
  races: Race[];
  /** The files delayed, in order. */
  tried: string[];
  /** Files a later visit did not ask for, so nothing was delayed. */
  not_asked: string[];
  /** Files the time limit left out. */
  not_tried: string[];
}

const FIRST = ['fetch', 'xhr', 'script', 'stylesheet'];
const rank = (type: string) => (FIRST.includes(type) ? FIRST.indexOf(type) : FIRST.length);

/** The path of a request the sweep can delay, or null: a read of the origin that is no document. */
function fileOf(request: Request, origin: string): string | null {
  if (request.method() !== 'GET' || request.resourceType() === 'document') return null;
  const url = new URL(request.url());
  return url.origin === origin ? url.pathname : null;
}

const same = (a: HealthProblem, b: HealthProblem) => a.kind === b.kind && a.detail === b.detail;

export async function findStartupRaces(options: RaceOptions): Promise<RaceResult> {
  const { open, route, baseUrl, delayMs, limitMs, now = Date.now } = options;
  const { origin } = new URL(baseUrl);
  const start = now();

  /** Visit the route with `late` held, and return what the guard found and the files asked for. */
  async function visit(late: string | null) {
    const page = await open();
    const guard = watchPageHealth(page);
    const files = new Map<string, string>();
    const held: Promise<void>[] = [];
    page.on('request', (request) => {
      const file = fileOf(request, origin);
      if (file && !files.has(file)) files.set(file, request.resourceType());
    });
    if (late !== null)
      await page.route(
        (url) => url.origin === origin && url.pathname === late,
        async (handler, request) => {
          if (fileOf(request, origin) === late) {
            const wait = new Promise<void>((resolve) => setTimeout(resolve, delayMs));
            held.push(wait);
            await wait;
          }
          // To the routes of the context, which hold the run's write guard. A page that left
          // meanwhile has nothing to answer.
          await handler.fallback().catch(() => undefined);
        },
      );
    await page.goto(new URL(route, baseUrl).href);
    await pageReady(page);
    // A file asked for late is held after the page seemed ready.
    for (let waited = 0; waited < held.length;) {
      waited = held.length;
      await Promise.all(held);
      await pageReady(page);
    }
    const problems = await guard.problems();
    await page.close();
    return { problems, files, held: held.length };
  }

  const first = await visit(null);
  const files = [...first.files].sort(([, a], [, b]) => rank(a) - rank(b)).map(([file]) => file);
  const result: RaceResult = {
    always: first.problems,
    races: [],
    tried: [],
    not_asked: [],
    not_tried: [],
  };
  for (const file of files) {
    if (now() - start >= limitMs) {
      result.not_tried.push(file);
      continue;
    }
    const { problems, held } = await visit(file);
    if (held === 0) {
      result.not_asked.push(file);
      continue;
    }
    result.tried.push(file);
    const own = problems.filter((problem) => !first.problems.some((other) => same(problem, other)));
    if (own.length > 0) result.races.push({ file, problems: own });
  }
  return result;
}
