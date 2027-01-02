---
paths:
  - '**/*.md'
  - 'scripts/**'
  - '.claude/**'
---

# Documentation

Documentation drifts from the repository in predictable ways: a fact is copied and only one copy is
corrected, a new file is never linked, a number is typed by hand, a policy changes while the code
that applies it does not. `npm run lint:docs` catches what can be checked mechanically; this rule
covers the rest.

## One home per fact

Each fact has one owner. Other files link to it or name it; they never restate it.

| Fact | Owner |
|---|---|
| Design, execution and exploration | `.claude/rules/modes.md` |
| The registry format: header keys, columns, statuses, techniques, priorities | `scripts/lib/registry.mjs`; meaning in `.claude/rules/registry.md` |
| The decision table format | `scripts/lib/decision-table.mjs` |
| The business rules table of a contract | `scripts/lib/contract.mjs`; the rest of the contract in `docs/templates/feature-contract.md` |
| The tag taxonomy and what each project leaves out | `scripts/lib/tags.mjs`; meaning in `.claude/rules/tagging.md` |
| The UI quality dimensions | `scripts/lib/tags.mjs` `DIMENSIONS`; meaning in architecture section 6b |
| Case identity | `helpers/case-meta.ts` (`caseIdentity`) |
| The locator order | ADR 0007; applied in `.claude/rules/generation.md` and `lint-harness` |
| The layers | ADR 0005; checked by `lint-layers` |
| What an application shows | `apps/<pack>/docs/app-map.json`, and `app-map.<role>.json` signed in (`npm run app:map`) |
| What counts as drift of an app map | `scripts/lib/app-map-drift.mjs` (`npm run app:drift`) |
| What a read-only browser may ask for: the walk, a look and an exploratory session | `scripts/lib/read-scope.mjs`; the declared origins in `apps/<pack>/app.json` `app_map.read_origins` |
| What a look at a page may do, keeps and hides, and the steps it takes | `helpers/look.ts` and `scripts/lib/look-steps.mjs` (`npm run app:look`) |
| Which files the race sweep holds back, in what order, and what counts as a race | `helpers/startup-races.ts` (`npm run lanes:races`) |
| What in a pack relies on a drifted entry, how it is matched and what is not covered | `scripts/lib/drift-reliance.mjs`, listed by `npm run app:drift` |
| Cookies every context of a pack starts with | `apps/<pack>/app.json` `cookies` |
| What a run may write in an environment, and what a declared write looks like | `scripts/lib/write-policy.mjs`, applied by `helpers/write-guard.ts`; the decision in ADR 0019 |
| Which environment is production, and when a run may write there | `scripts/lib/production.mjs`; its exceptions in qa-config `production_exception` |
| What an active security check may send, where and with whose permission | qa-config `security_scope`; read by `scripts/lib/security-scope.mjs`, applied by `scripts/lib/scoped-client.mjs`; the decision in ADR 0022 |
| What a server must not hand out, and how each thing is recognised | `scripts/lib/exposure-paths.mjs` (`npm run exposure`) |
| How a shared setting is put back, and what a run leaves on record | `helpers/shared-settings.ts` and `scripts/lib/setting-holds.mjs`; for a pack in `docs/guides/adding-an-app-pack.md` |
| How long a session a person saved lasts, and what of it is kept | `apps/<pack>/app.json` `saved_session`; read by `scripts/lib/saved-session.mjs`; the decision in ADR 0021 |
| What a simulated session holds and which requests its mocks must answer | `helpers/simulated-session.ts`, over `apps/<pack>/simulated-sessions.json` |
| What a case does to a CAPTCHA, and which adapter imitates it | `helpers/captcha.ts`; the pack's `app.json` `captcha` |
| Which values of a saved session the evidence hides, and which only beside their key | `helpers/storage-secrets.ts` |
| Formats of personal data a pack's evidence hides | `apps/<pack>/app.json` `evidence_patterns`; what a pattern may be in `scripts/lib/evidence-patterns.mjs` and `evidence-pattern-check.mjs` |
| What a run keeps of the pages it saw, and how `QA_PAGE_EVIDENCE=off` keeps nothing | `helpers/page-evidence.ts` |
| Which reporters a run may start with | `helpers/require-redaction.ts` |
| Where an application departs from what it shows | `apps/<pack>/docs/app-notes.md` |
| The security header and cookie rules | `helpers/security-headers.ts`; the decision in ADR 0011 |
| What a session must be refused for, and how a check proves it | `helpers/session-life.ts`; how a pack's session travels in `apps/<pack>/api/session-life.ts` |
| What of another origin a page may load, and when a script may lack `integrity` | `helpers/third-parties.ts`, over `apps/<pack>/third-parties-known.json` |
| What the structure of a route must have, and which addresses are one page | `scripts/lint-structure.mjs`; the addresses in `apps/<pack>/app.json` `app_map.same_page` |
| On which devices a known gap or a fault exists: the names a list takes and how they match | `scripts/lib/gap-devices.mjs`; for a case in its Defect cell and its arm, compared by `lint-suite` |
| When a failure is a known defect that appears at times, its terms and how its appearances are counted | `helpers/intermittent-gap.ts` and `scripts/lib/intermittent-gaps.mjs`; the decision in ADR 0023 |
| Which packs a lane or a publication takes in an environment | `scripts/lib/pack-selection.mjs` |
| How the application of a pack is started, and what its folder may hold | `scripts/lib/app-service.mjs` and `scripts/lib/compose.mjs`; the decision in ADR 0020 |
| Which packs the ZAP lanes may scan, and that they scan only their disposable copy | `targetProblem` and `scanServiceOf` in `scripts/zap-lane.mjs` |
| The rules of ZAP that attack | `scripts/lib/zap-rules.mjs` |
| Where an exploratory session may run, and which packs take writing sessions on a copy | `planSession` and `exploreServiceOf` in `scripts/lib/explore-session.mjs`; the decision in ADR 0013 |
| The session sheet format: the charter and the findings | `scripts/lib/session-sheet.mjs`; described in `docs/templates/session-sheet.md` |
| Counts of cases by status and dimension | `npm run coverage:status` |
| Which requirements and rules are covered | `npm run traceability` |
| Whether the tracker keys the packs cite are still open, and which files count as citing | `npm run cited-status`; meaning in `.claude/rules/registry.md` |
| What a pipeline runs: the packs, their shards and their lanes | qa-config `app.environments.<env>.packs.<pack>.ci`, read by `scripts/lib/ci-plan.mjs` (`npm run ci:plan`); the decision in ADR 0020 |
| Quality gate thresholds | qa-config `quality_gate` |
| The failure triage: its categories, their order and the rule each one applies | `scripts/triage.mjs` (`npm run triage`) |
| How well the triage classifies, and the answers it is measured against | `npm run triage:corpus`, over `scripts/__fixtures__/triage/` |
| What the optional model summary of the triage may send, its variables and its budget | `scripts/lib/summary-provider.mjs` (`npm run triage:summary`); the decision in ADR 0016 |
| Which cases must fail for a pack's faulty accounts, and which must pass | `apps/<pack>/faults.json`; its format in `scripts/lib/faults.mjs`, what counts as detection in `scripts/fault-lane.mjs`, the decision in ADR 0017 |
| Performance budgets: web vitals per device project, Lighthouse minimum scores and routes | qa-config `app.environments.<env>.packs.<pack>.performance`; why and how in ADR 0012 |
| How much worse than an earlier run a web vital may get before a REVIEW | qa-config `quality_gate.web_vitals`, applied by `scripts/lib/web-vitals-comparison.mjs`; the decision and its calibration in ADR 0018 |
| Which run on `main` the web vitals are compared with | `scripts/ci-previous-vitals.mjs` (`npm run ci:previous-vitals`) |
| Which run the weekly model summary reads, and the limits of a job that calls its model | `scripts/ci-latest-reports.mjs` (`npm run ci:latest-reports`); `summaryProblems` in `scripts/__tests__/ci-files.test.mjs` |
| The device projects and the default set | `helpers/device-projects.json` (typed by `helpers/devices.ts`, read by `scripts/lib/devices.mjs`); each environment's `projects` in qa-config |
| The locale projects: what an entry needs and how a project is named | `scripts/lib/locales.mjs`; each environment's `locales` in qa-config |
| Which dependencies may run code when they are installed | `install-scripts-known.json`, applied by `scripts/lint-install-scripts.mjs` |
| What a project gets from the framework, and what an update leaves alone | `scripts/lib/product.mjs`; how a release is read for a project in `scripts/lib/project-files.mjs` |
| What removing a pack takes with it | `scripts/lib/pack-removal.mjs` (`npm run examples:remove`, `npm run remove:app`) |
| What is built and what is next | `docs/backlog.md` |

