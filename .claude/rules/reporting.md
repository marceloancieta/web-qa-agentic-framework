---
paths:
  - 'apps/**/specs/**'
  - 'helpers/case-meta.ts'
  - 'helpers/evidence.ts'
  - 'scripts/tm/**'
  - 'docs/test-management.md'
---

# Reporting

What every result carries, whichever test-management tool receives it. Tools are reached through
adapters ([test management](../../docs/test-management.md), ADR 0010), so nothing here names a
vendor.

## Identity first

- A designed case's title starts with its id, and `applyCaseMeta` gives the result the identity
  `<pack>-<version>-<TC id>`. Adapters match on that identity only; never join results to cases by
  title, file or line.
- A case runs on every device project of the environment and is reported once, with the worst status
  of its devices and each device's status beside it.
- Results without an identity (a test with no case id, a test that never started) are listed with a
  reason under `excluded` in the manifest, never dropped quietly.

## What a result holds

| Part | Comes from |
|---|---|
| Suite tree | the pack's title and version, set by the core fixture |
| Device | the project's `device` label |
| Tags | the title and `{ tag }` (`.claude/rules/tagging.md`) |
| Evidence | the trace, screenshots with sensitive fields masked, the axe result of an accessibility check, the diff images of a visual check; attached through `helpers/evidence.ts`, redacted; what Playwright writes on its own (the failure context, the trace) is redacted after the run by `helpers/redact-reporter.ts` of the run's known secrets, of what a saved session keeps under a secret or an identity key, and of what the pack's `evidence_patterns` match |
| Issue link | `knownGap(key, why)` for a known gap; `intermittentGap` where its defect appeared |
| Run id | the `run` label (`QA_RUN_ID`), shared with `tm:report` |

A failure whose only evidence is "element not found" is incomplete: the trace and a screenshot of
the state the page was in are what make it reviewable. The exception is a run on real data, which sets
`QA_PAGE_EVIDENCE=off` and keeps no copy of a page (`helpers/page-evidence.ts`): its failures are
reviewed from the steps and the message, and reproduced where the data is invented.

## Runs

- One test run is one run in the tool: `npm run tm:report` starts it, reports the latest results and
  closes it even when reporting failed.
- A run is never reported to a tool that holds none of its cases. `tm:report` checks first, then
  starts no run and exits 3, naming where it asked (another project, cases never published there).
  Fix the target or publish; never treat a report that sent nothing as done.
- `npm run tm:publish` sends only `automated` and `published` cases; `--case <id>` repairs one case
  without touching the others.
- Do not pass `--reporter` to Playwright; it replaces the configured reporters, the redaction among
  them, so `helpers/require-redaction.ts` stops the run. Every run writes
  its JSON report (`reports/playwright.json`, a lane's to `reports/lanes/<lane>.json`; another
  file through `QA_JSON_REPORT`), and its id goes into the report's metadata. Add JUnit through
  `QA_JUNIT_REPORT`, and the blob report of a CI shard through `QA_BLOB_REPORT=1`
  (`npm run ci:merge` joins the shards).
- A fault run (`npm run lanes:faults`, ADR 0017) is not a run of the product: its failures are
  expected, so it writes no Allure results, and the gate refuses its report.
- One run, one `QA_RUN_ID`: the shards, the lanes, `tm:report` and the quality gate of a run share
  it, and the gate refuses a report of another run.
- Every write to the tool or the tracker is read back by the adapter. A publish or report that says
  it worked without a read-back is not trusted.
- A known gap shows as `failed` with its issue link while the issue is open, and as `passed` with
  `knownGap: closed` once it is fixed, which means the arm and the tag must go. A gap limited to some
  devices counts so only there: a failure on another device is reported as a plain `failed`. An
  intermittent gap shows as `failed` with its issue link where the defect appeared, and as `passed`
  where it stayed away; the quality gate says in how many executions of the run it appeared.
