# Agent guide

Instructions for any coding agent working in this repository. Claude Code reads them through
[`CLAUDE.md`](CLAUDE.md), which adds what is specific to Claude Code.

## What this repository is

A framework for testing web user interfaces: phase-gated test design, Playwright and TypeScript
execution across browsers and devices, test-management and tracker adapters, and the process that
connects them. Each application under test is an **app pack** in `apps/<pack>/`; the core never
imports a pack. Read [`docs/architecture.md`](docs/architecture.md) for the design,
[`docs/adr/`](docs/adr/README.md) for the decisions and [`docs/backlog.md`](docs/backlog.md) for
what is built and what is next.

## The process

Work on an application moves through phases. Each phase produces an artifact a person reviews
before the next phase starts.

| Phase | Produces | Mode | Skill |
|---|---|---|---|
| 0 intake | `apps/<pack>/docs/features/<feature>.md`, the feature contract | design | `qa-intake` |
| 1 design | `apps/<pack>/registry/<feature>.md`, the reviewed cases | design | `qa-design` |
| 2 automate | specs, pages, components, flows, mocks and visual baselines that ran as designed | design | `qa-automate` |
| 3 publish | case definitions in the test-management tool | design | `qa-publish` |
| 4 run | a reported run | execution | `qa-run` |

Beside the phases, a chartered exploratory session (`qa-explore`, ADR 0013) looks for what no case
thought of. It produces a session sheet, `apps/<pack>/docs/sessions/<date>-<slug>.md`, whose
findings reach the phases at its debrief.

**Design, execution and exploration never mix:**

- Design navigates and reads the application, plus the pack's login. It submits no forms and creates
  no accounts outside a spec run.
- Execution never edits specs, registries, definitions or visual baselines.
- Exploration acts only in the browser `npm run explore -- open` starts, whose guard keeps its writes
  off the application other work uses, and writes only its sheet.

A request that needs two of them is split, and each part stops at its own gate.

## Rules that apply to every change

- **Gates.** `npm run gates` must pass before a push; the `pre-push` hook runs it (installed by
  `npm run hooks:install`). It runs lint, format, type and configuration checks, the check that no
  dependency has an unreviewed install script (`lint:install-scripts`), the hook, script and core
  unit tests, the QA linters (`lint:layers`, `lint:harness`, `lint:docs`, `lint:suite`) with their
  self-tests, the title, heading and `main` landmark of every mapped route (`lint:structure`), the
  check that a removed example is named nowhere (`lint:removed`), the case counts
  and requirement coverage (`coverage:status`, `traceability`), the tracker keys the packs cite
  (`cited-status`, when the tracker is kept in the repository), and the denylist, wording and secret
  scans over the whole history.
  Every step runs even when an earlier one failed, and the end of the output lists the failed and
  the skipped ones (`scripts/run-steps.mjs`).
  `npm run audit:deps` needs the registry, so CI runs it beside the gates.
- **No secrets or real data.** Credentials come from the environment or the local `.env`, never from
  arguments, specs or docs. Browser sessions stay under `.auth/`, which git ignores.
- **Layers and locators.** Specs assert, page objects locate and act (ADR 0005); locators follow
  the policy of ADR 0007.
- **Checks are tested.** A new linter rule comes with fixtures that contain the defect and
  look-alikes that do not.
- **Language.** Code, comments, file names, docs and commit messages are in English. Conversation
  follows the user's language.
- **Commits** follow `type(scope): <BACKLOG-ID> summary` (ADR 0006). Pushing, creating a remote
  repository and publishing anything outside the machine need the owner's approval.

## Where to look

| For | Read |
|---|---|
| a first run, and how-to guides for running tests, adding a pack and the phases in Claude Code | [`docs/onboarding.md`](docs/onboarding.md), [`docs/guides/`](docs/guides/running-tests.md) |
| the design and the reasons behind it | [`docs/architecture.md`](docs/architecture.md) |
| recorded decisions | [`docs/adr/README.md`](docs/adr/README.md) |
| open work, stages and acceptance criteria | [`docs/backlog.md`](docs/backlog.md) |
| the rules each phase follows | [`.claude/rules/`](.claude/rules/modes.md), starting with the modes |
| how each phase is carried out, and the facts of each pack | [`.claude/skills/`](.claude/skills/qa-intake/SKILL.md), one `SKILL.md` per phase and per pack; a defect found in either mode goes through `qa-report-bug` |
| the intake request, feature contract, registry, pack skill and session sheet formats | [`docs/templates/`](docs/templates/feature-contract.md): [intake](docs/templates/intake.md), [feature contract](docs/templates/feature-contract.md), [registry](docs/templates/registry.md), [pack skill](docs/templates/pack-skill.md), [session sheet](docs/templates/session-sheet.md) |
| the agents that write specs, review them and investigate a requirement, each with its limits | [`.claude/agents/`](.claude/agents/spec-author.md), listed in [`CLAUDE.md`](CLAUDE.md) |
| the Claude Code hooks | [`.claude/hooks/README.md`](.claude/hooks/README.md) |
| how a change is proposed, how a vulnerability is reported, and the code of conduct | [`CONTRIBUTING.md`](CONTRIBUTING.md), [`SECURITY.md`](SECURITY.md), [`CODE_OF_CONDUCT.md`](CODE_OF_CONDUCT.md) |