A disagreement between two files about a fact this table does not list means the table needs a row.

## Working rules

1. **Link to the owner instead of copying.** If a value must appear elsewhere to be readable, make it
   the output of the owning script, not a copy typed by hand.
2. **Numbers and sets come from scripts.** A count or a list kept only in prose is never checked, so
   nobody notices when it goes wrong.
3. **Make every new file reachable in the commit that adds it:**
   - a doc under `docs/` or a pack's `docs/`: link it from a file that already has readers;
   - a rule: it loads by itself from `.claude/rules/`, and `CLAUDE.md` names the rules;
   - a skill: list it in `CLAUDE.md`;
   - an agent: list it in the agents table of `CLAUDE.md`, and name it in the skill that launches
     it (`scripts/__tests__/agent-guide.test.mjs` checks both);
   - a script: add it to `package.json`, and to `gates` if it is a check.
4. **Change a policy together with everything that applies it.** Walk the table below in the same
   commit.
5. **Statements about other systems carry their key** ("until `<KEY>` is fixed"), so whoever reads
   them later can check the issue. Statements about the past use the past tense.
6. **Backlog rows** keep one status from the backlog header. A finished row moves to **Done** with
   its closing commit, in the commit after the one that finished it. `lint-docs` closing-commit
   checks that every **Done** row cites a hash and that each hash is a commit in the history of
   `HEAD`, so a history that is rewritten has to rewrite the hashes it cites.
