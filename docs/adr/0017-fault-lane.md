# 0017 - A lane runs the suite against known faults and expects exact failures

**Status:** Accepted (2026-12-23)

## Context

A green suite says that nothing it looks at is broken. It does not say that it would notice. A case
can lose its oracle in a refactor, or assert something that is true of a broken page too, and it
stays green in both.

Mutation testing answers this for the framework's own libraries, whose source is at hand. An
application under test cannot be changed that way, but some ship behaviour that is wrong on
purpose: Swag Labs has accounts for which the sort does nothing or a product opens another one's
page. A case that covers those rules must fail for those accounts.

## Decision

**A pack declares fault runs in `apps/<pack>/faults.json`, and `npm run lanes:faults` passes only when
exactly the declared cases fail, each by an assertion of its own.**

- **The specs do not change.** A run names a stand-in for an actor (`standard` → `problem`), both
  from the pack's entry in qa-config. The lane sets `QA_FAULT_STAND_INS`, and the core's `actor`
  fixture signs the stand-in in when a spec asks for the actor it replaces. The session is kept under
  the stand-in's own name, so no tool takes it for the role's.
- **A run lists the cases that must fail and at least one that must pass.** The second list is the
  control. When the stand-in cannot sign in or the application is broken for everyone, the first
  assertion of every case fails, which looks like detection; a control that fails too shows that it
  is not. Each device project needs a control of its own.
- **Only an assertion counts.** The triage (`scripts/triage.mjs`) classifies each failure, and only
  its rule `assertion-failed` is detection. A finding of the core's own checks (page health,
  security headers), a connection, a fixture, a locator an action never found, a timeout,
  a skipped case or an error outside any test means the run proves nothing, and the lane fails.
  There are no retries.
- **Each failing case says what it must notice.** The lane prints that sentence beside the assertion
  that failed and its line, and a person compares them. The lane does not match the text of the
  error: it changes with Playwright and with the wording of an assertion.
- **A case armed with `knownGap` cannot be declared.** It fails already, so its failure would prove
  nothing; neither can a case only another lane or a locale project runs.
- **A fault run is not a run of the product.** It writes no Allure results, so test management never
  sees it, and no blob or JUnit report. Its reports stay in `reports/faults/<pack>-<run>/`, and its
  JSON report records the stand-ins, so the quality gate refuses it.
- **A run may name its devices.** A fault that exists in one engine or form factor only (`on`, the list
  of `scripts/lib/gap-devices.mjs`) is judged on those projects and on no other. When the environment
  has none of them the lane fails, since the run proved nothing.
- **The declaration is checked without a browser.** `lint-suite` (fault-run) checks its format, its
  cases and its actors in the gates. The lane checks it again against the active environment and
  names any variable that is not set.

Alternatives not taken: a tag per fault, since a case would carry the names of an application's
demo accounts and one case serves several faults; specs written for the faulty accounts, since they
would prove those specs and not the suite; answers broken by a mock, which suits an application
without such accounts and can be a later kind of run in the same file.

## Consequences

- A case that stops detecting its fault fails the lane, whether the case or the application changed.
- An actor added to qa-config for a fault run is an actor of the pack like any other: the preflight of
  every run asks for its variables.
- The lane covers the faults an application offers, not every defect a case claims to catch.
- A pack on a public site runs it by hand; it is in no CI job.
