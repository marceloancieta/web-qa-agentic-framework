// The write guard (ADR 0019): in an environment whose `allow_writes` is not `true`, it aborts every
// write of the contexts and API clients the core opens, except the ones the pack declares in app.json
// `writes`, and remembers what it stopped so the fixtures fail the case. With `allow_writes: true`
// nothing is installed.
//
// Three ways out of a context are covered:
//   the page        a route on the context, registered before any other, so it is consulted last:
//                   after the pack's mocks, which may answer, and after the third-party hosts, which
//                   stay blocked without a word.
//   a mock          `route.continue()` and `route.fetch()` skip the handlers after them, so both
//                   are checked on every route object a handler receives.
//   an API client   `page.request` and the clients of actors and providers never pass through
//                   routes; their `fetch`, which every other method calls, is checked.
// A page that goes away is the exception: what it sends from `pagehide` on (a beacon, a request kept
// alive) reaches the server in every engine without a route or an event, so that is stopped in the
// page itself (`stopWritesWhileLeaving`).
// A redirect the browser follows is not routed at all: it is found by its answer, and reported as sent.

import type { APIRequestContext, APIResponse, BrowserContext, Page, Route } from '@playwright/test';
import {
  isWrite,
  pathPattern,
  READ_METHODS,
  writeAllowed,
  type DeclaredWrite,
  type WriteMode,
} from '../scripts/lib/write-policy.mjs';

export interface StoppedWrite {
  method: string;
  /** The path of the address, without its query. */
  path: string;
  /** The write reached the server: the browser repeated an allowed one after a redirect. */
  sent?: boolean;
}

const nameOf = ({ method, path, sent }: StoppedWrite) =>
  `${method} ${path}${sent ? ' (it was sent: the browser repeated a declared write after a redirect)' : ''}`;

/** A write an API client refused to send. */
export class BlockedWriteError extends Error {
  constructor(readonly write: StoppedWrite) {
    super(`Write guard: ${nameOf(write)} was not sent; this environment does not allow it.`);
    this.name = 'BlockedWriteError';
  }
}

export interface WriteGuardOptions {
  /** The writes that pass; null switches the guard off. */
  allowed: readonly DeclaredWrite[] | null;
  mode: WriteMode;
  environment: string;
  pack: string;
}

type FetchOptions = NonNullable<Parameters<APIRequestContext['fetch']>[1]>;
type Handler = (route: Route, request: ReturnType<Route['request']>) => unknown;
type Routing = Pick<Page, 'route' | 'unroute'>;

const REDIRECTS = new Set([301, 302, 303, 307, 308]);
/** What Playwright follows when a request does not say. */
const MAX_REDIRECTS = 20;

function pathOf(url: string, baseURL?: string): string {
  try {
    return new URL(url, baseURL).pathname;
  } catch {
    // Playwright refuses the address itself; its text is not repeated, since it may hold anything.
    return '(an address that is not a URL)';
  }
}

/**
 * The name a leaving page reports a stopped write under. No single channel arrives in every engine
 * and every way of leaving, so it uses three: a binding (Firefox, WebKit), a console line (a closed
 * page in Chromium), and a session storage key the next page of the same origin reads, reports and
 * removes (a navigation in Chromium).
 */
const LEAVING = '__writeGuardStopped';

/**
 * Runs in every frame before its scripts. From `pagehide` on, a write the environment does not allow
 * is not sent, whichever way the page asks: `sendBeacon`, `fetch` or `XMLHttpRequest`. Until then it
 * only passes calls on, so the guard's route and the mocks see them as always.
 */
