// A read-only look at one live page (CORE-33), for intake and for a question about a page: open a
// route as a role, use its controls, and keep what it showed. `npm run app:look` plans it
// (scripts/look.mjs) and runs it through Playwright (fixtures/look/), since the answers of a
// simulated session are the pack's own code.
//
// Nothing the page sends changes the application:
//   - each request passes scripts/lib/read-scope.mjs: reads of the application and of the origins the
//     pack declares, and a session renewal it declares; the rest is aborted and listed;
//   - a write from a page that is going away is stopped in the page (helpers/write-guard.ts);
//   - no socket connects, since a message on one cannot be told from a write;
//   - a route the app map never visits (`app_map.exclude`, such as a logout) is not opened by a control;
//   - a dialog is dismissed, a download refused and a new tab closed.
// A redirect the browser follows is not routed: an origin reached that way is named in `redirected_to`.
//
// What is kept has its secret and personal values hidden (helpers/redact.ts): those of the session,
// those the application answered under a secret or an identity key, and the pack's evidence
// patterns. In a picture the element that shows one is covered. What only a picture says (a scanned
// document, a chart drawn on a canvas) cannot be read, so it stays visible.

import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  Browser,
  BrowserContext,
  BrowserContextOptions,
  Frame,
  Page,
  Request,
  Route,
} from '@playwright/test';
import { pageReady, settledSnapshot } from '../scripts/lib/page-reading.mjs';
import type { LookStep } from '../scripts/lib/look-steps.mjs';
import { requestDecision, requestName, socketOrigin } from '../scripts/lib/read-scope.mjs';
import type { ActorProvider, SignedIn } from './actors';
import { contextCookies, type AppPack } from './app-pack';
import type { QaRuntime } from './config';
import type { HeldRequests } from './held-requests';
import { MASK, redactText, type EvidencePattern, type RedactionPolicy } from './redact';
import { rememberKeyedValue, rememberSecret } from './run-secrets';
import { simulateContext } from './simulated-session';
import { answeredValues, rememberSession } from './storage-secrets';
import { WriteGuard } from './write-guard';

export interface LookRequest {
  /** `GET /orders/:id`, without the query. */
  request: string;
  type: string;
  status: number | 'failed';
}

export interface LookView {
  /** What was done to get here: `open /orders`, or the step as given. */
  after: string;
  /** The route the page shows, without its query. */
  route: string;
  title: string;
  /** Files beside look.json; absent when the run keeps no copy of a page. */
  tree?: string;
  picture?: string;
  /** Why there is no picture, when one was asked for. */
  no_picture?: string;
}

export interface LookResult {
  views: LookView[];
  requests: LookRequest[];
  blocked_writes: string[];
  blocked_origins: string[];
  /** Origins a redirect reached although nothing declares them. */
  redirected_to: string[];
  /** Data requests of a simulated session that the pack gives no answer for. */
  unanswered: string[];
  /** Routes of `app_map.exclude` a control wanted to open, and tabs it opened. */
  not_followed: string[];
  /** Why the look stopped before its end. */
  error?: string;
}

export interface LookOptions {
  browser: Browser;
  device: BrowserContextOptions;
  app: AppPack;
  qa: QaRuntime;
  route: string;
  steps: readonly { text: string; step: LookStep }[];
  /** Null for a visitor without a session. */
  role: string | null;
  signedIn: SignedIn | null;
  /** The answers of a simulated session. */
  held?: HeldRequests;
  provider?: Pick<ActorProvider, 'prepareContext'>;
  policy: RedactionPolicy & { knownSecrets: string[] };
  /** Whether copies of the page may be kept (QA_PAGE_EVIDENCE). */
  keepsPage: boolean;
  /** Where the trees and pictures go. */
  dir: string;
  /** The folder of the run's secrets; the worker's own by default. */
  secretsDir?: string;
}

const COVER = 'data-look-hidden';
const STEP_TIMEOUT = 10_000;
/** How long after a step the page may take to ask for the document it goes to. */
const NAVIGATION_STARTS = 250;
/** Tries at a picture in which every value found is covered. */
const PICTURE_TRIES = 3;

interface Hidden {
  /** Hidden wherever they appear. */
  values: string[];
  /** Ordinary words: hidden where they are all an element says. */
  exact: string[];
  patterns: readonly EvidencePattern[];
}

/**
 * Runs in the page: marks the innermost elements that show a value to hide, and returns how many
 * were not marked before. Open shadow roots are read; a closed one cannot be.
 */
