// The core fixtures every app pack builds on. A pack calls `createTest(provider)` in its
// fixtures.ts, adds its own role fixtures (`customer: ({ actor }, use) => ...`), and its specs
// import that `test`. The core never imports a pack.
//
//   qa          worker   the pack's entry in the active environment (from the project's metadata)
//   app         worker   the pack's app.json
//   authDir     worker   where browser states are kept; `.auth/` at the repository root
//   redaction   worker   what evidence must hide: the pack's keys plus every secret the run learned
//   writeGuard  worker   what the environment lets a run write (helpers/write-guard.ts, ADR 0019): it
//                        guards every context and API client below, and a write it stopped fails the
//                        test, whatever the test expected
//   actor       test     actor(role?) opens a signed-in context and page for a role, plus an API
//                        client with the same session; `anonymous` gives a fresh context.
//                        actor(role, { fresh: true }) signs in an account created for this test
//                        alone, for a case that changes what the account holds
//                        actor(role) of a role whose session a person saved, or whose session is
//                        simulated, works the same way; the case's `session` annotation says which
//   captcha     test     captcha.standIn(page, { login }) puts the pack's stand-in in place of a real
//                        CAPTCHA and answers the login request itself (helpers/captcha.ts)
//   settings    test     settings.keep(setting) saves a setting of a shared account before the case
//                        changes it and puts it back when the test ends, after a failure or a timeout
//                        too (helpers/shared-settings.ts)
//   context     test     Playwright's context, with the pack's cookies and its third_party_hosts
//                        blocked; every actor's context gets the same
//   page        test     Playwright's page, watched by the page health guard
//   pageHealth  option   test.use({ pageHealth: { off: '<why>' } }) switches the guard off
//   a11y        test     a11y.expectNoNewViolations(page) against the pack's baseline
//   securityHeaders test securityHeaders.expectNoNewGaps(page) checks the responses of the pack's
//                        origin the page received against headers-known.json; every page the
//                        fixtures open is recorded from its first navigation
//   mail        test     the mail the application sent to an address the case created, from the
//                        pack's mail catcher (helpers/mail-catcher.ts); link tokens are redacted
//   thirdParties test    thirdParties.expectNoneNew(page) checks what the page asked of other origins
//                        against third-parties-known.json
//   visual      test     visual.expectToMatch(target, name, mask, { wholePage }) with the pack's settings,
//                        and expectNotToMatch for a view that must differ from a baseline
//   vitals      test     vitals.expectWithinBudget(subject, { load, interact }, { role }) measures LCP,
//                        CLS and INP over several visits against the environment's budget for the pack

