---
paths:
  - 'apps/**'
---

# Generation: from an approved case to a spec

How an approved registry case becomes code in a pack. The layers and their reasons are in ADR 0005,
the locator order in ADR 0007; the framework's repository has the
[worked example](https://github.com/marceloancieta/web-qa-agentic-framework/tree/main/apps).

## Where things go

| Concern | Lives in | A spec... |
|---|---|---|
| Locators and actions | `pages/`, and `components/` for a part of a page several pages share | asserts on the `Locator`s a page object returns; never builds one (`lint-layers` spec-builds-locator) |
| A signed-in user | the pack's role fixtures (`customer`) or `actor(role)`; `actor(role, { fresh: true })` for an account of the case's own | starts signed in; only the case about the login form goes through it |
| A user only a person can sign in | the same `actor(role)`; qa-config says whether the role's session is `saved` or `simulated` (`docs/guides/signing-in.md`) | works as with any actor, except that `account` is null; carries `@mocked` when its claim depends on an answer of a simulated session |
| A login page with a CAPTCHA | the `captcha` fixture: `captcha.standIn(page, { login })` before the page opens (`helpers/captcha.ts`) | solves, expires or fails the widget; carries `@mocked` |
| State before and after | `api/` clients bound to the actor's session | prepares data and checks what the UI claims through them; never sends HTTP itself (`lint-layers` spec-sends-request) |
| A setting of an account others use | the `settings` fixture over a `SharedSetting` in `api/` (`helpers/shared-settings.ts`): how it is read, and the steps that restore it | calls `settings.keep(setting, { role })` before the change; never restores in the body or an `afterEach`, which a timeout cuts short |
| Data | `builders/`, unique per run, with boundary and very long texts | never types an email or a password |
| Answers the application will not give on demand (500, timeout, empty) | `mocks/`, over `helpers/network.ts` (`mockJson`, `failWith`, `delay`, `hold`, `offline`, `blockThirdParties`) | calls a mock by name and carries `@mocked`; never calls `page.route` (`lint-layers` spec-routes-network) |
| A business task used by two or more specs | `flows/` | calls the flow; a flow does not assert |
| Combinations of conditions | `rules/<case id>.yaml` decision tables | iterates `loadDecisionTable` (`scripts/lib/decision-table.mjs`), one step per combination |
| Accessibility | the `a11y` fixture: `a11y.expectNoNewViolations(page)` against `a11y-known.json` | scans the state the case is about, after it settles |
| Security headers | the `securityHeaders` fixture: `securityHeaders.expectNoNewGaps(page)` against `headers-known.json`, over every response of the pack's origin the page received; each pack's `apps/<pack>/specs/security/headers.spec.ts` already sweeps its documents | checks the page after the step whose answer the case is about |
| The life of a session: logout, password change, a new token at login, expiry, a request from another site, OAuth `state` and `redirect_uri` | the checks of `helpers/session-life.ts` over the pack's `SessionLife` (`apps/<pack>/api/session-life.ts`), in `apps/<pack>/specs/security/session.spec.ts`, against `session-known.json`; they send inside the `security_scope` (ADR 0022) | covers only what the page shows of it, such as the login that opens after a logout |
| Code and services of other origins | the `thirdParties` fixture: `thirdParties.expectNoneNew(page)` against `third-parties-known.json`, over everything the page asked since it opened; the accessibility sweep checks every route of the app maps | checks the page after the step that loads the code, such as opening a payment form |
| A protected page whose access check fails | `helpers/fail-closed.ts`: `failClosedProblems(page, { decides, open, protects })`, with the URL from the pack's `mocks/` and the locators from the page object; it opens the page with the real answer first, then with the deciding call failing, timing out, held and malformed | carries `@mocked` and `@security`; asserts the problems are `[]`; its title speaks of what the page shows, since the server is proven by `lanes:access` |
| Visual | the `visual` fixture: `visual.expectToMatch(target, name, mask, { wholePage })`; masks belong to the page object; `wholePage` when the case claims more than the first screen; `visual.expectNotToMatch` with the same arguments when the case claims a view differs from a baseline another step wrote | carries `@visual`; runs only in the visual lane |
| Keyboard, overflow, time, files | `helpers/keyboard.ts`, `helpers/layout.ts`, `helpers/time.ts`, `helpers/files.ts` | asserts on what they return |
| The content of a downloaded CSV | `csvProblems(text, { separator, columns })` and `readCsv` in `helpers/files.ts`; the separator and the columns are the pack's | asserts the problems are `[]`, then the values the case claims; a name and a size alone pass for a file that holds only its header |
| A table or a list that sorts | `helpers/table-sort.ts`: a page object gives the column with `tableColumn(table, header)` or `listColumn(cells, activate)`; the format of its dates, or a function for any other kind of value, is the pack's | calls `expectSorts(column, { direction, as })` once per direction; `aria-sort` alone proves the arrow, not the rows. In a table with pages it proves the order of the page shown |
| Two-factor codes | `helpers/totp.ts` (RFC 6238), from the secret of an account the case created; `freshTotp` when the code must stay in its step until the server reads it | types a code it made, never one written in the spec |
| Design tokens | `helpers/design-tokens.ts` (ADR 0015): `loadDesignTokens` on the pack's `design-tokens.json`, then `tokenMismatches(component, { property: token }, tokens)` | asserts the mismatches are `[]`; the property-to-token map is the case's expected result, never read from the page |
| Reduced motion | `reducedMotion: 'reduce'` through `test.use` or `page.emulateMedia`, then `helpers/motion.ts`: `motionOf(locator, { subtree })`, `pageMotion(page)`, and `animationsOf(locator, { subtree })` for an animation that is not motion, such as a pulse (ADR 0015) | shows the motion without the preference before it claims the preference removes it |
| A language and a time zone | a locale project (qa-config `locales`): the case carries `@i18n` and runs only there, with the project's `locale` and `timezoneId` (`testInfo.project.metadata.locale`) | asserts what that language and zone show: formatted dates, numbers and currency, the translated texts |
| Pseudo-localization | `helpers/pseudo-locale.ts`: a pack handler in `mocks/` serves the application's messages with `servePseudoLocalized(page, url)`; `untranslatedTexts(scope, { ignore })` lists what no message produced, and `clippedText` and `textSpill` (`helpers/layout.ts`) measure what the longer text breaks | carries `@mocked`; asserts the handler served the messages, then that the lists are empty or name the known gaps |
| Right-to-left | `helpers/direction.ts`: `documentDirection(page)`, `directionOf(locator)`, `leftToRight(items)` and `inlineStartInset(locator, dir)` | asserts the document is `rtl`, that a row reads mirrored (`leftToRight` is the reverse of the reading order) and that start-aligned controls sit at the right |
| Mail the application sent | the `mail` fixture (`helpers/mail-catcher.ts`, ADR 0014) over the mail catcher qa-config names for the pack: `waitForMessage(address, { subject })`, then `linkMatching(message, pattern)` | reads only the mail of an address its builder made, and follows the link as the person would; never asks the application for the token |

## Locators

In page objects and components, in this order (ADR 0007, checked by `lint-harness`):

1. `getByRole` with the accessible name, `getByLabel` for form fields.
2. `getByTestId`, with the attribute the pack's `app.json` declares.
3. `getByText` with a deliberate `exact` (text-without-exact), or a regular expression.
4. CSS, only with a comment on the line or the two above that says why nothing above works
   (css-without-reason).

XPath is refused (xpath-locator), and so is a position without a comment saying why the position is
the identity (positional-selector). **Capture locators from the live page**, read-only: open the
route, read the accessibility tree (the app map has it per route, the browser tools show it live) and
take the role and the name the page really has. A locator written from memory or from another
application is a guess. A page without an accessible name for an element is an accessibility
finding, reported, not hidden behind CSS.

Locators never heal themselves. When one stops matching, the test fails and the page object is
changed in review.

## Every case

1. **The title starts with the case id and ends with its tags**, exactly the registry's Tags cell:
   `TC-LOGIN-03 a wrong password gets a generic message @regression @security`. The id gives the
   result its identity; the tags follow `.claude/rules/tagging.md`, and `lint-suite` tags-mismatch
   compares them with the registry.
2. **Preconditions as skips with a reason.** A case that writes skips with the reason when the
   environment does not write (`qa.allowWrites` is false); without the skip the write guard stops the
   write and fails the case (ADR 0019). Contexts come from the fixtures and `actor`, never from
   `browser.newContext` (`lint-layers` unguarded-context). Missing data in the wrong state fails
   instead of skipping; nothing skips silently.
3. **Arrange through actors and `api/`, act through pages, assert with web-first assertions**:
   `await expect(locator).toBeVisible()`, `toHaveText`, `toHaveURL`, `toBeDisabled`, `toBeFocused`,
   `toMatchAriaSnapshot`. A value read once (`isVisible()`, `textContent()`) and compared does not
   retry and passes or fails by timing. `toContainText` with a list passes when a row is repeated:
   count the elements too, or use `toHaveText` (uncounted-list).
4. **No fixed waits** (`waitForTimeout`, `setTimeout`: fixed-wait). Wait for what the user would
   see: an element, a URL, a response.
   Nor a `toPass`, a poll or a loop that opens or reloads the page until it works
   (repeated-navigation): a page that fails once then passes. When the application needs the reload,
   a comment says why.
5. **Every assertion runs every time.** No assertion only in one branch of an `if` or in a `catch`
   (optional-assertion). A difference between devices is a tag and a registry reason, not a branch.
6. **The case proves its own result.** Assert on what the case created, and check through `api/`
   what the UI claims to have done when the claim matters: a success toast does not prove the change.
7. **Known gaps arm right before the action**: `test.fail(true, await knownGap('<KEY>', why))`, with
   `@known-gap` in the title and no `expect.soft` above the arm (soft-before-arm). The key is written
   in the call, where `cited-status` reads it (dynamic-key). A gap that exists on some devices only
   takes their list, the one of the registry's Defect cell:
   `test.fail(...(await knownGap('<KEY>', why, { on: ['webkit'] })))`. The case must then fail there
   and pass everywhere else. Never write the condition of the arm by hand: the known-gap lane would
   report the other devices as a gap that was fixed.
   A defect that triage showed to appear only at times takes another arm, with `@intermittent-gap`
   (ADR 0023): `await intermittentGap('<KEY>', why, { error, page }, { until, limit })`. The signal is
   what only this defect writes: `error` for the error of the case, `page` for the page health
   problem behind it, and both when the error alone could have another cause. The day and the limit
   are written in the call. First try to make the defect repeatable (`npm run lanes:races`, `delay` in
   `helpers/network.ts`): then it is a `knownGap`.
8. **The page health guard stays on.** Switching it off takes a reason
   (`test.use({ pageHealth: { off: '<why>' } })`). A failure the case expects is allowed one by one
   instead: `allowRequests` for a URL, `allowConsole` for a console error, and `allowErrors`
   (`[{ match, reason }]`) for an uncaught error of a third party, with words only that party
   writes, since the message does not say who threw it. An allowance of a whole file or describe has its
   tracker key or its reason in a comment beside it (wide-allowance), and never covers a case whose
   title claims there is no such error: that case gets a describe with `pageHealth: {}`, and waits for
   `fontsSettled(page)` (`helpers/layout.ts`) before it navigates again, since Firefox logs a font
   download cut off (allowance-hides-claim). On a case armed with `knownGap` it never fails
   the case, so a fixed gap shows as an unexpected pass; it notes its report, and
   `lanes:known-gap` lists those cases.
9. **Steps** (`test.step`) are optional; a step's name says what it does to the page.

## A journey

A journey's case (`@e2e`, `.claude/rules/registry.md`) differs from a feature's in three ways:

1. **Every step it claims goes through the UI**, as a user would take it, signing in through the
   form included; arranging a step through `api/` would skip the hand-over the journey exists to
   prove. Only what comes before the journey (the account, the stock) is arranged through `api/`.
2. **The steps are flows** (`flows/`), the same business tasks the feature specs reuse, so a change
   to a page breaks one flow, not every journey. A flow acts and returns what it saw; the journey
   asserts at each hand-over, inside a `test.step` named after the step.
3. **The end is proved through `api/`**: the order, the account or the record the journey claims to
   have created is read back from the application, not from the last screen.

A journey runs on every device project like any case, and it uses data of its own: an account
created for it, never the worker's shared one, since it changes what the account holds.

## Data and secrets

- No real people, accounts or credentials anywhere in a pack, its skill or the docs. Prose uses
  placeholders (`<EMAIL>`), code uses builders. Fake secrets in tests are built while the test
  runs, never written as a credential-shaped literal.
- Only the login case and a journey type a password, with an account the run created; every other
  case starts signed in through the API, so no password reaches a trace. Screenshots mask the sensitive fields
  the page object names.
- `.auth/` holds browser sessions; it is ignored by git and guarded by `secret-guard`.
- Playwright's own artifacts (the failure context, traces, the HTML report, the Allure results) record
  what a case types. The redaction reporter removes the run's known secrets from them once the run
  ends (`helpers/redact-reporter.ts`), so a typed secret must be one the run knows: a password from
  `generatedPassword()` or an actor's account, never one a spec makes up. What a saved session keeps
  under a secret or an identity key is known by itself; a value the application writes in several
  ways is remembered with its `forms` (`rememberSecret`), and a format of personal data is a pattern
  in `app.json` `evidence_patterns`.
- Modules do no I/O at import time, so one failure cannot abort the collection of a whole project.

## Before calling a spec done

`npm run types:check`, `npm run lint`, `npm run lint:qa`, then the spec against the environment on
every device project of the environment, twice (`--repeat-each=2`), green or red as designed. A
visual case also runs in the visual lane. Then the case is marked `automated` in its registry, with
its spec file.
