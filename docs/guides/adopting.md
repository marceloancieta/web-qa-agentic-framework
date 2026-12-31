# Adopting the framework

How a team starts its own test project from the framework, gets its CI green, and later takes a
newer release.

## 1. Make the project

```sh
npm create web-qa@latest <dir>
```

`latest` is the newest of the [releases](https://github.com/marceloancieta/web-qa-agentic-framework/releases);
put a version there to start from an older one. The project is named after its folder, in
`package.json` and in `project.name` of qa-config, which its containers take, so two projects on one
machine never share them. Its README is a short one of its own, and `.web-qa.json` records the release
it is based on. It holds no app pack. To look at the framework's examples first, add them, and take
them out when you are done ([below](#remove-the-examples)):

```sh
npm create web-qa@latest <dir> -- --with-examples
```

Then, in the folder:

```sh
git init && git add -A
git add --chmod=+x .githooks
git commit -m "chore: start from web-qa"
npm ci --ignore-scripts
npm run ci:browsers      # the three engines; onboarding has a lighter install for one
npm run hooks:install
npm run gates
```

The second `git add` records the git hooks as executable, which Windows does not do by itself. On
Linux and macOS git passes over a hook that is not, so a clone there would commit and push with
no check. The gates fail when one is not.

### From the GitHub template

**Use this template**, then **Create a new repository**, on the framework's GitHub page gives a copy
of its whole repository in a history of its own. That includes what a project made by the command
does not get, so after the install above:

```sh
npm run examples:remove -- --write
npm run project:own -- --name <project> --write
npm install --package-lock-only --ignore-scripts
npm run gates
```

Without `--write` each one prints its plan and changes nothing. `project:own` makes the copy what the
command makes: it takes out the framework's changelog, backlog, decisions and community files, and
what publishes the framework, points the documents to those records in the framework's repository,
gives the project its name and a README of its own, and records the release. Run it before you
write a backlog or decisions of your own in those places.

## 2. Choose the packs

Add the team's own applications with `npm run scaffold:app`
([adding an app pack](adding-an-app-pack.md)).

### Remove the examples

```sh
npm run examples:remove               # prints what it would remove and change
npm run examples:remove -- --write
```

It removes every pack whose `app.json` says `"example": true`, with its application, its skill, its
entries in qa-config, its variables in `.env.example`, its issues in the local tracker and its rows in
the documents. Your packs, issues and configuration stay as they are. The files that still name an
example are listed: edit them by hand. `.web-qa.json` keeps the names, so `npm run lint:removed`, in
the gates, finds a mention that was missed, and an update does not bring them back. `LICENSE` and
`NOTICE` stay.

`npm run remove:app -- --name <pack>` does the same for one pack, an example or your own.

## 3. Get the CI green

1. `npm run gates` passes on the machine first; the `pre-push` hook runs it on every push.
2. The workflows run the packs of the `ci` environment of qa-config and start the ones that bring
   their application. A pack of the team's own needs its URL there, its shards and lanes, and its
   accounts as repository secrets
   ([what the pipelines run](adding-an-app-pack.md#what-the-pipelines-run)). Jenkins runs the same
   plan ([Jenkins](jenkins.md)).
3. Apply the repository settings the CI relies on ([repository settings](../repository-settings.md)):
   the required checks on `main` (without `CodeQL` in a private repository), squash merges and a
   linear history.
4. Push a branch, open a pull request and wait for `required` to pass.

## 4. Take a later release

The framework's releases are tags (`v<x.y.z>`), each with a GitHub release and a changelog
section. To take one:

```sh
npm run framework:update -- --to v0.2.0 --from v0.1.0      # the first time; later, --to alone
npm run framework:update -- --to v0.2.0 --from v0.1.0 --write
```

Without `--write` it fetches both releases into refs of their own (`refs/web-qa/<tag>`) and prints
the product files that change between them. With `--write` it applies that difference to the
working tree and the index with a three-way merge, so the project's own changes to the same files
stay, and records the release in `.web-qa.json`; commit that file with the update. It refuses a tree
with uncommitted changes and a release that is not later than the recorded one.

Both releases are read as the project received them: under the project's own name and version,
without the examples it removed, and, in a project made by the command, with the links of its
documents to the framework's records. None of that is a conflict, and none of it comes back.

A project of v0.4.0 needs more, once. The updater it holds stops at the source of the package, which
the project does not have, so it takes the later release's first. It also holds what only the
framework's repository uses, which goes. And its example packs are of the older release: a later core
finds errors in them, and an update never changes a pack, so take the later release's too, or
`examples:remove` would not know them. `<examples>` are the names of the ones still in `apps/`,
separated by spaces:

```sh
git fetch --no-tags https://github.com/marceloancieta/web-qa-agentic-framework refs/tags/v0.5.0
git checkout FETCH_HEAD -- scripts/framework-update.mjs scripts/remove-app.mjs \
  scripts/lib/product.mjs scripts/lib/project-files.mjs scripts/lib/pack-removal.mjs
git rm -r -- .github/workflows/publish.yml 'scripts/create-*.mjs' scripts/__tests__/readme.test.mjs
for pack in <examples>; do
  git rm -r -q -- "apps/$pack" ".claude/skills/$pack-ui"
  git checkout FETCH_HEAD -- "apps/$pack" ".claude/skills/$pack-ui"
done
git commit -m "chore: take the updater and the examples of web-qa v0.5.0"
npm run framework:update -- --from v0.4.0 --to v0.5.0 --write
git add -A && git add --chmod=+x .githooks
git commit -m "chore: update to web-qa v0.5.0"
npm ci --ignore-scripts
npm run examples:remove -- --write      # unless the project keeps them
```

The `README.md` that v0.4.0 gave the project is the framework's, and names the examples: write the
project's own in its place.

A pack of the team's own may need changes for the later core; the changelog lists them under the
breaking changes, and the gates name the lines.

What it never touches:

- the framework's development records: its backlog, changelog, decisions (`docs/adr/`), community
  files; the project keeps its own;
- the `README.md`, which is the project's;
- what serves only the framework's repository, such as the source of the command that makes a project;
- the app packs and their skills (`apps/<pack>/`, `.claude/skills/<pack>-ui/`), which are the
  project's.

When the framework and the project changed the same lines, the file is left with conflict markers
and listed; resolve them, `git add` the file, then run `npm ci --ignore-scripts` if
`package-lock.json` changed, and `npm run gates`. The list of what counts as product is `scripts/lib/product.mjs`.