function coverValues({ attribute, values, exact, patterns }: Hidden & { attribute: string }) {
  const known = values.map((value) => value.toLowerCase());
  const words = new Set(exact.map((value) => value.toLowerCase()));
  const expressions = patterns.map(({ pattern, flags }) => new RegExp(pattern, flags));
  // A pattern on the text of a whole page is slow, and the elements inside are read one by one.
  const LONG = 5_000;
  const shows = (text: string) => {
    const lower = text.toLowerCase();
    return (
      words.has(lower.trim()) ||
      known.some((value) => lower.includes(value)) ||
      (text.length <= LONG && expressions.some((expression) => expression.test(text)))
    );
  };
  let added = 0;
  const visit = (element: Element): boolean => {
    if (element.matches('script, style, template, noscript')) return false;
    let inside = false;
    for (const child of [...element.children, ...(element.shadowRoot?.children ?? [])])
      inside = visit(child) || inside;
    const own = [...element.childNodes]
      .filter((node) => node.nodeType === Node.TEXT_NODE)
      .map((node) => node.textContent ?? '')
      .join('');
    const typed =
      element instanceof HTMLInputElement || element instanceof HTMLTextAreaElement
        ? [element.value, element.placeholder]
        : element instanceof HTMLSelectElement
          ? [...element.selectedOptions].map((option) => option.text)
          : [];
    const found =
      [own, ...typed].some(shows) || (!inside && shows(element.textContent ?? '')) || false;
    if (found && !element.hasAttribute(attribute)) {
      element.setAttribute(attribute, '');
      added += 1;
    }
    return found || inside;
  };
  visit(document.documentElement);
  return added;
}

const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** A page as text with every value hidden, the ordinary words where they are a whole name or text. */
export function hideInTree(
  tree: string,
  policy: RedactionPolicy,
  exact: readonly string[],
): string {
  const hidden = redactText(tree, policy);
  if (exact.length === 0) return hidden;
  const any = [...exact].map(escaped).join('|');
  return hidden
    .replace(new RegExp(`"(?:${any})"`, 'gi'), `"${MASK}"`)
    .replace(new RegExp(`(: )"?(?:${any})"?$`, 'gim'), `$1${MASK}`);
}

/** The page a request belongs to; null for the first document of a tab that is still opening. */
function pageOf(request: Request): Page | null {
  try {
    return request.frame().page();
  } catch {
    return null;
  }
}

/** The path and the fragment of an address: its query may hold anything. */
function routeOf(url: string, baseUrl: string): string {
  const parsed = new URL(url);
  const route = `${parsed.pathname}${parsed.hash.split('?')[0]}`;
  return parsed.origin === new URL(baseUrl).origin ? route : parsed.origin;
}

class Look {
  readonly result: LookResult = {
    views: [],
    requests: [],
    blocked_writes: [],
    blocked_origins: [],
    redirected_to: [],
    unanswered: [],
    not_followed: [],
  };
  readonly #options: LookOptions;
  readonly #writes = new Set<string>();
  readonly #origins = new Set<string>();
  readonly #redirects = new Set<string>();
  readonly #notFollowed = new Set<string>();
  readonly #exact = new Set<string>();
  readonly #reading = new Set<Promise<void>>();
  /** Requests the look itself refused: listed as blocked, not as answers. */
  readonly #refused = new WeakSet<Request>();
  /** The arrival of the last document the page was let go to. */
  #arrival: Promise<unknown> = Promise.resolve();
  readonly #guard: WriteGuard;
  readonly #origin: string;
  readonly #excluded: RegExp[];

