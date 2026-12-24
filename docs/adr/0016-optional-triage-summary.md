# 0016 - A model may summarize the triage, off by default and as advice only

**Status:** Accepted (2026-12-23)

## Context

`npm run triage` sorts the failures of a run by fixed rules and is measured on a report with known
answers. What the rules do not do is say that twelve failures on three devices probably share one
cause, or what to look at first. A language model can write that paragraph, and brings three risks:

- **It can be believed.** A fluent text that calls a failure harmless would hide a defect if a
  verdict, a registry or a person's decision came to rest on it.
- **It takes data off the machine.** Failure reports hold page text, addresses with tokens in their
  query, account names and local paths. A trace or a screenshot holds far more.
- **It can be missing.** No key, no network, a provider that is down: none of these may change what
  a run says.

## Decision

**`npm run triage:summary` writes an optional summary beside the triage, and nothing reads it but a
person.**

- **Off by default, with variables of its own.** `QA_SUMMARY_PROVIDER=anthropic` and
  `QA_SUMMARY_API_KEY` turn it on; the key of another tool never does. The variables are listed in
  the header of `scripts/lib/summary-provider.mjs`.
- **Advice only.** It never changes `triage.json`, a result, a gate or a definition, and its exit
  code is 0 whether it wrote a summary or not. It says so in its first lines.
- **One entry point.** `summaryProvider` returns the null provider when the summary is off or not
  configured, and otherwise an adapter that is always inside the same wrapper. The adapter is not
  exported, so no caller can skip the wrapper.
- **A short list of fields leaves.** Per case: its id, title, pack, project, status, number of
  attempts, what the rule read, the error's first line and its place. Never a screenshot, a trace,
  the DOM, a cookie or storage; query strings and local folders are removed.
- **Redaction, then a separate scan that refuses.** The fields pass through `helpers/redact.ts` with
  the packs' key names and the values of the variables qa-config names. A scan by shape then looks
  for a credential, a token, an account in an address or an email. If one remains, the run sends
  nothing, for any case, and names the case and the field, never the value. One hit means the
  redaction missed something, so the other cases are not trusted either.
- **What left is on record.** Each request is written to `triage-summary-requests.json` before it is
  sent, with what became of it. `--dry-run` writes the same requests and sends none, with no key and
  the summary off, so they can be read first.
- **A budget.** A limit of requests per run and of characters per request; the SDK's retries are
  off, so the record and the budget count every request. A case that does not fit is named.
- **The model does not see the category the rules gave.** It gets the facts and gives a reading of
  its own; the summary lists only where the two differ. An answer about a case that was not sent is
  dropped.
- **It is measured beside the rules, on demand.** `npm run triage:corpus -- --summary` asks for the
  same reading of the corpus of GATE-17, with the titles left out because they say what is wrong
  with each case. It never runs in the gates.

## Consequences

- Without the summary, or with its provider down, a run ends exactly as before.
- The rate of the summary is not independent of the rules: one of its facts is the text a rule
  matched. It shows whether the model reads those facts correctly, not how it would do on a raw
  report.
- The scan is strict on purpose. A title such as `token: expired` can stop a summary; the fix is
  the title, or doing without the summary.
- The default model, Claude Opus 5.6, needs an API organization that keeps data for 30 days. One
  with zero data retention names another model in `QA_SUMMARY_MODEL`.
- Amended 2026-12-23 (FUT-18): the summary also runs in GitHub Actions, once a week over the latest
  run on `main`, in a workflow of its own
  ([`triage-summary.yml`](../../.github/workflows/triage-summary.yml)). It never runs for a pull
  request, whose author could change what runs beside the key; no job waits for it, its failure
  fails no run, it only reads, and the key is in the environment of one step.
  `scripts/__tests__/ci-files.test.mjs` checks each limit. The weekly run of `ci.yml` could not hold
  it: that run has no suite, so it has no failures to summarize.
- Jenkins does not run it: a build cannot read another build's reports without a plugin, and in the
  build of a change the model would run beside code nobody has reviewed.