import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import {
  test as base,
  expect,
  type APIRequestContext,
  type BrowserContext,
  type Locator,
  type Page,
  type PlaywrightTestArgs,
  type PlaywrightTestOptions,
  type PlaywrightWorkerArgs,
  type TestInfo,
} from '@playwright/test';
import {
  compareWithBaseline,
  loadBaseline,
  routeOf,
  scan,
  selectorsFor,
  violationReport,
  type BaselineComparison,
} from '../helpers/accessibility';
import {
  storageStatePath,
  type Account,
  type ActorProvider,
  type SignedIn,
} from '../helpers/actors';
import { sessionStore, type Session } from '../helpers/session-store';
import { contextCookies, loadAppPack, type AppPack } from '../helpers/app-pack';
import {
  loadCaptchaAdapter,
  standInForCaptcha,
  type CaptchaOptions,
  type CaptchaStandIn,
} from '../helpers/captcha';
import {
  actorConfig,
  ANONYMOUS_ACTOR,
  loadRuntime,
  projectPack,
  REPO_ROOT,
  sessionKind,
  type QaRuntime,
  type SessionKind,
} from '../helpers/config';
import { attachJson } from '../helpers/evidence';
import type { HeldRequests } from '../helpers/held-requests';
import {
  loadSimulatedState,
  simulateContext,
  simulatedRequests,
  simulatedSession,
} from '../helpers/simulated-session';
import { blockThirdParties } from '../helpers/network';
import {
  checkOptions,
  HEALTH_ANNOTATION,
  HEALTH_NOTES_ANNOTATION,
  healthNotes,
  healthReport,
  healthVerdict,
  watchPageHealth,
  type PageHealthGuard,
  type PageHealthOptions,
} from '../helpers/page-health';
import type { RedactionPolicy } from '../helpers/redact';
import { ALLURE_RESULTS } from '../helpers/run-options';
import {
  compareWithKnownGaps,
  evaluate,
  headerReport,
  loadHeaderBaseline,
  recordedResponses,
  recordResponses,
  type HeaderComparison,
} from '../helpers/security-headers';
import {
  compareThirdParties,
  loadThirdParties,
  recordThirdParties,
  thirdPartiesOf,
  thirdPartyReport,
  type ThirdPartyComparison,
} from '../helpers/third-parties';
import { newApiContext, type ApiContextOptions } from '../helpers/api-context';
import { MailCatcher } from '../helpers/mail-catcher';
import { applyCaseMeta, caseIdentity } from '../helpers/case-meta';
import { notePageProblems, settleIntermittentGaps } from '../helpers/intermittent-gap';
import { productionRefusal } from '../helpers/preflight';
import { FIXTURE_TIMEOUT_MS, SettingKeeper, type SharedSetting } from '../helpers/shared-settings';
import { failRegardless } from '../helpers/test-verdict';
import { BlockedWriteError, WriteGuard } from '../helpers/write-guard';
import { dropPageSnapshots, recordingProblem, visualRefusal } from '../helpers/page-evidence';
import { rememberPatterns, rememberSecret } from '../helpers/run-secrets';
import { rememberSession } from '../helpers/storage-secrets';
import { standInFor } from '../scripts/lib/faults.mjs';
import { readSavedSession } from '../scripts/lib/saved-session.mjs';
import { PRODUCTION_ANNOTATION, productionWriteNote } from '../scripts/lib/production.mjs';
import { RUN_ID_VARIABLE } from '../scripts/lib/log.mjs';
import { SETTINGS_DIR } from '../scripts/lib/setting-holds.mjs';
import { FAULT_LANE_ENV } from '../scripts/lib/tags.mjs';
import { allowedWrites } from '../scripts/lib/write-policy.mjs';
import {
  fitViewportToContent,
  imagesLoaded,
  screenshotOptions,
  SCREENSHOT_TIMEOUT_MS,
} from '../helpers/visual';
import {
  budgetFor,
  DEFAULT_SAMPLES,
  measureVisits,
  medians,
  vitalsReport,
  type Visit,
  type VitalsBudget,
} from '../helpers/web-vitals';

export { expect };

/** The annotation that says how an actor of the case got its session. */
export const SESSION_ANNOTATION = 'session';

export interface Actor {
  role: string;
  page: Page;
  context: BrowserContext;
  /** The pack's base URL with the same session as the page. */
  api: APIRequestContext;
  /**
   * The account behind the role; null for `anonymous`, for a session a person saved and for a
   * simulated one.
   */
  account: Account | null;
}

