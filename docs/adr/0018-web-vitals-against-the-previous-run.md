# 0018 - Web vitals are also compared with the previous run on main, and only for review

**Status:** Accepted (2026-12-23)

## Context

A web vitals budget (ADR 0012) sits at about twice the slowest median measured, so that a slow runner
does not fail a change. A page can therefore lose much of that room in one change with nobody told:
on the runner the login page paints its largest element after 0.3 s, against a budget of 1.5 s.

The numbers to compare with already exist. Every run of the lane attaches its medians to its report,
and CI keeps the report as an artifact. What was missing is a rule that tells a slower page from a
slower runner.

## Decision

**The budget fails a page; the comparison asks a person to look.** The quality gate has one more
check, `web_vitals`: REVIEW when a metric got worse than in an earlier run, PASS when none did,
SKIPPED with the reason when there is nothing to compare with. It never yields FAIL and takes none
away: a page over its budget still fails its test in the lane, as before. A configuration without
`quality_gate.web_vitals` has no such check.

**Like is compared with like.** The `vitals` fixture records the environment, pack, route and role
beside the medians, and the device project is the test's own. Metrics are compared only when all five
agree. What the earlier run did not measure is listed as new, and what only it measured is listed as
gone. A measurement whose test failed in the earlier run is no baseline.

**A growth counts when it passes a share and a smallest change.** `review_above_pct` is the share of
the previous value, and `min_change` a growth per metric that never counts. A share alone means
nothing near zero: a CLS from 0.001 to 0.002 has doubled. From a previous value of 0 the smallest
change alone decides.

**The option belongs to the quality gate.** The earlier report is a second input of a verdict, not
something the lane measures, and the lane passes its options on to Playwright. So it is
`npm run quality:gate -- --previous <file>`, and the file is the lane's own JSON report; there is no
second format to keep.

**In CI the baseline is the last run on `main` whose web vitals lane passed.**
`npm run ci:previous-vitals` finds it through `gh` and saves its report. It takes only this
repository's own runs, from a push or on demand: a fork's branch can be called `main` too. A run
whose lane failed, was cancelled or did not run is passed over and named in the log. A run that was
cancelled after its lane passed does count, since the measurement was complete. The job that fetches
it holds `actions: read` and no other job does; a pull request from a fork can use it, since it only
reads. Whatever fails on the way leaves its reason for the gate to show, and never fails the run. The
lane's artifact is kept 90 days, not 14: `main` had no push between 2026-11-30 and 2026-12-18.

**Jenkins has no comparison.** A build empties its workspace, and reading another build's artifacts
needs a plugin the pipeline does not otherwise use. Its gate shows the check as SKIPPED, and the
budgets judge the page.

## Calibration

The values rest on the 25 reports of the lane that were downloaded from CI runs of 2026-11-30 to
2026-12-23, on pull requests and on `main`: four measurements each, no retries, all on the same
pinned Juice Shop image. The page was the same in all of them, so every difference is noise. The
rule, for both settings: a growth counts only when it is larger than any between two of those runs.

| Metric | Largest growth between two runs | Setting |
|---|---|---|
| LCP | 388 ms, 97% (400 ms and 788 ms on `/#/search`) | `min_change` 400 |
| INP | 16 ms, 67% (the browser rounds durations to 8 ms) | `min_change` 16 |
| CLS | 0.0616, from 0 (`/#/search` on `mobile-chrome` shifts in some visits only) | `min_change` 0.07 |
| share | 97% (LCP), leaving out the CLS that starts at 0 | `review_above_pct` 100 |

With these values none of the 600 ordered pairs of runs is a REVIEW; with a share of 50% and no
smallest change, 165 are. Scaling LCP and INP of the later run shows what is noticed: at twice the
value 366 of the 600 pairs are a REVIEW, at two and a half times 565, at three times all of them.

## Consequences

- The check notices a page that became two to three times slower while within its budget. Less than
  that cannot be told from the runner with one run on each side.
- It compares with one run, so a page that slows a little in every change is noticed only by its
  budget, and a regression merged after its REVIEW is the baseline of the next run.
- CLS is close to unjudged here: a growth over 0.07 nearly reaches the budget of 0.1.
- The settings are one set for every environment and come from the `ci` runner. A machine whose
  numbers vary more needs its own in its `qa-config.json`.
- Reports written before this decision do not name what they measured, so the first runs after it
  have no comparison and say so.
- When the runner, the image or a measured page changes, the calibration is repeated over the reports
  of the new runs.
