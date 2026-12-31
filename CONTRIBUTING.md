# Contributing

Thank you for helping. This guide covers how a change is prepared, checked and proposed. The rules
any change follows, for people and coding agents alike, are in [`AGENTS.md`](AGENTS.md); this file
does not repeat them.

## Before you start

- **Set up** with [onboarding](docs/onboarding.md): dependencies, the git hooks, gitleaks, and a
  first run.
- **Find or propose the backlog item.** Every change traces to an item of the
  [backlog](docs/backlog.md). For a defect or an idea without one, open an issue first; a security
  problem goes through the [security policy](SECURITY.md) instead, never a public issue.
- **Read the decision behind the part you change.** The [ADRs](docs/adr/README.md) record why things
  are the way they are; a change that goes against one starts with a new ADR.

## Making the change

- **Branch** from `main` as `<type>/<backlog-id>-<short-description>`, for example
  `feat/core-03-actor-fixture` ([ADR 0006](docs/adr/0006-branching-and-traceability.md)).
- **Commit** as `type(scope): <BACKLOG-ID> summary`, with Conventional Commit types.
  `npm run commit:title -- "<title>"` checks a title. Dependency updates by Dependabot are the one
  exception to the backlog id.
- **Keep the layers.** Specs assert, page objects locate and act, and locators follow the
  [locator policy](docs/adr/0007-locator-policy.md); `lint:layers` and `lint:harness` check both.
- **Test every check.** A new linter rule or gate comes with fixtures that contain the defect and
  look-alikes that do not, and its self-test must stay exact.
- **Keep one home per fact.** Link to the file that owns a fact instead of copying it, and update
  what applies a policy in the same commit as the policy
  ([documentation rule](.claude/rules/documentation.md)).
- **No secrets or real data**, anywhere: not in specs, fixtures, docs, commit messages or
  screenshots. Credentials come from the environment, and test data is created by the run.
- **English** for code, comments, file names, docs and commit messages.
- **Test applications responsibly**: only systems you are authorised to test, never production.

## Checking it

```sh
npm run gates
```

The `pre-push` hook runs the same command, so a push never carries a red gate. A change to a
workflow under `.github/workflows/` also runs on your machine with `act` before it is pushed
([the workflows on your machine](docs/guides/running-tests.md#the-workflows-on-your-machine)). Show
the evidence when you say something works: the command and its result.

## Proposing it: GitHub Flow

`main` is always green and changes only through pull requests
([ADR 0006](docs/adr/0006-branching-and-traceability.md)):

1. Branch from an up-to-date `main`, one backlog item per branch, and keep the branch short-lived.
2. Push it and open a pull request against `main`:
   - its **title** is the commit title the squash merge will use, in the convention above; the
     `title` check fails until it is;
   - its **description** links the backlog item and says what changed, why, and how it was checked.
3. Three checks must pass: `required`, which stands for every job of CI (the gates, each shard of the
   suite, each lane, the check of a new project and the report), `title`, and `CodeQL`, which fails on a new code scanning
   alert. A red check is fixed in the branch with a new commit; it is never skipped, and a test is
   never disabled to get green.
4. Bring the branch up to date with `main` when it falls behind, by merging `main` into it.
5. The pull request is **squash-merged**, so `main` keeps one commit per change and a linear
   history, and the branch is deleted.

Never push to `main` directly, and never force-push a branch someone else works on. The repository
enforces this with a ruleset; its settings are in [repository settings](docs/repository-settings.md).

## Releasing

A release is a `vX.Y.Z` tag on `main`, made by the owner:

1. The `Jenkinsfile` of a generated project runs once on a local Jenkins, which no hosted check
   does: `npm run create:check -- --keep` leaves the project it made and prints its folder; a
   Pipeline job reads it as the [Jenkins guide](docs/guides/jenkins.md#the-job) says, with the
   project's folder as the repository URL. A controller on another machine cannot read that folder:
   share it for the build with `git daemon --export-all --base-path=<folder> <folder>/project`,
   read-only and open to the whole network until it is stopped, and give the job
   `git://<this machine>/project`. The build has to succeed, and its number goes in the
   message of the release commit below, as `Jenkins: <job> #<build>`. Remove the folder afterwards.
2. On an up-to-date `main`, in one release commit: set `version` in `package.json` and in
   `packages/create-web-qa/package.json` (a test keeps them equal), and write the changelog section
   with `npm run changelog:write` (`npm run changelog` shows it first; the version comes from the
   commit titles since the last tag).
3. `npm run release:check -- --version X.Y.Z` runs the checks before a tag in order and stops at
   the first that fails: a clean tree, `main` equal to `origin/main`, the gates, the changelog's
   latest section, and the version (in `package.json`, not tagged yet, later than the last tag).
4. Only then the owner tags (`git tag vX.Y.Z`) and pushes the tag.
5. The tag starts [`publish.yml`](.github/workflows/publish.yml), which tries a new project and an
   update (`npm run create:check`, `npm run update:check`), waits in the `npm` environment until the
   owner approves it, then builds `create-web-qa` from the tag
   (`npm run create:pack -- --tag vX.Y.Z`) and stages it with provenance.
6. The owner approves the staged version on npm with two-factor authentication, within the 30
   minutes the job waits. The job then reads it back with `npm create web-qa@X.Y.Z` outside the
   repository, and a job after it creates the GitHub release with the tag's changelog section. The
   setup on npm and GitHub, and how to approve, are in
   [repository settings](docs/repository-settings.md#publishing). A tag never moves: a run that
   failed before staging is re-run once its cause outside the repository is fixed, and a cause
   inside the repository becomes the next patch release. A staged version can never be staged
   again, so a failed read-back is not re-run; its message says how to approve the version and read
   it back by hand. The release job then has not run, so the owner creates the release with
   `npm run release:create -- --tag vX.Y.Z`.

## Conduct

Everyone taking part follows the [code of conduct](CODE_OF_CONDUCT.md).