export interface CoreTestFixtures {
  /** Automatic: what the run may keep of its pages (helpers/page-evidence.ts). */
  evidence: void;
  /**
   * Automatic: the case identity and labels of the results (helpers/case-meta.ts), and the verdict of
   * a case armed for an intermittent defect (helpers/intermittent-gap.ts).
   */
  caseMeta: void;
  /**
   * Automatic: fails the test for the writes the guard stopped, after every other fixture closed. In
   * production it also notes on the test the exception its writes run under (GATE-31).
   */
  stoppedWrites: void;
  actor: (role?: string, options?: ActorOptions) => Promise<Actor>;
  /** The contexts and API clients the test opened, for a teardown that needs its body to stop. */
  bodyClients: BodyClients;
  settings: {
    /**
     * Save a setting of the role's shared account before the case changes it, and put it back when
     * the test ends, however it ends (`helpers/shared-settings.ts`, CORE-28). Returns the saved
     * value. Refuses when the environment does not write, when another case or run on this machine
     * is changing settings of the account, and when an earlier run left this setting changed. The
     * test fails when the setting could not be put back.
     */
    keep<T>(setting: SharedSetting<T>, options?: { role?: string }): Promise<T>;
  };
  captcha: {
    /**
     * Put the stand-in of the pack's CAPTCHA on a page before it opens the login. The case solves,
     * expires or fails the widget, and says what the login answers; the login is never sent.
     */
    standIn(page: Page, options: CaptchaOptions): Promise<CaptchaStandIn>;
  };
  pageHealth: PageHealthOptions;
  a11y: {
    expectNoNewViolations(
      page: Page,
      options?: { include?: string[]; exclude?: string[] },
    ): Promise<BaselineComparison>;
  };
  securityHeaders: {
    /**
     * Check the responses of the pack's origin this page received since it opened (documents, and
     * the cookies documents and XHR or fetch answers set) against the pack's known gaps. Fails on a
     * new gap, and when the page loaded no document of the pack.
     */
    expectNoNewGaps(page: Page): Promise<HeaderComparison>;
  };
  thirdParties: {
    /**
     * Check the scripts, frames and origins of others this page asked for since it opened against
     * the pack's list. Fails on one the list does not hold, on a script without `integrity`, and
     * when no route is open.
     */
    expectNoneNew(page: Page): Promise<ThirdPartyComparison>;
  };
  visual: {
    /**
     * Compare with the baseline. `wholePage` grows the viewport to the content's height first, so
     * the screenshot holds what lies below the fold too (`fitViewportToContent`).
     */
    expectToMatch(
      target: Page | Locator,
      name: string,
      mask?: Locator[],
      options?: { wholePage?: boolean },
    ): Promise<void>;
    /**
     * Assert that the target differs from an existing baseline, such as another account's view of
     * a designed page. Fails when it matches and when there is no baseline, and never writes one,
     * even when baselines are being updated.
     */
    expectNotToMatch(
      target: Page | Locator,
      name: string,
      mask?: Locator[],
      options?: { wholePage?: boolean },
    ): Promise<void>;
  };
  /**
   * The mail the pack's application sent, from the mail catcher qa-config names for the pack in
   * this environment (`helpers/mail-catcher.ts`): only addresses on a reserved domain, and every token a
   * link carries is redacted from the run's artifacts. Fails when the environment names none.
   */
  mail: MailCatcher;
  vitals: {
    /**
     * Visit a page several times, each in a new context of `role` (anonymous by default), and
     * fail when the median LCP, CLS or INP is over the budget qa-config gives the pack for this
     * device project. `visit.load` opens the page and waits until it is ready; once its largest
     * paint has settled, `visit.interact` acts on it for INP without changing data (opening a
     * menu, focusing a field). Skips, with the reason, when the environment gives no budget or the
     * engine lacks an entry type the metrics need.
     */
    expectWithinBudget(
      subject: string,
      visit: Visit,
      options?: { role?: string },
    ): Promise<{ budget: VitalsBudget; medians: ReturnType<typeof medians> }>;
  };
}

export interface ActorOptions {
  /**
   * Sign in an account created for this test alone instead of the worker's shared one. Only a
   * provisioned role can: a case that adds addresses, orders or settings to its account would
   * otherwise change what the other cases of the worker see.
   */
  fresh?: boolean;
  /** With `fresh`, the account to create and sign in, for a case that needs particular data. */
  account?: Account;
}

export interface CoreWorkerFixtures {
  qa: QaRuntime;
  app: AppPack;
  authDir: string;
  settingsDir: string;
  /** Where the results of earlier runs are, which an intermittent gap counts itself in. */
  resultsDir: string;
  writeGuard: WriteGuard;
  redaction: RedactionPolicy & { knownSecrets: string[] };
  sessions: {
    get(role: string): Promise<Session>;
    fresh(role: string, built?: Account): Promise<Session>;
  };
}

// What a new context needs from the project to look like the device the project emulates.
const CONTEXT_KEYS = [
  'baseURL',
  'viewport',
  'screen',
  'userAgent',
  'deviceScaleFactor',
  'isMobile',
  'hasTouch',
  'locale',
  'timezoneId',
  'colorScheme',
  'extraHTTPHeaders',
  'ignoreHTTPSErrors',
] as const;

function projectContextOptions(testInfo: TestInfo): Partial<PlaywrightTestOptions> {
  const use = testInfo.project.use as Record<string, unknown>;
  return Object.fromEntries(
    CONTEXT_KEYS.filter((key) => use[key] !== undefined).map((key) => [key, use[key]]),
  );
}

/**
 * Fail the test with the guard's findings, unless the test switched the guard off. A test that
 * already failed keeps its own error, and a case armed with `knownGap` keeps its own verdict and
 * carries the report as an annotation (`healthVerdict`); the findings are attached either way. What
 * the guard only notes, such as a report-only policy, is an annotation of its own on any test.
 */
