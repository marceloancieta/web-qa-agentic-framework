// Requests that must be answered by the test and never reach a server: those of a simulated session
// (helpers/simulated-session.ts) and the login behind a CAPTCHA stand-in (helpers/captcha.ts). One
// that nothing answers is aborted and remembered, so the fixtures fail the case.
//
// A mock the case or the pack puts on the page comes first and may answer. One that lets the
// request go on (`route.continue`, `route.fetch`) is stopped too: `route.fallback` is the way to
// leave the answer to this one.

import type { APIRequestContext, BrowserContext, Page, Request, Route } from '@playwright/test';

export type Answer = Parameters<Route['fulfill']>[0];

export interface HeldRequestsOptions {
  /** What the report calls them, such as `Simulated session of "customer"`. */
  label: string;
  /** What to do about an unanswered one, for the report. */
  advice: string;
  holds(request: Request): boolean;
  /** The answer, or null when there is none. */
  answer(request: Request): Answer | null | Promise<Answer | null>;
}

type Handler = (route: Route, request: Request) => unknown;
type Routing = Pick<Page, 'route' | 'unroute'>;

class HeldRequestError extends Error {}

/** `METHOD host/path`, without the query: it may carry a value of the session. */
function nameOf(method: string, address: string): string {
  try {
    const { host, pathname } = new URL(address);
    return `${method} ${host}${pathname}`;
  } catch {
    return `${method} (an address that is not a URL)`;
  }
}

export class HeldRequests {
  readonly #options: HeldRequestsOptions;
  readonly #wrapped = new WeakMap<Handler, Handler>();
  readonly #checked = new WeakSet<Route>();
  #unanswered: string[] = [];

  constructor(options: HeldRequestsOptions) {
    this.#options = options;
  }

  get stoppedAny(): boolean {
    return this.#unanswered.length > 0;
  }

  /** What nothing answered so far, `METHOD host/path`. */
  get unanswered(): string[] {
    return [...new Set(this.#unanswered)];
  }

  note(method: string, address: string): void {
    this.#unanswered.push(nameOf(method, address));
  }

  /** The report of what nothing answered since the last call, or null. */
  takeReport(): string | null {
    const names = [...new Set(this.#unanswered)];
    this.#unanswered = [];
    if (names.length === 0) return null;
    const { label, advice } = this.#options;
    return (
      `${label}: no mock answered ${names.length} request(s), and none was sent:\n` +
      `${names.map((name) => `  ${name}`).join('\n')}\n${advice}`
    );
  }

  /** Hold the requests of a context or a page. Call it before the case adds its own mocks. */
  async install(target: BrowserContext | Page): Promise<void> {
    await target.route(/.*/, async (route, request) => {
      if (!this.#options.holds(request)) return route.fallback();
      const answer = await this.#options.answer(request);
      if (answer) return route.fulfill(answer);
      this.note(request.method(), request.url());
      return route.abort('blockedbyclient');
    });
    this.#checkHandlers(target);
    if ('pages' in target) {
      for (const page of target.pages()) this.#checkHandlers(page);
      target.on('page', (page) => this.#checkHandlers(page));
    }
  }

  /** Make an API client refuse every call: a real server would answer it. */
  refuseApi(api: APIRequestContext): APIRequestContext {
    api.fetch = async (target, options) => {
      const address = typeof target === 'string' ? target : target.url();
      const method = options?.method ?? (typeof target === 'string' ? 'GET' : target.method());
      this.note(method.toUpperCase(), new URL(address, 'http://api.invalid').href);
      throw new HeldRequestError(
        `${this.#options.label}: its API client has no real session, so nothing was sent.`,
      );
    };
    return api;
  }

  #checkHandlers(target: Routing): void {
    const route = target.route.bind(target);
    const unroute = target.unroute.bind(target);
    target.route = (url, handler, options) => route(url, this.#wrap(handler), options);
    target.unroute = (url, handler) =>
      unroute(url, handler && (this.#wrapped.get(handler as Handler) ?? handler));
  }

  #wrap(handler: Handler): Handler {
    const known = this.#wrapped.get(handler);
    if (known) return known;
    const wrapped: Handler = async (route, request) => {
      if (this.#options.holds(request)) this.#checkRoute(route, request);
      try {
        return await handler(route, request);
      } catch (error) {
        if (!(error instanceof HeldRequestError)) throw error;
        return route.abort('blockedbyclient');
      }
    };
    this.#wrapped.set(handler, wrapped);
    return wrapped;
  }

  #checkRoute(route: Route, request: Request): void {
    if (this.#checked.has(route)) return;
    this.#checked.add(route);
    route.continue = async () => {
      this.note(request.method(), request.url());
      return route.abort('blockedbyclient');
    };
    route.fetch = async () => {
      this.note(request.method(), request.url());
      throw new HeldRequestError('a held request is never sent');
    };
  }
}
