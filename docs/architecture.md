# Architecture

The design of the framework: what it is for, the decisions taken and why, and how the parts fit.
Recorded decisions with alternatives live in [`adr/`](adr/README.md); the roadmap, the open work
and the acceptance criteria of each stage live in [`backlog.md`](backlog.md).

## Purpose

A generic framework for testing web user interfaces, the sibling of
[api-qa-agentic-framework](https://github.com/marceloancieta/api-qa-agentic-framework). It keeps the
same process and guardrails, applied to the browser:

- Five phases, each ending at a human review gate: intake → design → automate → publish → run.
- Design, execution and exploration never mix.
- Each application under test is an **app pack** in `apps/<pack>/`; the core never imports a pack.
- External systems sit behind adapters chosen in `qa-config`: test management (`allure-testops`,
  `allure-report`, `local`) and tracker (`jira`, `github`, `local`).
- Claude Code skills for phases, rules for guardrails, hooks for enforcement, agents for isolated
  reviews.

## Decisions

| Topic | Decision |
|---|---|
| Name | `web-qa-agentic-framework` (web, not native mobile) |
| A new project | `npm create web-qa@<version> <dir>`, without the framework's example packs ([ADR 0020](adr/0020-a-pack-owns-what-it-needs.md)) |
| Shared code | The generic parts (adapters, hooks, linters, libraries) live in this repository; a core shared with the sibling API framework is FUT-09 |
| App packs | One folder per application under test, which holds everything the pack needs ([ADR 0020](adr/0020-a-pack-owns-what-it-needs.md)); the framework's own examples are removed with one command; section 6 |
| v0.1 scope | Complete foundation: five phases, adapters, desktop and mobile projects, accessibility, visual regression in a container, network mocking, state injection |
| UI pattern | Page Object Model with components, role fixtures and optional flows. Screenplay is documented as a rejected alternative in the architecture ADR |
| Quality dimensions | Seven UI quality dimensions (section 6b). Each feature declares which apply and a linter checks it |
| Exploratory sessions | A third mode ([ADR 0013](adr/0013-exploration-mode.md)): the `qa-explore` skill runs a chartered, time-boxed session in a browser `npm run explore` guards and records, writing only on a disposable copy, and its sheet feeds intake. The intake template also accepts notes from manual exploration |
| Runtime | Node and TypeScript only; Playwright Test |
| License | Apache-2.0, with a NOTICE file ([ADR 0004](adr/0004-apache-2-license.md)) |
| Language | Everything in the repository is in English |
| Publishing | Nothing is pushed, published or made public without the owner's explicit approval |

## 1. Architecture and patterns

### 1.1 Tool: Playwright with TypeScript

| Criterion | Playwright | Cypress | WebdriverIO |
|---|---|---|---|
| Chromium, Firefox and WebKit | native | WebKit experimental | through drivers or a grid |
| Mobile emulation (viewport, touch, user agent, `isMobile`) | `devices` projects | viewport only | yes; Appium for native apps |
| HTTP requests in the same runner (state injection) | `APIRequestContext` | `cy.request`, queued with commands | separate library |
| Network interception | `page.route`, `routeFromHAR` | `cy.intercept` | limited, or CDP |
| Multiple tabs, origins and frames | yes | limited | yes |
| Parallel runs and sharding without a paid service | yes | orchestration is a paid service | yes |
| Auto-waiting and web-first assertions | yes | command retry | partial |
| Trace viewer (DOM, network, console per step) | yes | runner time travel | no |
| Visual and accessibility | built-in `toHaveScreenshot`; `@axe-core/playwright` | plugins | services |

Playwright with TypeScript. WebdriverIO would only win if native mobile apps were in scope; they
are not, and the name says so.

### 1.2 Pattern: Page Object Model with components, role fixtures and optional flows

- **Page objects** own locators and actions and return `Locator`s. They never assert.
- **Components** (header, navigation menu, dialogs, product card) are page objects for a part of a
  page, shared between pages.
- **Role fixtures** ("actors"): a fixture per role yields a browser context that is already signed in
  through an injected `storageState`, plus the pack's API client bound to the same user. "Actor" only
  names the fixture.
- **Flows** are optional business tasks (sign up, checkout) over pages and the API client. A flow is
  written only when the same sequence appears in two or more specs.
- **Journeys** are end-to-end cases across features (sign in, find, buy, see the order), kept in a
  journey registry of their own and tagged `@e2e`. They chain flows through the UI and prove their
  end through the API client; a pack keeps one to three
  ([registry rule](../.claude/rules/registry.md#journeys)).

| Criterion | Page objects only | Full Screenplay | Page objects + components + fixtures (+ flows) |
|---|---|---|---|
| Standard in Playwright with TypeScript | standard | minority (Serenity BDD, Serenity/JS) | standard plus Playwright's own idioms |
| Layer isolation | medium; pages grow large | high | high, enforced by `lint:layers` |
| Verbosity | low | high: a class per interaction and question | medium-low |
| Reuse across pages | poor without components | good | good |
| Several roles | manual login per test | actor with abilities | role fixture with an injected session |
| Checks that do not retry | low risk | high risk: one-shot questions such as `isVisible()` | low risk: web-first assertions stay in specs |

Screenplay is rejected for verbosity, one-shot questions that do not retry, the learning curve for
adopters, and Serenity/JS reporting that would compete with the adapters.

Layers, top to bottom:

```
specs        web-first assertions (expect(locator)...) and the case's orchestration
flows        optional business tasks over pages and api/
actors       role fixture: BrowserContext with storageState + api/ client of the same user
pages/       page objects and components: own locators and actions, return Locators,
components/    never assert
api/         the pack's clients that prepare and verify state (APIRequestContext)
mocks/       the pack's network handlers, built on the core helpers
core         helpers/ and fixtures/: config, actors, evidence, accessibility, visual, network,
             redaction, data. Never imports from apps/<pack>
```

Checked rules (`lint:layers`, `lint:harness`): no `page.locator`, `page.route` or CSS in specs; no
`expect` in page objects or mocks, nor in fixtures outside a function named `expect<Name>`; no page
in builders; no import of `apps/` from the core; no context a pack opens by itself, which the write
guard would not cover; no `waitForTimeout`; no XPath.

### 1.3 Repository layout

```
web-qa-agentic-framework/
  .claude/  rules/ skills/ agents/ hooks/ settings.json
  apps/<pack>/
    app.json                 the pack manifest; its keys are in the app-packs rule
    README.md
    docs/  app-notes.md  features/<feature>.md  app-map.json (tracked, generated)
           sessions/<date>-<slug>.md
    registry/<feature>.md
    rules/*.yaml             decision tables
    pages/  components/  flows/  api/  builders/  mocks/
    service/                 optional: the application the pack brings, in containers
    captcha/                 optional: the pack's own CAPTCHA adapters
    specs/
    visual/                  baselines per project, generated only in the container
    visual.css               optional: volatile parts hidden in every visual comparison
    design-tokens.json       optional: the design system's tokens the design cases compare with
    a11y-known.json          known violations with a tracker key and an expiry
    exposure-known.json      optional: what the server is known to hand out by mistake, the same way
    headers-known.json       known security header gaps, the same way
    session-known.json       optional: what a stolen session is known to be still good for, the same way
    structure-known.json     known gaps in the title, heading or main landmark of a route, the same way
    third-parties-known.json the scripts, frames and origins of others its pages load, the same way
    access.json              who may reach each route and API call of the app maps
    zap-known.json           accepted ZAP alerts with a tracker key, an expiry and a reason
    zap-requests.json        the requests the active ZAP lane attacks besides what it finds
    faults.json              optional: runs against known faults and the cases that must fail there
    fixtures.ts
  helpers/  fixtures/        core
  scripts/  lib/ tm/ tracker/ lint-*.mjs app-map.mjs scaffold-app.mjs ...
  docker/                    the pinned images of the lanes; a pack brings its own
  docs/  adr/ guides/ templates/ tracker/ architecture.md backlog.md onboarding.md
         repository-settings.md test-management.md
  schemas/qa-config.schema.json
  qa-config.example.json  playwright.config.ts  audit-known.json
```

`qa-config` is organised by app pack ([ADR 0008](adr/0008-per-pack-configuration.md)):

- `app.default_environment`, and `app.accessibility.tags` for axe
- `app.environments.<env>.projects`: the device projects the environment runs; `pairwise` and
  `locales` (section 2, [running tests](guides/running-tests.md))
- `app.environments.<env>.production`: marks a production environment whose name does not start with
  `prod`
- `app.environments.<env>.packs.<pack>`: `base_url`, `allow_writes`, `production_exception`,
  `security_scope` ([ADR 0022](adr/0022-declared-security-scope.md)),
  `recovery{command, ready_timeout_s}`, `actors{<role>: {account, ...}}`, `default_actor`,
  `mail_catcher` ([ADR 0014](adr/0014-codes-and-mail-from-test-channels.md)),
  `ci{shards, lanes, weekly}`, what a pipeline runs for the pack
  ([ADR 0020](adr/0020-a-pack-owns-what-it-needs.md)), and
  `performance{web_vitals, lighthouse}`, the budgets of the performance lanes
  ([ADR 0012](adr/0012-performance-lanes.md))
- `test_management` and `tracker`: the adapter each one uses, with its options; `policies`: the
  commit rules `git-policy` applies
- `quality_gate`: `pass_rate`, new accessibility violations per impact, visual differences,
  how much worse than an earlier run the web vitals may get before a review
  ([ADR 0018](adr/0018-web-vitals-against-the-previous-run.md)), and the `mutation` score of
  `npm run mutation`

## 2. Devices and selectors

- **Projects from qa-config:** `desktop-chromium`, `desktop-webkit`, `desktop-firefox`, `tablet`
  (iPad, WebKit), `mobile-chrome` (Pixel 7), `mobile-safari` (iPhone 14, WebKit), and `-landscape`
  variants for orientation. `playwright.config.ts` builds them; each environment picks which run
  (`local`: desktop Chromium and mobile Chrome; `ci`: six device projects). The catalog is
  `helpers/device-projects.json`. An environment marked `pairwise` (`ci`) stands for the whole
  catalog: config:check proves its projects realize every browser × form factor pair, and
  `npm run pairwise` spreads each pack's roles over them (`scripts/lib/run-matrix.mjs`). The a11y
  sweep follows that set there: each project sweeps the routes of the roles it is given
  (`pairwiseSkip` in `helpers/a11y-sweep.ts`), and the others are skipped with the reason.
- **Locator policy**, in the generation rule and in the linter: `getByRole` and `getByLabel`, then
  `getByTestId` (attribute set per pack in `app.json`, such as `data-test`), then `getByText`
  with a deliberate `exact`, then CSS only with a comment that says why. XPath and `nth-child` are
  rejected.
- **The responsive menu without duplicated specs:** a `NavigationMenu` component offers one API
  (`open(item)`, `items()`) and picks its strategy (visible bar or hamburger) from the **project**
  (`isMobile`, or the viewport width against the pack's `breakpoints`), never by probing visibility
  at run time. The spec is the same on every project.
- **Real differences in behaviour** are written in the feature contract doc and tagged
  `@desktop-only` or `@mobile-only`; each project filters them out with `grepInvert`, and the linter
  requires the registry case to state the reason.
- **Design:** pairwise over browser × device × role instead of the full product: a registry lists
  the runs of its pairwise cases under `pairwise`, and `lint-suite` pairwise-gap names a pair they
  leave out.

## 3. Visual regression and accessibility

**Visual regression without cross-OS noise**

- A `visual` lane that runs **only inside the official Playwright image pinned by digest**, the same
  version as `@playwright/test` (a gate checks they match). Outside the container the lane refuses to
  run and says why. One set of baselines, no OS suffix.
- Stability: `animations: 'disabled'`, `caret: 'hide'`, fonts installed in the image, every image in
  view loaded before the shot (`imagesLoaded`), dynamic regions masked by the page object (not the spec), a per-pack `stylePath` that hides volatile parts, a
  per-pack `maxDiffPixelRatio`. A case about a whole page grows the viewport to the content's height
  at the same width (`wholePage`), since layouts that scroll an inner box defeat a full-page
  screenshot.
- **Updating baselines is design, not execution:** only the automate phase regenerates them, with the
  diff images shown at its gate; the run phase never passes `--update-snapshots` (the lane rejects
  it).
- **The check is tested both ways:** a case can claim that a view differs from a baseline another step
  wrote (`visual.expectNotToMatch`), so an application with real differences proves the lane fails.

**Accessibility in the core workflow**

- An `a11y` fixture on `@axe-core/playwright`: `expectNoNewViolations(page, { include, exclude })`
  with the WCAG tags from qa-config (default `wcag2a`, `wcag2aa`, `wcag21a`, `wcag21aa`).
- **Per-pack baseline** (`a11y-known.json`): rule, target, tracker key, expiry. A new violation fails;
  a known one that disappeared is reported so it leaves the baseline.
- Two uses: a check inside `@a11y` cases, and an **a11y sweep** lane over the routes of
  every app map of the pack, each as the role it was walked as. The full axe result is attached as evidence; the quality gate counts new critical
  and serious violations (threshold in qa-config, default 0).

## 4. State injection and network mocking

**Preparing state without the UI**

- Each pack has `api/`, thin clients over `APIRequestContext`. The actor fixture creates the user
  through the API (unique per worker), signs in through the API, writes the `storageState` to
  `.auth/<env>/<pack>/<role>-<worker>.json` (ignored by git, guarded by `secret-guard`) and opens a
  context that is already signed in. Cleanup in `finally`, or the environment's `recovery`.
- An application with an API signs in through it and the token goes to storage; one without an API gets
  its session cookie and its `localStorage` injected. The pack's `app.json` `cookies` dismiss welcome
  and cookie banners, so no test clicks them away.
- Where a session works for one context only, such as a refresh cookie that is used once, the
  provider declares `singleUseSessions`, so the core keeps the account but signs in again for each
  context, and writes one unused session for the tools when the worker ends
  (`helpers/session-store.ts`).
- **Rule:** only the feature under test goes through the UI. One case per pack proves the UI login,
  with credentials created during the run, so no password ends up in a trace.
- Optional independent oracle: check through `api/` what the UI claims to have done; an error toast
  does not prove nothing changed.

**Network mocking**

- Core `network` helpers: `blockThirdParties(app.json third_party_hosts)`, `mockJson`,
  `failWith(status)`, `delay(ms)`, `offline()`, optional `routeFromHAR` (HAR files go through the
  secret scan and redaction).
- Specs call the pack's `mocks/` functions, never `page.route` directly.
- Mocked cases carry `@mocked`; the traceability check refuses an integration requirement covered
  only by mocked cases.
- Main use: error states (500, timeout, empty) that the real system does not produce on demand.

**What a run may write** ([ADR 0019](adr/0019-write-guard.md))

- Unless the environment's `allow_writes` is `true`, `helpers/write-guard.ts` aborts every write of the
  contexts and API clients the core opens, except the ones the pack declares in `app.json` `writes`,
  and the case fails naming the method and the path, whatever it expected.
- `"declared"` is the middle value, for an account or an environment other people use: the pack's
  declared changes pass and nothing else does.
- A production environment takes only `"declared"`, under an exception with its reason, who allowed it
  and its expiry (`scripts/lib/production.mjs`); `config:check`, the preflight and the fixtures refuse
  the rest, and the report names the exception a run used.
- A case that has to change a setting of an account other people use keeps it with the `settings`
  fixture (`helpers/shared-settings.ts`): the whole value is saved before the change, and put back and
  read again after the test, whether it passed, failed or timed out. The pack says how the setting is
  read and restored. A setting that could not be put back fails the case and stays on record.
- One process at a time changes settings of an account, and the next run's preflight names a setting
  an earlier run left changed (`scripts/lib/setting-holds.mjs`). Both work across the checkouts of
  one machine, not between machines.

## 5. CI that does not depend on a vendor, and the browser matrix

- **The contract is npm plus Docker:** `npm run gates`, `npm test -- --project=...`, the lanes
  (`visual`, `mocked`, `a11y`, `known-gap`, `destructive`, `flake`, `zap`, `zap-active`, `access`,
  `web-vitals`, `lighthouse`, `faults`), `npm run tm:report`. CI files only call these scripts:
  [`.github/workflows/ci.yml`](../.github/workflows/ci.yml) (primary) and the
  [`Jenkinsfile`](../Jenkinsfile) ([Jenkins](guides/jenkins.md): the same steps on one agent,
  Windows or Linux), checked by `scripts/__tests__/ci-files.test.mjs`. The web vitals lane runs
  with the other lanes of each change, and in GitHub Actions the quality gate also compares it with
  the last run on `main` ([ADR 0018](adr/0018-web-vitals-against-the-previous-run.md)); the
  flake lane, the Lighthouse lane ([ADR 0012](adr/0012-performance-lanes.md)) and the active ZAP lane
  ([ADR 0011](adr/0011-security-headers-and-zap-lane.md)) run weekly and on demand, outside the pipeline of each change, and so do the app map drift check
  ([`app-map-drift.yml`](../.github/workflows/app-map-drift.yml)) and the cited keys of a tracker
  reached over the network ([`cited-status.yml`](../.github/workflows/cited-status.yml)), and, only
  weekly, the optional model summary of the latest run's failures
  ([`triage-summary.yml`](../.github/workflows/triage-summary.yml),
  [ADR 0016](adr/0016-optional-triage-summary.md)). The fault
  lane ([ADR 0017](adr/0017-fault-lane.md)) runs by hand, in no CI job. `act`
  runs the GitHub jobs on a local machine before a workflow change is pushed
  ([the workflows on your machine](guides/running-tests.md#the-workflows-on-your-machine)).
- Jobs: gates → the packs, shards and lanes of the environment (`npm run ci:plan`,
  [ADR 0020](adr/0020-a-pack-owns-what-it-needs.md)), each application the pack brings started in
  compose, pinned by digest → the specs with `--shard=i/n` and the `blob` reporter (`QA_BLOB_REPORT=1`) → `npm run ci:merge` → quality gate over the merged report and
  the lanes' reports, one `QA_RUN_ID` for all of them → report to test management.
- Supply chain: every action of a workflow is pinned to a commit SHA; Dependabot proposes npm and
  action updates after a cooldown of 14 days ([`.github/dependabot.yml`](../.github/dependabot.yml));
  `npm run audit:deps` keeps `npm audit` clean in the gates job, against a list of advisories with
  no safe fix yet, each with a reason and an expiry ([`audit-known.json`](../audit-known.json)), and
  reports malware, which no list excuses. No dependency runs code when it is installed: the
  pipelines install with `npm ci --ignore-scripts`, and `npm run lint:install-scripts`, in the gates,
  fails on a package of the lockfile with an install script that
  [`install-scripts-known.json`](../install-scripts-known.json) does not name at that version;
  CodeQL scans the sources ([`.github/workflows/codeql.yml`](../.github/workflows/codeql.yml)).
  The gates scan the whole history for secrets, denylisted terms and the wording of every commit
  message.

<!-- framework-only:begin -->

- The package: `create-web-qa` is published from a release tag by
  [`.github/workflows/publish.yml`](../.github/workflows/publish.yml) with npm trusted publishing
  and provenance, after the owner approves it; the version is only staged, and reaches the registry
  when the owner approves it again on npm with two-factor authentication. The job installs no
  dependency. It waits for one that makes a project from the package and runs the project's gates
  (`npm run create:check`), and for one that updates a project of the last release
  (`npm run update:check`); the CI runs both on every change. Its source and tests are in
  `packages/create-web-qa/`.

<!-- framework-only:end -->

- Advisory review: on each pull request with the `ANTHROPIC_API_KEY` secret, Claude reads the diff
  against [`.github/pr-review-rubric.md`](../.github/pr-review-rubric.md), which leaves out what the
  gates check, and posts one comment (`npm run review:pr`,
  [`.github/workflows/pr-review.yml`](../.github/workflows/pr-review.yml)). It is not a required
  check and decides nothing.
- `workers` per pack in `app.json`: some systems under test do not tolerate parallel runs.
- The visual lane runs in the container both locally and in CI.

## 6. App packs

| Pack | Environment | Login / sign-up | State injection | Demonstrates |
|---|---|---|---|---|
| [`juice-shop`](../apps/juice-shop/README.md) | local Docker, image pinned by digest, `allow_writes: true`, `recovery` restarts it | yes / yes | REST API | all five phases, actors and roles, accessibility baseline on real data, mocking, destructive lane |
| [`saucedemo`](../apps/saucedemo/README.md) | public, `allow_writes: false` | yes, with variant users / no | cookie and `localStorage` | read-only pack, visual (`visual_user`), anti-flake (`performance_glitch_user`), `locked_out_user`, the fault lane (`problem_user`, `error_user`; [ADR 0017](adr/0017-fault-lane.md)) |
| [`spree`](../apps/spree/README.md) | local Docker, images pinned by digest, `allow_writes: true`, with a mail catcher | yes / no, staff are invited through the admin API | admin API, single-use sessions | authorization in the UI by role, password reset by email ([ADR 0014](adr/0014-codes-and-mail-from-test-channels.md)), design tokens and reduced motion ([ADR 0015](adr/0015-design-tokens-and-reduced-motion.md)) |

A project of its own starts with an empty table and adds a row for each pack.

Demo credentials, public or not, come from `.env`: each actor in qa-config names its variables
(`username_env`, `password_env`), a missing one fails by name before the run, and the values never
appear in specs or docs. `app.json` `secret_keys` and `identity_fields` name the fields redaction
hides, and `evidence_patterns` the formats.

## 6b. UI quality dimensions

**Enforced, not only written down:** the feature contract template carries a checklist of the seven
dimensions; each registry declares in its header which apply (or `n/a` with a reason), and
`lint-suite` fails when a declared dimension has no case. One tag per dimension, defined in the
single tag taxonomy (`scripts/lib/tags.mjs`): `@responsive`, `@perf`, `@security`, `@layout`,
`@navigation`, `@a11y`, `@content`. `@visual` (the visual lane) and `@i18n` (the locale projects)
say how a case runs rather than which dimension it covers.

| Dimension | Since v0.1 | Added later |
|---|---|---|
| **Responsiveness** | tablet and landscape projects; a "no horizontal scroll" check per breakpoint (`scrollWidth ≤ clientWidth`); visual per project | — |
| **Perceived performance** | loading indicators: a mock adds `delay(ms)` and the case checks the spinner appears and goes away; no flash of empty content | web vitals (LCP, CLS, INP) in Chromium with per-pack budgets in qa-config; a Lighthouse lane; `prefers-reduced-motion` emulated, and what still moves under it read with `helpers/motion.ts` ([ADR 0015](adr/0015-design-tokens-and-reduced-motion.md); animation smoothness cannot be measured reliably) |
| **Security in the UI** | password fields use `type=password` and the right `autocomplete`; generic login errors (no user enumeration); protected routes redirect without a session; after logout, Back shows no data; nothing sensitive in the URL or `localStorage`; injection payloads from the builders render as text | security headers (CSP, frame options, transport, cookies) per response, swept in every run against a baseline of known gaps; a ZAP baseline lane and an active one against disposable copies of local packs only, in a pinned container ([ADR 0011](adr/0011-security-headers-and-zap-lane.md)) |
| **Layout and design** | a **page health guard** on every test (opt-out with a reason): broken images, failed same-origin requests, static files of the application that answer 4xx (`isStaticFile` in `helpers/page-health.ts` tells them from API calls, and says what it cannot tell), console errors (with the fields of an error object they log), uncaught exceptions; a violation of a report-only Content Security Policy is only noted in the report; visual regression covers alignment | design-token checks on key components: colour, font, size and radius against the pack's `design-tokens.json`, compared as the browser renders them (`helpers/design-tokens.ts`, [ADR 0015](adr/0015-design-tokens-and-reduced-motion.md)) |
| **Navigation and interaction** | states through `toBeDisabled` and `toBeFocused`; hover and focus states in visual; Back and Forward, deep links, reload keeps state, a session across tabs | — |
| **Accessibility** | axe (colour contrast included) with a baseline; a keyboard helper (tab order by accessible name, visible focus, no focus traps); **ARIA snapshots** (`toMatchAriaSnapshot`) as a regression of what a screen reader announces | — |
| **Content handling** | builders with boundary and very long texts (injected through the API or mocks) plus an overflow check and visual | i18n: locale projects, one per entry of an environment's `locales` in qa-config (`<pack>-<device>-<locale>`, the device with that `locale` and `timezoneId`, running only the `@i18n` cases; `scripts/lib/locales.mjs`); pseudo-localization (+40 % text between markers, served over the application's own messages, with what no message produced listed by `helpers/pseudo-locale.ts`); right-to-left read from the rendered page (`helpers/direction.ts`: the document's direction, mirrored rows, the inline-start edge) |

**Also available:** controlled time with `page.clock` (session timeout, countdowns, dates) and file
upload and download. **Rejected in an ADR:** self-healing locators, because they hide defects.
**Added after v0.1:** TOTP two-factor login (the test generates the code), a mail
catcher pattern (Mailpit, [ADR 0014](adr/0014-codes-and-mail-from-test-channels.md)) for applications that verify by email, and the `qa-explore` skill
(chartered exploratory sessions whose findings feed intake, in a mode of their own,
[ADR 0013](adr/0013-exploration-mode.md)).

## 7. The five phases for a UI

| Phase | Skill | Produces | What is specific to a UI |
|---|---|---|---|
| 0 intake | `qa-intake` | `apps/<pack>/docs/features/<feature>.md` | The structural source is the **app map**, plus a story or issue (jira, github, local), an optional intake request and manual exploration notes |
| 1 design | `qa-design` | `apps/<pack>/registry/<feature>.md` | UI techniques: EP and BVA from form constraints, state transitions, decision tables, pairwise over devices |
| 2 automate | `qa-automate` | specs, pages, components, flows, mocks, baselines | Locators captured live, read-only; review by `ui-spec-reviewer`; baselines written only in the container |
| 3 publish | `qa-publish` | case definitions in test management | One definition per case, whatever the number of device projects |
| 4 run | `qa-run` | a reported run | One result per case, the worst of its devices; never touches baselines or specs |

- **App map**, the structural source of intake: `npm run app:map -- --pack <pack>` walks the
  application read-only (same origin, no form submission, login allowed) and records routes,
  landmarks, a summarized accessibility tree, forms with their HTML constraints (`required`,
  `maxlength`, `pattern`, `type`) and the endpoints seen on the network. It is tracked; its drift
  against the live application (a route, role, accessible name or form constraint that changed) is
  checked weekly by `npm run app:drift`
  ([app map drift](guides/running-tests.md#app-map-drift)).
- **A look**, for what the map does not show: `npm run app:look` opens one route as a role, uses its
  controls with every write aborted, and keeps what each step showed
  ([`modes.md`](../.claude/rules/modes.md)).
- **Modes for a UI:** design navigates and reads, plus the pack's login. Submitting forms or signing
  up in design is forbidden outside a spec run.
- **Feature contract doc for a UI:** source, routes, roles and entry state, elements by accessible
  name, business rules, validations, states (empty, loading, error, success), responsive
  differences, accessibility expectations, network dependencies, open questions.
- **Agents:** `spec-author`; `ui-spec-reviewer` (brittle locators, waits, assertions that cannot fail
  or pass by coincidence, layers, title against body) with evaluation fixtures;
  `behaviour-investigator` (requirement against observed UI, read-only).
- **Hooks:** `secret-guard` refuses and masks credentials, `git-policy` applies the commit rules of
  qa-config, `browser-guard` holds an agent's browser tools to the limits of design,
  `explore-guard` holds an agent to an open exploratory session, and `session-probe` checks each
  pack's URL and its login page.

## 8. Shared with the API framework

The framework shares its process, adapters, hooks and generic libraries with the sibling
[api-qa-agentic-framework](https://github.com/marceloancieta/api-qa-agentic-framework); extracting a
core both use is FUT-09 in the [backlog](backlog.md).
