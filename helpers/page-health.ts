// Page health guard: what goes wrong on a page without failing the step that caused it. It watches
// a page for the whole test and reports, at the end:
//   console-error    a console message of type error, with the fields of any error object it logged
//   uncaught-error   an exception no page script caught
//   failed-request   a same-origin request that failed at the network level or answered 5xx, and a
//                    static file of the application that answered 4xx (`isStaticFile` says which
//                    requests are files; a refused API call is not one, since a case may expect it)
//   broken-image     an <img> that finished loading without an image
// A violation of a report-only Content Security Policy blocks nothing, so it is noted in the report
// and fails no test (`reportOnlyPolicy`); one of an enforced policy is a console-error.
// The core fixtures attach a guard to every page they open; a test opts out with a reason.

import type { Page } from '@playwright/test';

export type HealthProblemKind =
  'console-error' | 'uncaught-error' | 'failed-request' | 'broken-image';

export interface HealthProblem {
  kind: HealthProblemKind;
  detail: string;
}

export interface PageHealthOptions {
  /** A reason to switch the guard off for this test; an empty reason is refused. */
  off?: string;
  /** Console errors that are expected (text or pattern), such as a known third-party warning. */
  allowConsole?: readonly (string | RegExp)[];
  /**
   * Same-origin URLs whose failure is expected, such as a probe of a missing route. A static file
   * excused here is excused in the console lines the browser adds about it too.
   */
  allowRequests?: readonly (string | RegExp)[];
  /**
   * Uncaught errors that are expected, each with the reason: a third party's widget that throws in
   * its own frame. What it excused is noted in the report with that reason.
   */
  allowErrors?: readonly AllowedError[];
}

/**
 * An uncaught error a case expects. The message is all that is matched: it does not say which script
 * threw, so an error of the application with the same message is excused too, and `match` should hold
 * words only the third party writes. WebKit puts the error's name before the message of a promise
 * rejected with nobody to catch it (`Error: <message>`), so a pattern is not anchored at its start.
 */
export interface AllowedError {
  /** Text the message holds, or a pattern it matches. */
  match: string | RegExp;
  /** Why the error is not the application's; an empty reason is refused. */
  reason: string;
}

const matchesOne = (text: string, entry: string | RegExp) =>
  typeof entry === 'string' ? text.includes(entry) : text.search(entry) !== -1;

const matches = (text: string, allowed: readonly (string | RegExp)[] = []) =>
  allowed.some((entry) => matchesOne(text, entry));

function sameOrigin(url: string, pageUrl: string): boolean {
  try {
    return new URL(url).origin === new URL(pageUrl).origin;
  } catch {
    return false;
  }
}

/** Requests the page's markup, styles or module graph makes for a file, by the browser's type. */
const FILE_TYPES = new Set([
  'stylesheet',
  'script',
  'font',
  'image',
  'media',
  'texttrack',
  'manifest',
]);
/** File names a page is built from. Exports (csv, pdf, xml, txt) are left out: APIs produce them. */
const FILE_NAME =
  /\.(?:css|m?js|json|webmanifest|wasm|html|woff2?|ttf|otf|eot|svg|png|jpe?g|gif|webp|avif|ico|mp4|webm|mp3|ogg|wav|vtt)$/i;

/**
 * Whether a request asks for a static file of the application rather than calling its API. The
 * browser's request type says so for a stylesheet, a script, a font, an image or media. A script's
 * own `fetch` or XHR has the same type for a file and for an API call, so there the URL decides: a
 * GET whose path ends in the name of a file a page is built from (`/i18n/en.json`) is a file, and
 * any other (`/api/products/9`, a POST to `/orders.json`) is a call. A document is never one: a case
 * may open a route that does not exist.
 *
 * The URL cannot tell everything. An API whose routes end in `.json` is read as files, so a refusal
 * a case expects there needs `allowRequests`; a file served without an extension is read as a call,
 * so its 404 is not reported; and a missing file the server answers with 200 and its home page looks
 * like any other answer.
 */
export function isStaticFile(request: { type: string; method: string; url: string }): boolean {
  if (FILE_TYPES.has(request.type)) return true;
  if (request.type === 'document' || request.method !== 'GET') return false;
  try {
    return FILE_NAME.test(new URL(request.url).pathname);
  } catch {
    return false;
  }
}

/**
 * The file a browser's own console line says it refused or could not load, or null. The line follows
 * from the answer the request checks judge: a missing stylesheet answered as HTML is refused for its
 * MIME type, a missing font is a failed download. Chromium names no file in "Failed to load
 * resource", which is left out altogether.
 */