  constructor(options: LookOptions) {
    this.#options = options;
    const { app, qa } = options;
    this.#origin = new URL(qa.baseUrl).origin;
    this.#excluded = (app.app_map?.exclude ?? []).map((pattern) => new RegExp(pattern));
    this.#guard = new WriteGuard({
      allowed: (app.app_map?.session_writes ?? []).map((entry) => {
        const [method = '', path = ''] = entry.split(' ');
        return { method: method.toUpperCase(), path, reason: 'renews the session' };
      }),
      mode: 'none',
      environment: qa.environment,
      pack: qa.pack,
    });
  }

  async open(): Promise<Page> {
    const { browser, device, app, qa, signedIn, held, provider, policy, secretsDir } =
      this.#options;
    if (signedIn) {
      rememberSession(signedIn, policy, secretsDir);
    }
    const context = await browser.newContext({
      ...device,
      baseURL: `${qa.baseUrl}/`,
      storageState: signedIn?.storageState,
      serviceWorkers: 'block',
      acceptDownloads: false,
    });
    await this.#guard.guardContext(context, `${qa.baseUrl}/`);
    await context.addCookies(contextCookies(app, qa.baseUrl));
    await provider?.prepareContext?.(context, qa);
    for (const { origin, items } of signedIn?.sessionStorage ?? []) {
      await context.addInitScript(
        ({ target, entries }) => {
          if (location.origin !== target) return;
          for (const [name, value] of entries)
            if (sessionStorage.getItem(name) === null) sessionStorage.setItem(name, value);
        },
        { target: origin, entries: Object.entries(items) },
      );
    }
    // After the pack prepared the context, so this is asked before any route of its own.
    await this.#limit(context);
    if (held) await simulateContext(held, context, context.request);
    this.#listen(context);
    const page = await context.newPage();
    context.on('page', (other) => {
      this.#notFollowed.add('a new tab');
      void other.close().catch(() => undefined);
    });
    return page;
  }

  async #limit(context: BrowserContext): Promise<void> {
    const { app } = this.#options;
    const scope = {
      origin: this.#origin,
      sessionWrites: app.app_map?.session_writes ?? [],
      readOrigins: app.app_map?.read_origins ?? [],
    };
    // A navigation ends as one the browser cancelled, which leaves the page as it was. Refused with
    // another code, it puts the browser's error page there; answered without content (204),
    // Playwright waits for a document that never comes. Either ends the steps.
    const refuse = (route: Route, request: Request) => {
      this.#refused.add(request);
      return route.abort(request.isNavigationRequest() ? 'aborted' : 'blockedbyclient');
    };
    await context.route(/.*/, (route, request) => {
      const decision = requestDecision({ method: request.method(), url: request.url() }, scope);
      if (!decision.allow) {
        if (decision.reason === 'origin') this.#origins.add(decision.origin);
        else this.#writes.add(decision.write);
        return refuse(route, request);
      }
      if (request.isNavigationRequest()) {
        const shown = routeOf(request.url(), this.#options.qa.baseUrl);
        if (this.#excluded.some((pattern) => pattern.test(shown))) {
          this.#notFollowed.add(shown);
          return refuse(route, request);
        }
        const page = pageOf(request);
        // The first document of a new tab: the tab is closed, so it is not asked for.
        if (!page) {
          this.#notFollowed.add('a new tab');
          return refuse(route, request);
        }
        if (request.frame() === page.mainFrame())
          this.#arrival = page
            .waitForEvent('domcontentloaded', { timeout: STEP_TIMEOUT })
            .catch(() => undefined);
      }
      return route.fallback();
    });
    await context.routeWebSocket(/.*/, (socket) => {
      const origin = socketOrigin(socket.url());
      if (origin === this.#origin || scope.readOrigins.includes(origin))
        this.#writes.add(
          requestName(
            { method: 'WebSocket', url: socket.url().replace(/^ws/i, 'http') },
            this.#origin,
          ),
        );
      else this.#origins.add(origin);
      return socket.close();
    });
  }

  #listen(context: BrowserContext): void {
    const { policy, secretsDir, app } = this.#options;
    const known = [this.#origin, ...(app.app_map?.read_origins ?? [])];
    const record = (one: Request, status: number | 'failed') => {
      const [method, url, type] = [one.method(), one.url(), one.resourceType()];
      if (this.#refused.has(one)) return;
      if (!/^https?:/.test(url) || !known.includes(new URL(url).origin)) return;
      const request = requestName({ method, url }, this.#origin);
      this.result.requests.push({ request, type, status });
    };
    context.on('request', (request) => {
      if (!request.redirectedFrom()) return;
      const { origin } = new URL(request.url());
      if (!known.includes(origin)) this.#redirects.add(origin);
    });
    context.on('requestfailed', (request) => record(request, 'failed'));
    context.on('response', (response) => {
      const request = response.request();
      record(request, response.status());
      if (!/json/i.test(response.headers()['content-type'] ?? '')) return;
      const reading = response
        .json()
        .then((body: unknown) => {
          for (const { key, value, everywhere } of answeredValues(body, policy)) {
            if (everywhere) {
              policy.knownSecrets.push(value);
              rememberSecret(value, { dir: secretsDir });
            } else {
              this.#exact.add(value);
              rememberKeyedValue({ key, value }, secretsDir);
            }
          }
        })
        // An answer without a readable body tells nothing to hide.
        .catch(() => undefined)
        .finally(() => this.#reading.delete(reading));
      this.#reading.add(reading);
    });
  }

  /** Keep what the page shows now. */
  async view(page: Page, after: string): Promise<LookView> {
    const { qa, policy, keepsPage, dir } = this.#options;
    await pageReady(page);
    const tree = await settledSnapshot(page);
    await Promise.all(this.#reading);
    const exact = [...this.#exact];
    const view: LookView = {
      after: redactText(after, policy),
      route: redactText(routeOf(page.url(), qa.baseUrl), policy),
      title: hideInTree(`"${await page.title()}"`, policy, exact).slice(1, -1),
    };
    if (keepsPage) {
      const name = String(this.result.views.length + 1).padStart(2, '0');
      mkdirSync(dir, { recursive: true });
      view.tree = `${name}.aria.yml`;
      writeFileSync(join(dir, view.tree), `${hideInTree(tree, policy, exact)}\n`);
      const picture = await this.#picture(page);
      if (picture) {
        view.picture = `${name}.png`;
        writeFileSync(join(dir, view.picture), picture);
      } else view.no_picture = 'the page kept changing while its values were covered';
    }
    this.result.views.push(view);
    return view;
  }

  /** The whole page with every value covered, or null when it never held still long enough. */
  async #picture(page: Page): Promise<Buffer | null> {
    const { policy } = this.#options;
    const hidden = {
      attribute: COVER,
      values: [...new Set(policy.knownSecrets)].filter((value) => value.length >= 4),
      exact: [...this.#exact],
      patterns: policy.patterns ?? [],
    };
    const cover = async () => {
      let added = 0;
      // A frame that went away while it was read shows nothing any more.
      for (const frame of page.frames())
        added += await frame.evaluate(coverValues, hidden).catch(() => 0);
      return added;
    };
    const covered = (frame: Frame) => frame.locator(`[${COVER}]`);
    try {
      await cover();
      for (let tries = 0; tries < PICTURE_TRIES; tries += 1) {
        const picture = await page.screenshot({
          fullPage: true,
          animations: 'disabled',
          mask: page.frames().map(covered),
        });
        // Nothing new to cover: what the picture shows was covered when it was taken.
        if ((await cover()) === 0) return picture;
      }
      return null;
    } finally {
      for (const frame of page.frames())
        await covered(frame)
          .evaluateAll((all, name) => all.forEach((e) => e.removeAttribute(name)), COVER)
          .catch(() => undefined);
    }
  }

  async act(page: Page, { action, role, name, value }: LookStep): Promise<void> {
    // Playwright's own wait after a click does not end when the navigation was refused, so each
    // step waits here for the document the page was let go to, if any.
    const settled = async () => {
      await page.waitForTimeout(NAVIGATION_STARTS);
      await this.#arrival;
    };
    if (action === 'press') {
      await page.keyboard.press(value ?? '');
      return settled();
    }
    const control = page.getByRole(role as Parameters<Page['getByRole']>[0], { name, exact: true });
    await control
      .first()
      .waitFor({ timeout: STEP_TIMEOUT })
      .catch(() => undefined);
    const count = await control.count();
    if (count !== 1)
      throw new Error(
        count === 0
          ? `the page shows no ${role} "${name}"`
          : `the page shows ${count} of ${role} "${name}", and a step needs one`,
      );
    const timeout = STEP_TIMEOUT;
    if (action === 'click') await control.click({ timeout, noWaitAfter: true });
    if (action === 'hover') await control.hover({ timeout });
    if (action === 'fill') await control.fill(value ?? '', { timeout });
    if (action === 'select') await control.selectOption({ label: value ?? '' }, { timeout });
    await settled();
  }

  /** Why the page shown is not the application as the role, or null. */
  outside(view: LookView): string | null {
    const { role, app, route } = this.#options;
    if (!view.route.startsWith('/'))
      return `${route} left the application for ${view.route}; the session is over, or the route is not its own`;
    const login = app.login_path;
    if (role && login && login !== '/' && view.route === login && route !== login)
      return `${route} showed the login: the session of "${role}" is over`;
    return null;
  }

  finish(): LookResult {
    for (const { method, path } of this.#guard.stopped) this.#writes.add(`${method} ${path}`);
    // A path can carry a person's address as well as a page can.
    const hidden = (text: string) => redactText(text, this.#options.policy);
    return Object.assign(this.result, {
      requests: this.result.requests.map((one) => ({ ...one, request: hidden(one.request) })),
      blocked_writes: [...this.#writes].map(hidden).sort(),
      blocked_origins: [...this.#origins].sort(),
      redirected_to: [...this.#redirects].sort(),
      not_followed: [...this.#notFollowed].map(hidden).sort(),
      unanswered: (this.#options.held?.unanswered ?? []).map(hidden),
    });
  }
}

/** Look at a route and at what each step shows. A step that fails ends the look with its reason. */
export async function look(options: LookOptions): Promise<LookResult> {
  const looking = new Look(options);
  let page: Page | undefined;
  try {
    page = await looking.open();
    const { baseUrl } = options.qa;
    await page.goto(`${baseUrl}${options.route}`, { waitUntil: 'load' });
    const first = await looking.view(page, `open ${options.route}`);
    const problem = looking.outside(first);
    if (problem) throw new Error(problem);
    for (const { text, step } of options.steps) {
      await looking.act(page, step).catch((error: unknown) => {
        throw new Error(`step \`${text}\`: ${(error as Error).message}`);
      });
      await looking.view(page, text);
    }
  } catch (error) {
    // The first line alone: the rest of a Playwright error quotes the page.
    const [line = ''] = (error as Error).message.split('\n');
    looking.result.error = redactText(line, options.policy);
  } finally {
    await page?.context().close();
  }
  return looking.finish();
}