function stopWritesWhileLeaving({
  name,
  reads,
  allowed,
}: {
  name: string;
  reads: string[];
  allowed: { method: string; pattern: string }[];
}): void {
  let leaving = false;
  addEventListener('pagehide', () => (leaving = true), true);
  // A page restored from the back-forward cache is in use again.
  addEventListener('pageshow', () => (leaving = false), true);
  const bound = (globalThis as unknown as Record<string, (writes: string) => Promise<void>>)[name];
  const tell = (writes: string) => void bound?.(writes).catch(() => undefined);
  const report = (write: object) => {
    const writes = JSON.stringify([write]);
    tell(writes);
    console.debug(`${name} ${writes}`);
    const kept = JSON.parse(sessionStorage.getItem(name) ?? '[]') as object[];
    sessionStorage.setItem(name, JSON.stringify([...kept, write]));
  };
  try {
    const kept = sessionStorage.getItem(name);
    if (kept) {
      sessionStorage.removeItem(name);
      tell(kept);
    }
  } catch {
    // A page without storage (about:blank, a sandboxed frame) kept nothing.
  }
  const stops = (rawMethod: string, address: string | URL): boolean => {
    const method = rawMethod.toUpperCase();
    if (!leaving || reads.includes(method)) return false;
    const { pathname } = new URL(address, document.baseURI);
    if (allowed.some((e) => e.method === method && new RegExp(e.pattern).test(pathname)))
      return false;
    try {
      report({ method, path: pathname });
    } catch {
      // No storage to keep it in: the other channels had it.
    }
    return true;
  };

  const beacon = navigator.sendBeacon.bind(navigator);
  navigator.sendBeacon = (url, data) => !stops('POST', url) && beacon(url, data);

  const send = window.fetch.bind(window);
  window.fetch = (input, init) => {
    const from = input instanceof Request ? input : null;
    const method = init?.method ?? from?.method ?? 'GET';
    return stops(method, from ? from.url : (input as string | URL))
      ? Promise.reject(new TypeError('Failed to fetch'))
      : send(input, init);
  };

  const asked = new WeakMap<XMLHttpRequest, [string, string | URL]>();
  const { open, send: sendXhr } = XMLHttpRequest.prototype;
  XMLHttpRequest.prototype.open = function (
    this: XMLHttpRequest,
    ...args: [string, string | URL, ...unknown[]]
  ) {
    asked.set(this, [args[0], args[1]]);
    return (open as (...all: unknown[]) => void).apply(this, args);
  } as typeof open;
  XMLHttpRequest.prototype.send = function (this: XMLHttpRequest, body) {
    const request = asked.get(this);
    if (request && stops(...request)) return;
    sendXhr.call(this, body);
  };
}

export class WriteGuard {
  readonly #options: WriteGuardOptions;
  #stopped: StoppedWrite[] = [];
  /** The requests some handler saw; a write that got an answer without being here escaped. */
  readonly #routed = new WeakSet<object>();
  /** Contexts the run is closing: what their pages try then is stopped and not reported. */
  readonly #closing = new WeakSet<BrowserContext>();
  readonly #checkedRoutes = new WeakSet<Route>();
  readonly #wrapped = new WeakMap<Handler, Handler>();

  constructor(options: WriteGuardOptions) {
    this.#options = options;
  }

  /** Whether this environment limits writes at all. */
  get on(): boolean {
    return this.#options.allowed !== null;
  }

  get stoppedAny(): boolean {
    return this.#stopped.length > 0;
  }

  /** What was stopped so far. */
  get stopped(): readonly StoppedWrite[] {
    return this.#stopped;
  }

  /** Remember a stopped write; also for a refusal that reached the test through a kept promise. */
  note(write: StoppedWrite): void {
    this.#stopped.push(write);
  }