export function refusedFile(text: string): string | null {
  const patterns = [
    // Chromium
    /^Refused to (?:apply style|execute script) from '([^']+)' because its MIME type/,
    // Firefox
    /^\[JavaScript Error: "(?:The resource|Loading module|Loading Worker) from “([^”]+)” was blocked .*MIME type/,
    /^\[JavaScript Error: "downloadable font: download failed .* source: (\S+)"/,
    // WebKit
    /^Refused to execute (\S+) as script because .*MIME type/,
  ];
  for (const pattern of patterns) {
    const url = pattern.exec(text)?.[1];
    if (url) return url;
  }
  return null;
}

/**
 * Whether a console line is the browser's word on a report-only Content Security Policy, which
 * blocks nothing. Chromium has a line of its own for a frame or a form (an error until 160,
 * information from 161) and a plain message for the rest, which is not noted; Firefox and WebKit log an error for every directive. Chromium and WebKit also complain about the
 * policy itself (a directive it ignores, no `report-to`). The start of the line is matched, so an
 * application that logs an error of its own quoting one stays a problem, and the line of an
 * enforced policy has none of these forms. `Unrecognized Content-Security-Policy directive` does not say
 * which kind of policy it is about, so it stays a problem too.
 */
export function reportOnlyPolicy(text: string): boolean {
  return [
    // Chromium
    /^(?:Framing|Sending form data to) '[^'\n]*' violates the following report-only Content Security Policy directive: /,
    // Firefox
    /^\[JavaScript Error: "Content-Security-Policy: \(Report-Only policy\) /,
    // WebKit
    /^\[Report Only\] /,
    /^The Content Security Policy '.*' was delivered in report-only mode, /s,
    // Chromium and WebKit
    /^The Content Security Policy directive '[^']*' is ignored when delivered in a report-only policy\./,
  ].some((pattern) => pattern.test(text));
}

/** Something the guard saw that fails no test, kept in the report for whoever reads it. */
export interface HealthNote {
  kind: 'report-only-policy' | 'allowed-error';
  detail: string;
}

export interface PageHealthGuard {
  /** Every problem seen so far, plus broken images on the page as it is now. */
  problems(): Promise<HealthProblem[]>;
  /** What was seen and fails nothing, each once. */
  notes(): HealthNote[];
}

/**
 * Whether a request failed because the page itself cancelled it: a reload or a navigation while it
 * was in flight. Each engine names that differently (Chromium net::ERR_ABORTED, Firefox
 * NS_BINDING_ABORTED, WebKit "Load request cancelled"); none of them is a broken page. A request a
 * mock aborts with `failed` or `internetdisconnected` is still reported; one aborted with `aborted`
 * looks like a cancellation and is not, so no mock uses that code.
 */
export function cancelledByPage(errorText: string | undefined): boolean {
  return /^(net::ERR_ABORTED|NS_BINDING_ABORTED|Load request cancelled|cancelled)$/i.test(
    errorText ?? '',
  );
}

/**
 * Whether an uncaught error is WebKit's report of a same-origin fetch the page could not read to the
 * end: "Fetch API cannot load <url> due to access control checks.", whose message carries the URL
 * from its host on ("/localhost:3100/api/..."). WebKit says so when a navigation cuts a fetch off
 * (a framework's retry of a refused list, still in flight when the next page opens). A same-origin
 * request never fails access control, and the request checks below judge the request itself, so
 * the error says nothing more. One that names another origin is a real access control refusal and
 * stays a problem.
 */
export function cutOffSameOriginFetch(message: string, pageUrl: string): boolean {
  const named = /^(?:Fetch API cannot load )?(\S+) due to access control checks\.?$/.exec(message);
  if (!named?.[1]) return false;
  // The host-first form ("/host:port/path") becomes protocol-relative before it is resolved.
  const raw = /^\/[^/]/.test(named[1]) ? `/${named[1]}` : named[1];
  try {
    return sameOrigin(new URL(raw, pageUrl).href, pageUrl);
  } catch {
    return false;
  }
}

/**
 * The URLs a console error blames on a request that never got an answer: every error object it
 * describes (see describeErrorObjects) with `status: 0` and a `url`, resolved against the page's
 * address. Null when the message describes no error object, or any of them is not of that kind, so a
 * message is only ever excused as a whole.
 */
export function unansweredRequestUrls(text: string, pageUrl: string): string[] | null {
  const described = /\[([^[\]]*\{[^[\]]*\})\]$/s.exec(text)?.[1];
  if (!described) return null;
  const urls: string[] = [];
  for (const detail of described.split('; ')) {
    const status = /[{ ]status: (\d+)[,}]/.exec(detail)?.[1];
    const url = /[{ ]url: ([^,}]+)[,}]/.exec(detail)?.[1];
    if (status !== '0' || !url) return null;
    try {
      urls.push(new URL(url, pageUrl).href);
    } catch {
      return null;
    }
  }
  return urls;
}

