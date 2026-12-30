# Triage corpus

The report the failure triage (`scripts/triage.mjs`) is measured on, GATE-17.

- `suite/` is a Playwright suite whose cases fail, pass or flake on purpose: at least one per
  category of the triage, plus look-alikes that must land elsewhere or not be listed at all. It
  reaches no application: pages come from `setContent`, and a closed local port stands for an
  application that does not answer. The repository's own Playwright projects never collect it.
  `specs/checks.spec.ts` fails through the real fixtures of `fixtures/index.ts`, on pages
  `checked.ts` serves: each check of the core that found something, and fixtures of the same file
  that really broke.
- `report.json` is what a real run of the suite wrote, cut to what the triage reads, with paths
  relative to the suite or to the run's folder.
- `expected.json` holds the category and rule each case must get, or `not-listed`. The triage never
  reads it.

`npm run triage:corpus` measures the rules and prints the rate; `scripts/__tests__/triage-corpus.test.mjs`
fails on any case classified otherwise, on a case without an answer, and on a report written by
another Playwright version. After a change to the suite, to how a check of the core reports, or a
Playwright upgrade, rewrite the report
with `npm run triage:corpus -- --write`, which runs the suite on Chromium.

`npm run triage:corpus -- --summary` also measures the optional model summary
([ADR 0016](../../../docs/adr/0016-optional-triage-summary.md)) by category, on demand: it sends a
request, so no test or gate runs it.

A new rule of the triage comes with a case here that needs it, and a look-alike that must not fire it.