  /** The report of what was stopped since the last call, or null. */
  takeReport(): string | null {
    const names = [...new Set(this.#stopped.map(nameOf))];
    this.#stopped = [];
    if (names.length === 0) return null;
    const { environment, pack, mode } = this.#options;
    const limit = mode === 'declared' ? ' beyond the ones it declares' : '';
    return (
      `Write guard: ${names.length} write(s) the environment "${environment}" does not allow the ` +
      `pack "${pack}"${limit}:\n` +
      `${names.map((name) => `  ${name}`).join('\n')}\n` +
      `Skip the case where qa.allowWrites is false, or declare the write with its reason in ` +
      `apps/${pack}/app.json: writes.always for a login, a session renewal or a read sent as a write, ` +
      'writes.declared for a change allow_writes "declared" lets through (ADR 0019).'
    );
  }

  /** The write as stopped, or null when it may pass. */
  #refusal(method: string, path: string): StoppedWrite | null {
    const { allowed } = this.#options;
    if (allowed === null || !isWrite(method) || writeAllowed(allowed, method, path)) return null;
    return { method: method.toUpperCase(), path };
  }

  /** Guard a browser context. Call it before anything else adds a route or opens a page. */
  async guardContext(context: BrowserContext, baseURL?: string): Promise<void> {
    const { allowed } = this.#options;
    if (allowed === null) return;
    const heard = (writes: string) => {
      if (this.#closing.has(context)) return;
      for (const { method, path } of JSON.parse(writes) as StoppedWrite[])
        this.note({ method, path });
    };
    await context.exposeBinding(LEAVING, (_source, writes: string) => heard(writes));
    context.on('console', (message) => {
      const text = message.text();
      if (text.startsWith(`${LEAVING} `)) heard(text.slice(LEAVING.length + 1));
    });
    await context.addInitScript(stopWritesWhileLeaving, {
      name: LEAVING,
      reads: [...READ_METHODS],
      allowed: allowed.map((entry) => ({
        method: entry.method,
        pattern: pathPattern(entry.path),
      })),
    });
    await context.route(/.*/, async (route) => {
      const request = route.request();
      this.#routed.add(request);
      const refused = this.#refusal(request.method(), pathOf(request.url()));
      if (!refused) return route.fallback();
      this.note(refused);
      return route.abort('blockedbyclient');
    });
    this.#checkHandlers(context);
    for (const page of context.pages()) this.#checkHandlers(page);
    context.on('page', (page) => this.#checkHandlers(page));
    context.on('response', (response) => {
      const request = response.request();
      if (this.#routed.has(request)) return;
      const refused = this.#refusal(request.method(), pathOf(request.url()));
      if (refused) this.note({ ...refused, sent: true });
    });
    this.guardApi(context.request, baseURL);
  }

  /**
   * The run is about to close a context it guarded. A page that saves when it is closed did not do
   * so because of the case, and whether that is heard depends on the engine, so it fails nothing.
   */
  closing(context: BrowserContext): void {
    this.#closing.add(context);
  }

  /** Give every handler registered from now on routes that check `continue` and `fetch`. */
  #checkHandlers(target: Routing): void {
    const route = target.route.bind(target);
    const unroute = target.unroute.bind(target);
    target.route = (url, handler, options) => route(url, this.#checked(handler), options);
    target.unroute = (url, handler) =>
      unroute(url, handler && (this.#wrapped.get(handler as Handler) ?? handler));
  }

  #checked(handler: Handler): Handler {
    const known = this.#wrapped.get(handler);
    if (known) return known;
    const wrapped: Handler = async (route, request) => {
      this.#routed.add(request);
      this.#checkRoute(route);
      try {
        return await handler(route, request);
      } catch (error) {
        // The mock asked for a write the guard refused; it is noted, and the page gets no answer.
        if (!(error instanceof BlockedWriteError)) throw error;
        return route.abort('blockedbyclient');
      }
    };
    this.#wrapped.set(handler, wrapped);
    return wrapped;
  }

  #checkRoute(route: Route): void {
    if (this.#checkedRoutes.has(route)) return;
    this.#checkedRoutes.add(route);
    const proceed = route.continue.bind(route);
    const fetch = route.fetch.bind(route);
    const refusalOf = (options: { method?: string; url?: string } = {}) => {
      const request = route.request();
      const refused = this.#refusal(
        options.method ?? request.method(),
        pathOf(options.url ?? request.url()),
      );
      if (refused) this.note(refused);
      return refused;
    };
    route.continue = async (options) =>
      refusalOf(options) ? route.abort('blockedbyclient') : proceed(options);
    route.fetch = async (options) => {
      const refused = refusalOf(options);
      if (refused) throw new BlockedWriteError(refused);
      return fetch(options);
    };
  }

  /** Check every request of an API client, on the client itself, and return it. */
  guardApi(api: APIRequestContext, baseURL?: string): APIRequestContext {
    if (!this.on) return api;
    const send = api.fetch.bind(api);
    const checked = async (
      target: Parameters<APIRequestContext['fetch']>[0],
      options: FetchOptions = {},
    ): Promise<APIResponse> => {
      const from = typeof target === 'string' ? null : target;
      const url = from ? from.url() : (target as string);
      const method = (options.method ?? from?.method() ?? 'GET').toUpperCase();
      if (!isWrite(method)) return send(target, options);
      const refused = this.#refusal(method, pathOf(url, baseURL));
      if (refused) {
        this.note(refused);
        throw new BlockedWriteError(refused);
      }
      const left = options.maxRedirects ?? MAX_REDIRECTS;
      const response = await send(target, { ...options, maxRedirects: 0 });
      const location = response.headers().location;
      if (left === 0 || !location || !REDIRECTS.has(response.status())) return response;
      return checked(
        new URL(location, response.url()).href,
        redirected(response, method, options, from?.postDataBuffer() ?? undefined, left - 1),
      );
    };
    api.fetch = checked;
    return api;
  }
}

/**
 * The options of the request that follows a write's redirect, as fetch does it: 303, and 301 or 302
 * after a POST, become a GET without the body; the others repeat the write. Another origin does not
 * get the credentials of this one.
 */
function redirected(
  response: APIResponse,
  method: string,
  options: FetchOptions,
  body: Buffer | undefined,
  maxRedirects: number,
): FetchOptions {
  const status = response.status();
  const target = new URL(response.headers().location as string, response.url());
  const reads = status === 303 || (method === 'POST' && (status === 301 || status === 302));
  const dropped = new Set([
    ...(reads ? ['content-type', 'content-length', 'content-encoding'] : []),
    ...(target.origin === new URL(response.url()).origin ? [] : ['authorization', 'cookie']),
  ]);
  const headers =
    options.headers &&
    Object.fromEntries(
      Object.entries(options.headers).filter(([name]) => !dropped.has(name.toLowerCase())),
    );
  const { data = body, form, multipart, ...rest } = options;
  // The address of a redirect is complete: the query is not added again.
  delete rest.params;
  const next = { ...rest, headers, maxRedirects };
  return reads ? { ...next, method: 'GET' } : { ...next, method, data, form, multipart };
}