/**
 * Runs in the page before its scripts: `console.error` keeps its arguments and adds, at the end, a
 * description of each object argument that carries an error's fields (`name {message, status,
 * statusText, url}`). A framework logs an error object (Angular: `ERROR` and the object), and a
 * console message's text names it by engine (WebKit the minified class, Firefox `JSHandle@object`),
 * so the report would not say what failed. The description is written when the error is logged,
 * because a reload or a navigation right after it leaves nothing to ask the page for later.
 */
export function describeErrorObjects(): void {
  const original = console.error.bind(console);
  const describe = (value: object): string | null => {
    const fields = value as Record<string, unknown>;
    const parts = ['message', 'status', 'statusText', 'url']
      .filter((key) => ['string', 'number'].includes(typeof fields[key]) && fields[key] !== '')
      .map((key) => `${key}: ${String(fields[key])}`);
    if (parts.length === 0) return null;
    const name =
      typeof fields.name === 'string' && fields.name ? fields.name : value.constructor?.name;
    return `${name || 'Object'} {${parts.join(', ')}}`;
  };
  console.error = (...args: unknown[]) => {
    const details = args
      .filter((arg): arg is object => typeof arg === 'object' && arg !== null)
      .map(describe)
      .filter((detail): detail is string => detail !== null);
    original(...args, ...(details.length ? [`[${details.join('; ')}]`] : []));
  };
}

/** Start watching a page. Call before navigating, so early problems are not missed. */
export function watchPageHealth(page: Page, options: PageHealthOptions = {}): PageHealthGuard {
  const seen: HealthProblem[] = [];
  // A policy is broken by every load of the page, so a note is kept once.
  const noted = new Map<string, HealthNote>();
  const note = (entry: HealthNote) => noted.set(`${entry.kind} ${entry.detail}`, entry);
  // A request the page cancels is not a problem, and neither is the error a framework logs for it
  // (Angular in Firefox: an HttpErrorResponse with status 0 when a reload cuts its request). The
  // two events come in either order, so the console error is excused when problems are read.
  const cancelled = new Set<string>();
  const blamed = new Map<HealthProblem, string[]>();
  // The static files that answered 4xx, by URL: each is reported once, however often the page asks
  // for it, and the console line the browser adds about it is not a second problem.
  const missing = new Map<string, HealthProblem>();
  const aboutFile = new Map<HealthProblem, string>();
  // Files refused for their MIME type: Chromium can write the line about one more than once.
  const refused = new Set<string>();
  const excused = (problem: HealthProblem) =>
    (blamed.get(problem)?.every((url) => cancelled.has(url)) ?? false) ||
    missing.has(aboutFile.get(problem) ?? '');
  // Ordered before the caller's first navigation on the same connection; a page already closed has
  // nothing left to watch.
  void page.addInitScript(describeErrorObjects).catch(() => undefined);
  page.on('console', (message) => {
    // The browser's own "Failed to load resource" lines repeat what the request checks below
    // already judge (and would flag third-party hosts a mock blocked on purpose).
    if (message.text().startsWith('Failed to load resource')) return;
    // Whatever its type: Chromium 161 writes as information what was an error before.
    if (reportOnlyPolicy(message.text())) {
      if (!matches(message.text(), options.allowConsole))
        note({ kind: 'report-only-policy', detail: message.text().trim() });
      return;
    }
    if (message.type() === 'error' && !matches(message.text(), options.allowConsole)) {
      const problem: HealthProblem = { kind: 'console-error', detail: message.text() };
      const urls = unansweredRequestUrls(message.text(), page.url());
      if (urls) blamed.set(problem, urls);
      const file = refusedFile(message.text());
      if (file && sameOrigin(file, page.url())) {
        if (matches(file, options.allowRequests)) return;
        aboutFile.set(problem, file);
        // With `nosniff`, Chromium reports no answer for a stylesheet it refuses, so this line is
        // all there is: the file failed, whether it is missing or has the wrong type.
        if (message.text().includes('MIME type')) {
          if (refused.has(file)) return;
          refused.add(file);
          problem.kind = 'failed-request';
        }
      }
      seen.push(problem);
    }
  });
  page.on('pageerror', (error) => {
    if (cutOffSameOriginFetch(error.message, page.url())) return;
    const allowed = options.allowErrors?.find(({ match }) => matchesOne(error.message, match));
    if (allowed) {
      note({ kind: 'allowed-error', detail: `${error.message} (${allowed.reason})` });
      return;
    }
    seen.push({ kind: 'uncaught-error', detail: error.message });
  });
  page.on('requestfailed', (request) => {
    const url = request.url();
    if (!sameOrigin(url, page.url()) || matches(url, options.allowRequests)) return;
    if (cancelledByPage(request.failure()?.errorText)) {
      cancelled.add(url);
      return;
    }
    // Firefox also fails the request of a missing file it refuses for its MIME type.
    if (missing.has(url)) return;
    seen.push({
      kind: 'failed-request',
      detail: `${request.method()} ${url}: ${request.failure()?.errorText}`,
    });
  });
  page.on('response', (response) => {
    const url = response.url();
    const status = response.status();
    if (status < 400 || !sameOrigin(url, page.url()) || matches(url, options.allowRequests)) return;
    const request = response.request();
    const method = request.method();
    const problem: HealthProblem = {
      kind: 'failed-request',
      detail: `${method} ${url}: ${status}`,
    };
    if (status < 500) {
      if (missing.has(url) || !isStaticFile({ type: request.resourceType(), method, url })) return;
      missing.set(url, problem);
    }
    seen.push(problem);
  });

  return {
    notes: () => [...noted.values()],
    async problems() {
      const kept = seen.filter((problem) => !excused(problem));
      if (page.isClosed()) return kept;
      const broken = await page
        .evaluate(() =>
          Array.from(document.images)
            .filter(
              (image) => image.complete && image.naturalWidth === 0 && image.getAttribute('src'),
            )
            .map((image) => image.currentSrc || image.src),
        )
        .catch(() => [] as string[]);
      const images = broken
        .filter((src) => !matches(src, options.allowRequests))
        .map((src): HealthProblem => ({ kind: 'broken-image', detail: src }));
      // A missing image the page still shows broken is one problem, not two.
      const shown = new Set(broken.map((src) => missing.get(src)));
      return [...kept.filter((problem) => !shown.has(problem)), ...images];
    },
  };
}