async function verifyHealth(
  guard: PageHealthGuard,
  options: PageHealthOptions,
  testInfo: TestInfo,
  writeGuard: WriteGuard,
  held?: HeldRequests,
) {
  if (options.off) return;
  const notes = healthNotes(guard.notes());
  if (notes) testInfo.annotations.push({ type: HEALTH_NOTES_ANNOTATION, description: notes });
  // A stopped write is a failed request, and often an error the page logs: the write guard reports
  // the cause, without the address's query.
  if (writeGuard.stoppedAny || held?.stoppedAny) return;
  const problems = await guard.problems();
  notePageProblems(testInfo, problems);
  if (problems.length > 0) await attachJson(testInfo, 'page-health', problems);
  const report = healthReport(problems);
  const verdict = healthVerdict(report, testInfo);
  if (verdict === 'fail') throw new Error(report ?? '');
  if (verdict === 'note') {
    testInfo.annotations.push({ type: HEALTH_ANNOTATION, description: report ?? '' });
  }
}

/**
 * What a test's body acts through. A body that timed out keeps running while the fixtures are torn
 * down; once these are closed, and what it opens from then on closes at once, it changes nothing more.
 */
export class BodyClients {
  readonly #closers: (() => Promise<void>)[] = [];
  #over = false;

  async add(close: () => Promise<void>): Promise<void> {
    if (this.#over) await close();
    else this.#closers.push(close);
  }

  async closeAll(): Promise<void> {
    this.#over = true;
    await Promise.all(this.#closers.map((close) => close().catch(() => undefined)));
  }
}

/** What opening a signed-in context takes from the fixtures. */
type SessionSources = Pick<
  PlaywrightTestArgs & PlaywrightWorkerArgs & CoreWorkerFixtures,
  'browser' | 'playwright' | 'qa' | 'app' | 'sessions' | 'writeGuard'
>;

interface OpenedSession {
  context: BrowserContext;
  page: Page;
  api: APIRequestContext;
  account: Account | null;
  kind: SessionKind | null;
  /** The requests of a simulated session. */
  held?: HeldRequests;
  close(): Promise<void>;
}

/** Open a context and an API client signed in as a role, on the project's device. */
async function openSession(
  { browser, playwright, qa, app, sessions, writeGuard }: SessionSources,
  provider: ActorProvider,
  testInfo: TestInfo,
  role: string,
  { fresh = false, account }: ActorOptions = {},
): Promise<OpenedSession> {
  // In a fault run another account stands in for the role (ADR 0017). The session goes by the
  // stand-in's own name, so its state on disk is never taken for the role's.
  const signedInAs = standInFor(role, process.env[FAULT_LANE_ENV]);
  const session =
    role === ANONYMOUS_ACTOR
      ? null
      : await (fresh ? sessions.fresh(signedInAs, account) : sessions.get(signedInAs)).catch(
          (error: unknown) => {
            // A shared session fails once and is refused to every later test: each of them learns
            // that it was a write.
            if (error instanceof BlockedWriteError) writeGuard.note(error.write);
            throw error;
          },
        );
  const context = await browser.newContext({
    ...projectContextOptions(testInfo),
    baseURL: `${qa.baseUrl}/`,
    storageState: session?.signedIn.storageState,
    ...(writeGuard.on ? { serviceWorkers: 'block' as const } : {}),
  });
  await writeGuard.guardContext(context, `${qa.baseUrl}/`);
  await context.addCookies(contextCookies(app, qa.baseUrl));
  await blockThirdParties(context, app.third_party_hosts ?? []);
  await provider.prepareContext?.(context, qa);
  for (const { origin, items } of session?.signedIn.sessionStorage ?? []) {
    await context.addInitScript(
      ({ origin: target, entries }) => {
        if (location.origin !== target) return;
        for (const [name, value] of entries) sessionStorage.setItem(name, value);
      },
      { origin, entries: Object.entries(items) },
    );
  }
  const held =
    session?.kind === 'simulated'
      ? simulatedRequests({
          role,
          pack: qa.pack,
          baseUrl: qa.baseUrl,
          state: loadSimulatedState(app.dir, signedInAs),
          answers: provider.simulate?.({ qa, role: signedInAs }) ?? [],
        })
      : undefined;
  const api = await newApiContext(
    playwright,
    {
      baseURL: `${qa.baseUrl}/`,
      storageState: session?.signedIn.storageState,
      extraHTTPHeaders: session?.signedIn.apiHeaders,
    },
    writeGuard,
  );
  // After the pack prepared the context, so its answers are asked before any other route.
  if (held) await simulateContext(held, context, api);
  const page = await context.newPage();
  return {
    context,
    page,
    api,
    kind: session?.kind ?? null,
    held,
    account: session?.account ?? null,
    async close() {
      writeGuard.closing(context);
      await api.dispose();
      await context.close();
    },
  };
}

/** The `test` of a pack: the core fixtures with the pack's way of signing actors in. */
export function createTest(provider: ActorProvider) {
  return base.extend<CoreTestFixtures, CoreWorkerFixtures>({
    // The first of the automatic fixtures, so the last to end: every error of the case is known.
    evidence: [
      async ({ redaction: _hidden, trace, screenshot, video }, use, testInfo) => {
        const problem = recordingProblem({ trace, screenshot, video });
        if (problem) throw new Error(problem);
        await use();
        dropPageSnapshots(testInfo);
      },
      { auto: true },
    ],
    caseMeta: [
      async ({ app, resultsDir }, use, testInfo) => {
        await applyCaseMeta(app, testInfo);
        await use();
        // Every other fixture of the case has ended, so nothing fails it after this verdict.
        await settleIntermittentGaps(testInfo, caseIdentity(app, testInfo.title), resultsDir);
      },
      { auto: true },
    ],
    qa: [
      async ({}, use, workerInfo) => use(loadRuntime(projectPack(workerInfo.project))),
      { scope: 'worker' },
    ],
    app: [
      async ({ qa }, use) => use(loadAppPack(join(REPO_ROOT, 'apps', qa.pack))),
      { scope: 'worker' },
    ],
    authDir: [join(REPO_ROOT, '.auth'), { scope: 'worker', option: true }],
    settingsDir: [SETTINGS_DIR, { scope: 'worker', option: true }],
    resultsDir: [join(REPO_ROOT, ALLURE_RESULTS), { scope: 'worker', option: true }],
    writeGuard: [
      async ({ qa, app }, use) => {
        const refusal = productionRefusal(qa);
        if (refusal) throw new Error(refusal);
        const guard = new WriteGuard({
          allowed: allowedWrites(qa.writes, app.writes),
          mode: qa.writes,
          environment: qa.environment,
          pack: qa.pack,
        });
        await use(guard);
        // What the end of the worker tried, such as removing an account, belongs to no test.
        const report = guard.takeReport();
        if (report) throw new Error(report);
      },
      { scope: 'worker' },
    ],
    stoppedWrites: [
      async ({ writeGuard, qa }, use, testInfo) => {
        const note = productionWriteNote({ ...qa, exception: qa.productionException });
        if (note) testInfo.annotations.push({ type: PRODUCTION_ANNOTATION, description: note });
        await use();
        const report = writeGuard.takeReport();
        if (report) failRegardless(testInfo, report);
      },
      { auto: true },
    ],
    redaction: [
      async ({ app }, use) => {
        const patterns = app.evidence_patterns ?? [];
        rememberPatterns(patterns);
        await use({
          secretKeys: app.secret_keys ?? [],
          identityFields: app.identity_fields ?? [],
          knownSecrets: [],
          patterns,
        });
      },
      { scope: 'worker' },
    ],
    sessions: [
      async ({ qa, app, authDir, redaction, playwright, writeGuard }, use, workerInfo) => {
        const openApi = (options: ApiContextOptions) =>
          newApiContext(playwright, options, writeGuard);
        const api = await openApi({ baseURL: `${qa.baseUrl}/` });
        const store = sessionStore({
          provider,
          contextOf: (role) => ({ api, openApi, qa, role, worker: workerInfo.workerIndex }),
          configOf: (role) => actorConfig(qa, role),
          learn(secrets) {
            redaction.knownSecrets.push(...secrets);
            // The redaction reporter removes them from Playwright's own artifacts after the run.
            for (const secret of secrets) rememberSecret(secret);
          },
          learnSession: (signedIn) => rememberSession(signedIn, redaction),
          saved(role) {
            const { session, problem } = readSavedSession({
              authDir,
              environment: qa.environment,
              pack: qa.pack,
              role,
              settings: app.saved_session,
            });
            if (problem !== null) throw new Error(problem);
            const { storageState, sessionStorage } = session;
            return { storageState, sessionStorage } satisfies SignedIn;
          },
          simulated: (role) => simulatedSession(loadSimulatedState(app.dir, role), qa.baseUrl),
          write(role, signedIn) {
            const file = storageStatePath(authDir, qa, role, workerInfo.workerIndex);
            mkdirSync(dirname(file), { recursive: true });
            // The session storage goes into the file too, so a tool that walks as this role
            // (app:map --actor) restores the whole session; Playwright reads only cookies and
            // origins.
            writeFileSync(
              file,
              JSON.stringify({
                ...signedIn.storageState,
                sessionStorage: signedIn.sessionStorage ?? [],
              }),
            );
            return file;
          },
        });
        try {
          await use({
            get: (role) => store.get(role),
            fresh: (role, built) => store.fresh(role, built),
          });
        } finally {
          try {
            await store.close();
          } finally {
            await api.dispose();
          }
        }
      },
      { scope: 'worker' },
    ],

    pageHealth: [{}, { option: true }],
    // Playwright does not intercept what a service worker sends, so none runs under the guard.
    serviceWorkers: async ({ serviceWorkers, writeGuard }, use) =>
      use(writeGuard.on ? 'block' : serviceWorkers),
    request: async ({ request, baseURL, writeGuard, bodyClients }, use) => {
      await bodyClients.add(() => request.dispose());
      await use(writeGuard.guardApi(request, baseURL));
    },
    context: async (
      { context, baseURL, serviceWorkers, qa, app, writeGuard, bodyClients },
      use,
    ) => {
      if (writeGuard.on && serviceWorkers !== 'block') {
        throw new Error(
          `serviceWorkers is '${serviceWorkers}', but the environment "${qa.environment}" limits ` +
            'writes and the guard cannot see what a service worker sends (ADR 0019).',
        );
      }
      await writeGuard.guardContext(context, baseURL);
      await context.addCookies(contextCookies(app, qa.baseUrl));
      await blockThirdParties(context, app.third_party_hosts ?? []);
      await provider.prepareContext?.(context, qa);
      await bodyClients.add(async () => {
        writeGuard.closing(context);
        await context.close();
      });
      await use(context);
      writeGuard.closing(context);
    },
    page: async ({ page, pageHealth, qa, app, writeGuard }, use, testInfo) => {
      checkOptions(pageHealth);
      const guard = watchPageHealth(page, pageHealth);
      recordResponses(page, qa.baseUrl);
      recordThirdParties(page, qa.baseUrl, app.app_map?.read_origins);
      await use(page);
      await verifyHealth(guard, pageHealth, testInfo, writeGuard);
    },

    actor: async (
      { browser, playwright, qa, app, sessions, pageHealth, writeGuard, bodyClients },
      use,
      testInfo,
    ) => {
      checkOptions(pageHealth);
      const opened: { close(): Promise<void>; guard: PageHealthGuard; held?: HeldRequests }[] = [];
      const sources = { browser, playwright, qa, app, sessions, writeGuard };
      await use(async (role = qa.defaultActor, options: ActorOptions = {}) => {
        if (options.fresh && role === ANONYMOUS_ACTOR)
          throw new Error('The anonymous actor has no account.');
        if (options.account && !options.fresh)
          throw new Error('A built account needs an actor of its own: fresh.');
        const { close, held, kind, ...session } = await openSession(
          sources,
          provider,
          testInfo,
          role,
          options,
        );
        const how = `${role}: ${kind}`;
        const isNoted = testInfo.annotations.some(
          ({ type, description }) => type === SESSION_ANNOTATION && description === how,
        );
        if (kind && !isNoted)
          testInfo.annotations.push({ type: SESSION_ANNOTATION, description: how });
        const guard = watchPageHealth(session.page, pageHealth);
        recordResponses(session.page, qa.baseUrl);
        recordThirdParties(session.page, qa.baseUrl, app.app_map?.read_origins);
        opened.push({ close, guard, held });
        await bodyClients.add(close);
        return { role, ...session };
      });
      for (const { close, guard, held } of opened) {
        await verifyHealth(guard, pageHealth, testInfo, writeGuard, held).finally(close);
        const report = held?.takeReport();
        if (report) failRegardless(testInfo, report);
      }
    },

    captcha: async ({ app }, use, testInfo) => {
      const all: HeldRequests[] = [];
      await use({
        async standIn(page, options) {
          const adapter = await loadCaptchaAdapter(app.dir, app.captcha?.adapter);
          const { standIn, held } = await standInForCaptcha(page, adapter, options);
          all.push(held);
          return standIn;
        },
      });
      for (const held of all) {
        const report = held.takeReport();
        if (report) failRegardless(testInfo, report);
      }
    },

    bodyClients: async ({}, use) => use(new BodyClients()),
    settings: [
      async (
        { browser, playwright, qa, app, sessions, writeGuard, settingsDir, bodyClients },
        use,
        testInfo,
      ) => {
        const sources = { browser, playwright, qa, app, sessions, writeGuard };
        const keeper = new SettingKeeper({
          qa,
          dir: settingsDir,
          by: testInfo.title,
          run: process.env[RUN_ID_VARIABLE],
          async open(role) {
            if (role === ANONYMOUS_ACTOR)
              throw new Error('settings: the anonymous actor has no account to keep a setting of.');
            const session = await openSession(sources, provider, testInfo, role);
            if (session.kind === 'simulated') {
              await session.close();
              throw new Error(
                `settings: the simulated session of "${role}" has no setting to keep.`,
              );
            }
            // A person's session names no account; the role stands for the one they signed in with.
            return { ...session, account: session.account ?? { username: role, password: '' } };
          },
        });
        await use({
          keep: (setting, { role = qa.defaultActor } = {}) => keeper.keep(setting, role),
        });
        // After a timeout, and after a failure that left calls unfinished, the body is still running:
        // without its pages and clients it cannot change the setting again behind the restore.
        if (testInfo.status !== 'passed') await bodyClients.closeAll();
        const report = await keeper.restoreAll();
        if (report) failRegardless(testInfo, report);
      },
      { timeout: FIXTURE_TIMEOUT_MS },
    ],

    a11y: async ({ qa, app, redaction }, use, testInfo) => {
      const baselineFile = join(app.dir, 'a11y-known.json');
      const baseline = loadBaseline(baselineFile);
      await use({
        async expectNoNewViolations(page, options = {}) {
          const { route, violations, results } = await scan(
            page,
            { tags: qa.accessibilityTags, ...options },
            selectorsFor(baseline, routeOf(page.url())),
          );
          const comparison = compareWithBaseline(violations, baseline, route);
          await attachJson(testInfo, `axe ${route}`, { comparison, results }, redaction);
          const report = violationReport(comparison, baselineFile);
          if (report) throw new Error(report);
          return comparison;
        },
      });
    },

    securityHeaders: async ({ qa, app, redaction }, use, testInfo) => {
      const baselineFile = join(app.dir, 'headers-known.json');
      const baseline = loadHeaderBaseline(baselineFile);
      await use({
        async expectNoNewGaps(page) {
          const responses = await recordedResponses(page);
          if (responses === null) {
            throw new Error(
              'securityHeaders: this page is not recorded; use the page of the fixtures or an actor.',
            );
          }
          if (!responses.some((response) => response.kind === 'document')) {
            throw new Error(
              `securityHeaders: the page loaded no document of ${qa.baseUrl} yet; open a route first.`,
            );
          }
          const comparison = compareWithKnownGaps(evaluate(responses), baseline);
          // The comparison names rules, routes and cookies, never a header's or a cookie's value.
          await attachJson(testInfo, 'security headers', comparison, redaction);
          const report = headerReport(comparison, baselineFile);
          if (report) throw new Error(report);
          return comparison;
        },
      });
    },

    thirdParties: async ({ qa, app, redaction }, use, testInfo) => {
      const listFile = join(app.dir, 'third-parties-known.json');
      const list = loadThirdParties(listFile);
      await use({
        async expectNoneNew(page) {
          const found = await thirdPartiesOf(page);
          if (found === null) {
            throw new Error(
              'thirdParties: this page is not recorded; use the page of the fixtures or an actor.',
            );
          }
          if (!page.url().startsWith('http')) {
            throw new Error(`thirdParties: the page shows no route of ${qa.baseUrl} yet.`);
          }
          const comparison = compareThirdParties(found, list, routeOf(page.url()));
          await attachJson(testInfo, 'third parties', comparison, redaction);
          const report = thirdPartyReport(comparison, listFile);
          if (report) throw new Error(report);
          return comparison;
        },
      });
    },

    mail: async ({ qa, redaction }, use) => {
      if (!qa.mailCatcher) {
        throw new Error(
          `mail: ${qa.source} gives the pack "${qa.pack}" no mail catcher in the environment ` +
            `"${qa.environment}" (app.environments.${qa.environment}.packs.${qa.pack}.mail_catcher).`,
        );
      }
      await use(
        new MailCatcher(qa.mailCatcher, {
          // A link's token signs whoever holds it in: the run's artifacts are redacted of it.
          onSecret(value) {
            redaction.knownSecrets.push(value);
            rememberSecret(value);
          },
        }),
      );
    },

    visual: async ({ app }, use, testInfo) => {
      const expectScreenshot = async (
        target: Page | Locator,
        name: string,
        mask: Locator[],
        wholePage: boolean,
        negated: boolean,
      ) => {
        const refusal = visualRefusal();
        if (refusal) testInfo.skip(true, refusal);
        const page = 'page' in target ? target.page() : target;
        const restore = wholePage ? await fitViewportToContent(page) : undefined;
        // After the resize, so the images a taller viewport brings into view are loaded too.
        await imagesLoaded(page);
        const options = {
          ...screenshotOptions(app, mask),
          // WebKit takes longer than the default 5 s to render two equal shots of a tall page, or
          // of a page at twice the pixels.
          timeout: SCREENSHOT_TIMEOUT_MS,
        };
        try {
          // The negated form fails on a missing baseline and never writes one, in any update mode.
          if (negated) await expect(target as Page).not.toHaveScreenshot(name, options);
          else await expect(target as Page).toHaveScreenshot(name, options);
        } finally {
          await restore?.();
        }
      };
      await use({
        expectToMatch: (target, name, mask = [], { wholePage = false } = {}) =>
          expectScreenshot(target, name, mask, wholePage, false),
        expectNotToMatch: (target, name, mask = [], { wholePage = false } = {}) =>
          expectScreenshot(target, name, mask, wholePage, true),
      });
    },

    vitals: async ({ actor, qa, redaction }, use, testInfo) => {
      await use({
        async expectWithinBudget(subject, visit, { role = ANONYMOUS_ACTOR } = {}) {
          const device = String(testInfo.project.metadata?.device ?? testInfo.project.name);
          const config = qa.performance?.web_vitals;
          const at = `${qa.source} app.environments.${qa.environment}.packs.${qa.pack}.performance.web_vitals`;
          const budget = budgetFor(config, device);
          const signedInAs = actorConfig(qa, role);
          const kind = signedInAs ? sessionKind(signedInAs) : 'form';
          if (budget === null) testInfo.skip(true, `no web vitals budget for ${device} in ${at}`);
          const kept = budget as VitalsBudget;
          let engine = 'this engine';
          const outcome = await measureVisits(
            async () => {
              const opened = await actor(role);
              engine = opened.context.browser()?.browserType().name() ?? engine;
              return opened;
            },
            visit,
            { samples: config?.samples ?? DEFAULT_SAMPLES, interaction: kept.inp_ms !== undefined },
          );
          if ('missing' in outcome) {
            testInfo.skip(
              true,
              `${engine} on ${device} has no PerformanceObserver entry type ${outcome.missing.join(', ')}, so it cannot measure LCP, CLS and INP; the Chromium projects measure them`,
            );
            throw new Error('unreachable: the test was skipped');
          }
          const middle = medians(outcome.samples);
          await attachJson(
            testInfo,
            `web vitals ${subject}`,
            {
              // What was measured, so a later run is compared with this one (ADR 0018).
              environment: qa.environment,
              pack: qa.pack,
              route: subject,
              role,
              // Invented data hides what real data shows, so the two are never compared.
              ...(kind === 'form' ? {} : { session: kind }),
              device,
              budget: kept,
              medians: middle,
              samples: outcome.samples,
            },
            redaction,
          );
          const report = vitalsReport(`${subject} on ${device}`, outcome.samples, kept);
          if (report) throw new Error(report);
          return { budget: kept, medians: middle };
        },
      });
    },
  });
}
