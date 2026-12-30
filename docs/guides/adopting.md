# Adopting the framework

How a team starts its own test project from the framework, gets its CI green, and later takes a
newer release. The framework is published as a GitHub template, and as the `create-web-qa` package
for a start without GitHub:

```sh
npm create web-qa@latest <dir>
```

`latest` is the newest of the [releases](https://github.com/marceloancieta/web-qa-agentic-framework/releases);
put a version there to start from an older one. The package's project holds the same product as a
template copy and records its release in
`.web-qa.json` at once; it starts without git, so `git init` and a first commit come before step 1.2.
The framework builds the package with `npm run create:pack` (`scripts/create-package.mjs`).

## 1. Make the copy

1. On the framework's GitHub page, choose **Use this template**, then **Create a new repository**.
   The copy has the framework's files in a history of its own: one commit, no link to the
   framework's history.
2. Clone the copy, then on the machine:

   ```sh
   npm ci --ignore-scripts
   npm run ci:browsers      # the three engines; onboarding has a lighter install for one
   npm run hooks:install
   ```

3. Record the release the copy was made from, so a later update knows where it starts. The first
   update does it (`--from` in section 4); until then, the release is the tag the template page
   showed, such as `v0.1.0`.

## 2. Choose the packs

The copy starts with three example packs. Juice Shop is the worked example: the core's own tests
read it, so it stays. Spree stays too, since the script that starts it and the tests of the CI read
it; a team that does not want to run it takes its entry out of the environments of qa-config.
SauceDemo can go:

```sh
npm run remove:app -- --name saucedemo           # prints what it would remove and change
npm run remove:app -- --name saucedemo --write
```

It removes `apps/saucedemo/` and its skill, takes the pack out of every environment of
`qa-config.example.json` (and `qa-config.json`), and drops the table rows that link into the
removed folders. The files that still name the pack are listed: edit them by hand, then run
`npm run gates`. A pack the core reads is refused with the list of files that read it.

Add the team's own applications with `npm run scaffold:app`
([adding an app pack](adding-an-app-pack.md)).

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

Both releases are read as the project received them: under the project's own name and version, and,
in a project made by the package, with the links of its documents to the framework's records. None
of that is a conflict.

A project made by `npm create web-qa@0.4.0` needs the updater of the later release first, since the
one it holds stops at the source of the package, which the project does not have:

```sh
git fetch --no-tags https://github.com/marceloancieta/web-qa-agentic-framework refs/tags/v0.5.0
git checkout FETCH_HEAD -- scripts/framework-update.mjs scripts/lib/product.mjs
git commit -m "chore: take the updater of web-qa v0.5.0"
npm run framework:update -- --to v0.5.0 --write
```

What it never touches:

- the framework's development records: its backlog, changelog, decisions (`docs/adr/`), community
  files; the project keeps its own;
- the source of the package that makes a project (`packages/create-web-qa/`), which only the
  framework publishes;
- the app packs and their skills (`apps/<pack>/`, `.claude/skills/<pack>-ui/`), which are the
  project's.

When the framework and the project changed the same lines, the file is left with conflict markers
and listed; resolve them, `git add` the file, then run `npm ci --ignore-scripts` if
`package-lock.json` changed, and `npm run gates`. The list of what counts as product is `scripts/lib/product.mjs`.
