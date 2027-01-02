# 0023 - A defect that appears only at times is accepted by its signal, for a while

**Status:** Accepted (2027-01-02)

## Context

A known gap (ADR 0010) arms `test.fail`: the case must fail while the issue is open. A defect that
appears in one run out of several breaks that in both directions. Armed, the case turns the run red
whenever the defect stays away; not armed, it turns the run red with no change in the code.

The usual ways out hide things. A retry passes over the defect and over any new one. `@quarantine`
takes the case out of every run, and it is for a case that is flaky, not for a product that is.

## Decision

**`intermittentGap(key, why, signal, { until, limit })` keeps the case expected to pass, and accepts a
failure only when it carries the signal of the defect.** The case carries `@intermittent-gap`.

- **The signal is compared with everything that failed.** `error` must be in every error of the case.
  `page` must be in a problem the page health guard found, such as
  `failed-request: POST http://shop/api/orders: 500`; when the guard itself failed the case, in every
  problem it lists. A second error beside the known one is a new failure, and stays red. So do a case
  that ran out of time and a write the environment stopped. A signal that fits any text is refused.
- **It ends.** After the day in `until` the case fails whether the defect appears or not, and it fails
  once the defect has appeared more than `limit` times. Either way someone decides again: fix it, or
  triage it and change the terms.
- **Appearances are counted over what is there to count.** The case counts itself in the results
  `allure-results/` keeps, which on a person's machine are those of every run since they were last
  cleaned. Each execution leaves a label, `appeared` or `absent`, so the report says in how many
  executions and in how many runs the defect was seen. The quality gate counts again over the merged
  report of a run, because each shard sees only its own, and fails past the limit.
- **Test management shows the product.** Where the defect appeared the result is `failed` with its
  issue link; where it stayed away the result is `passed`, with no link.
- **It is a tag of its own.** `@known-gap` means "fails every time", and its lane, its manifest rule
  and the fault lane rely on that.

## Consequences

- The tools that read `knownGap` read this call too: `cited-status` asks the tracker about its key,
  and `lint-suite` compares its devices with the registry (`known-gap-devices`) and its tag and terms
  with the call (`intermittent-gap`).
- **In CI the limit is per run.** A pipeline starts with an empty results folder, so a defect that
  appears once in every build never passes its limit there; the date is what ends the arm. Carrying
  the count between builds would need a store every CI can write to, which ADR 0018 found missing on
  Jenkins.
- Cleaning the results folder starts the count again on that machine.
- An accepted appearance is an expected failure to Playwright, so with `retain-on-failure` it leaves
  no trace, as with a known gap. `QA_TRACE=on` keeps it.
- A defect that always fails under conditions a case can set up is not intermittent: hold the file
  back or delay the answer, and arm it with `knownGap`. `npm run lanes:races` finds the file.