7. **Public wording.** Describe what the framework does on its own terms. `lint-docs` public-wording
   reports phrases that present it as taken from another codebase, in files and commit messages.

## Propagation

| When this changes | Check these in the same commit |
|---|---|
| `.claude/rules/modes.md` | every `.claude/skills/qa-*/SKILL.md`, `AGENTS.md` (the process) |
| `.claude/rules/registry.md`, `scripts/lib/registry.mjs` or `scripts/lib/contract.mjs` | `docs/templates/registry.md`, `docs/templates/feature-contract.md`, `qa-design`, `qa-automate`, `qa-publish`, `lint-suite`, `traceability`, every pack registry |
| `scripts/lib/decision-table.mjs` | `qa-design`, `.claude/rules/generation.md`, `lint-suite`, every `apps/<pack>/rules/*.yaml` |
| `scripts/lib/faults.mjs`, or a case an `apps/<pack>/faults.json` names | `lint-suite`, `scripts/fault-lane.mjs`, `.claude/rules/app-packs.md`, every `apps/<pack>/faults.json` |
| `scripts/lib/gap-devices.mjs` or the arguments of `knownGap` | `helpers/case-meta.ts`, `scripts/lib/corpus.mjs` (`knownGapCalls`), `scripts/lanes.mjs`, `scripts/tm/manifest.mjs`, `lint-suite`, `cited-status`, `scripts/fault-lane.mjs`, `.claude/rules/registry.md`, `.claude/rules/generation.md` |
| `scripts/lib/intermittent-gaps.mjs` or the arguments of `intermittentGap` | `helpers/intermittent-gap.ts`, `scripts/lib/corpus.mjs` (`knownGapCalls`), `scripts/tm/manifest.mjs`, `scripts/quality-gate.mjs`, `scripts/triage.mjs`, `lint-suite`, `cited-status`, `.claude/rules/generation.md` |
| `.claude/rules/tagging.md` or `scripts/lib/tags.mjs` | each other, `qa-automate`, `qa-run`, `playwright.config.ts`, `spec-author`, `ui-spec-reviewer` |
| `.claude/rules/generation.md` | `qa-automate`, `spec-author`, `ui-spec-reviewer`, `scripts/scaffold-app.mjs`, the worked example |
| `.claude/rules/reporting.md` | `helpers/case-meta.ts`, the adapters, `docs/test-management.md`, `qa-publish`, `qa-run` |
| a phase skill | `CLAUDE.md`, `AGENTS.md` (the process table), the skills before and after it |
| an agent in `.claude/agents/` | `CLAUDE.md` (the agents table), the skills that launch it, its evaluation fixtures if it has them |
| a template in `docs/templates/` | the skill that writes from it, and `scaffold-app` for the pack skill |
| `.githooks/`, or when the gates run | `AGENTS.md`, `CLAUDE.md` |
| a variable in `.env.example` or a qa-config key | `schemas/qa-config.schema.json`, `helpers/config.ts`, the docs that name it |

A linter sees statements that conflict, not updates that were never made, so this table is walked by
hand. Each missing pair found becomes a new row.