/** The failure message for a list of problems, or null when there are none. */
export function healthReport(problems: readonly HealthProblem[]): string | null {
  if (problems.length === 0) return null;
  const lines = problems.map((problem) => `  ${problem.kind}: ${problem.detail}`);
  return (
    `The page health guard found ${problems.length} problem(s):\n${lines.join('\n')}\n` +
    'Fix the page, allow an expected one (allowConsole, allowRequests, allowErrors), or switch the guard off ' +
    "for this test with a reason: test.use({ pageHealth: { off: '<why>' } })."
  );
}

/** The notes as text for the report, or null when there are none. */
export function healthNotes(notes: readonly HealthNote[]): string | null {
  if (notes.length === 0) return null;
  const lines = notes.map((note) => `  ${note.kind}: ${note.detail}`);
  return `The page health guard noted ${notes.length} thing(s) that fail no test:\n${lines.join('\n')}`;
}

/** The annotation that carries the guard's report on a case armed with `knownGap`. */
export const HEALTH_ANNOTATION = 'page-health';

/** The annotation that carries the guard's notes, on any case. */
export const HEALTH_NOTES_ANNOTATION = 'page-health-notes';

/** The parts of a finished test that decide what the guard's report does. */
export interface HealthVerdictInput {
  status?: string;
  expectedStatus: string;
  annotations: readonly { type: string }[];
}

/**
 * What the guard does with its report when a test ends: `fail` the test, `note` the report on it,
 * or `none`. A case armed with `knownGap` is only noted: failing it would count as the failure it
 * expects, so a gap that was fixed would keep reading as armed instead of as an unexpected pass. A
 * plain `test.fail` carries no issue and still fails, which is how the guard's own tests prove it.
 */
export function healthVerdict(
  report: string | null,
  test: HealthVerdictInput,
): 'fail' | 'note' | 'none' {
  if (!report) return 'none';
  const armed =
    test.expectedStatus === 'failed' && test.annotations.some((a) => a.type === 'issue');
  if (armed) return 'note';
  return test.status === 'passed' ? 'fail' : 'none';
}

/** Refuse an opt-out or an allowed error without a reason, and an allowance that matches anything. */
export function checkOptions(options: PageHealthOptions): void {
  if (options.off !== undefined && !options.off.trim()) {
    throw new Error('pageHealth.off needs a reason: say why this test cannot keep the guard on.');
  }
  for (const { match, reason } of options.allowErrors ?? []) {
    if (!reason?.trim())
      throw new Error(
        `pageHealth.allowErrors needs a reason for ${String(match)}: say whose error it is.`,
      );
    if (matchesOne('', match))
      throw new Error('pageHealth.allowErrors has a match that excuses every error.');
  }
}
