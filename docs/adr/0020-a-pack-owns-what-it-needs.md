# 0020 - A pack owns everything it needs, so a project can hold only its own

**Status:** Accepted (2026-12-30)

## Context

A team that adopts the framework wants its own packs and no trace of the examples. Today that takes
hand work. `remove:app` removes `saucedemo` and leaves its name in the files a person has to edit,
and it refuses `juice-shop` and `spree`, because the core's tests and scripts read them.

Outside their own folders the examples are named in about 60 files, for four reasons:

- **Their applications are started from the root.** `docker/compose.yml`, `scripts/spree-up.mjs`,
  `scripts/ci-spree.mjs` and the `juice-shop:*` and `spree:*` npm scripts belong to one pack each.
- **The pipelines name them.** The workflows and the `Jenkinsfile` hold a job or a stage per example,
  so a project without the examples has no pipeline.
- **The core's tests read them** as a convenient real pack.
- **The documents use them** in their examples.

A generated project also receives what serves only the framework's repository: the workflow and the
script that publish `create-web-qa`, its author, its description and its README.

## Decision

**Whatever exists only because of one pack lives in that pack's folder, and the core finds it by
reading the pack. Removing a pack is then removing its folder, its skill and its configuration.**

- **A pack brings its application in `apps/<pack>/service/`**: its compose file and, when starting
  the containers is not enough, a module that prepares it. The services are found by name and
  profile, so nothing else declares them. `npm run app:up -- --pack <pack>`, `app:restart` and
  `app:down` serve every pack and replace the npm scripts named after one. A pack without the folder
  starts nothing. `ci:pack` replaces `ci:spree`, and the preparation of Spree moves to its pack.
- **The compose project is named after `project.name` of qa-config**, so two projects on one machine
  start different containers.
- **The pipelines ask what to run.** `npm run ci:plan` prints, from the environment of qa-config, the
  packs, their services, shards and lanes. The workflows build their matrix from it and the
  `Jenkinsfile` its stages. A pack is added to both by configuring it.
- **The core's tests read a neutral pack** kept among the fixtures, never one under `apps/`. A test
  checks that no file of the core names a pack of `apps/`.
- **`npm run examples:remove`** prints its plan, and with `--write` removes every example: folder,
  skill, configuration, variables, tracker issues and document rows. The names it removed are kept
  in `.web-qa.json`, for two readers: `framework:update`, which does not bring them back, and a check
  in the gates, which fails when a tracked file names one. Licence notices are left out of the check.
- **`npm create web-qa` makes a project without the examples**, and `--with-examples` keeps them. The
  command above serves copies of the GitHub template and projects made before.
- **What only the framework's repository needs is listed once**, in the script that builds the
  package. A generated project never receives it and `framework:update` does not bring it back. Its
  `package.json`, compose project and README carry the project's own name, and the README says in
  one line which release it is based on.

## Alternatives

- **Rewrite the sentences that name an example by rule.** Discarded: `remove:app` already lists
  those files instead of editing them, because a sentence about a pack is not safe to rewrite.
- **Keep the examples in a second repository.** Discarded: the framework's CI proves each change
  against them, and two repositories would have to be released together.
- **Generate the pipeline files for each project.** Discarded: a generated workflow goes stale when a
  pack is added, and an update would overwrite the team's edits.

## Consequences

- `juice-shop:up`, `juice-shop:down`, `spree:up`, `spree:down` and `ci:spree` go away. This is a
  breaking change, and the changelog says what replaces each.
- The job names of the CI change with the plan, so the branch protection of `main` has to require a
  job that does not depend on the packs.
- The guides use a neutral example or link to the framework's repository, which keeps the worked one.
- The framework's own CI has to run the same cases and lanes as before. The change is accepted by
  comparing both runs.
