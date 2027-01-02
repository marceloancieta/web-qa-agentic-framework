# Adding an app pack

Each application under test is a pack in `apps/<pack>/`: its manifest, its configuration per
environment, its pages and specs, and a skill with what its pages do not show. The core never
imports a pack, so a new application needs no change outside its folder, its qa-config entry and its
skill. What a pack holds, and which pack and environment a session works on, is in the
[app-packs rule](../../.claude/rules/app-packs.md); this guide walks through creating one.

## 1. Check you may test it

Only test an application you are authorised to test, in the environments qa-config names, and never
production. A public demo is tested read-only unless its owner says otherwise.

## 2. Plan the skeleton

```sh
npm run scaffold:app -- --name <pack> --base-url <url> --title "<Title>"
```

It writes nothing yet. It prints the files it would create and the pack's qa-config entry, with the
quality gate thresholds to start from when the configuration has none. Further options set the
version, the test id attribute of the application and the login path; the full usage is at the top
of [`scripts/scaffold-app.mjs`](../../scripts/scaffold-app.mjs).

## 3. Write it

```sh
npm run scaffold:app -- --name <pack> --base-url <url> --title "<Title>" --write
```

It refuses when `apps/<pack>/` or the pack's skill already exists: a pack is never overwritten, and
another pack is never copied by hand, since facts about that application would come along and be
wrong. The skeleton runs at once: anonymous only, a home page object and a smoke spec under the page
health guard, and the skill `.claude/skills/<pack>-ui/SKILL.md` from
[the pack skill template](../templates/pack-skill.md).

It also adds the pack's entry, with the address you gave, to the default environment of
`qa-config.example.json`. That file is tracked and the linters read it, so a pack configured in
`qa-config.json` alone runs here and fails them everywhere. Change the address when it should not be
in the repository.

## 4. Configure it

1. Add the printed entry under `app.environments.<env>.packs` in `qa-config.json`, when this machine
   has one, and complete the one in `qa-config.example.json`; both name the same actors. `allow_writes` says what the
   runs may change there ([what a run may write](#what-a-run-may-write)); give a local application
   a `recovery` if destructive cases will run against it.
2. Fill in `apps/<pack>/app.json`: the breakpoints the layout changes at, the third-party hosts to
   block, the cookies every context starts with (consent banners, a fixed language), what the
   evidence must hide ([below](#hide-personal-data-from-the-evidence)), and where the app map starts.
3. Add the pack's actors, or leave `"actors": {}` for an application without accounts. An actor with
   an existing account reads its user name and password from the variables its qa-config entry
   names; add those names to `.env.example`, with where their values come from, and the values to
   your `.env`. An actor whose accounts are created during the run needs an API client in
   `apps/<pack>/api/`. When a CAPTCHA, a code or an identity provider asks for a person, see
   [signing in when a script cannot](signing-in.md).
4. Add the pack to the app packs table of the repository's `README.md`, with a link to
   `apps/<pack>/README.md`; the script tests report a pack it does not link. The pack's own README
   names each folder of its `specs/`, and its skill each tracker key the pack cites.
5. Run `npm run config:check`, then the preflight:

   ```sh
   npx playwright test --project='<pack>-*' --grep @smoke
   ```

   The `preflight-<pack>` project names a missing variable or an application that does not answer
   before any case runs.
6. Optionally, give the pack performance budgets in an environment (`performance` in its entry)
   and a `specs/perf/web-vitals.spec.ts` that visits its main pages through their page objects; the web vitals and Lighthouse lanes then cover it
   ([ADR 0012](../adr/0012-performance-lanes.md)). On a host someone else runs, keep the routes
   and runs few.
7. Optionally, say who may reach each route and API call of the app maps in `apps/<pack>/access.json`
   (the format is at the top of `scripts/lib/access-table.mjs`), and have the person who knows the
   application review it. With a `security_scope` in the environment and a
   `specs/security/access.spec.ts` tagged `@access-sweep` that builds its cases with
   `helpers/access-sweep.ts`, `npm run lanes:access` checks it
   ([ADR 0022](../adr/0022-declared-security-scope.md)).
8. Optionally, say how a session travels in `apps/<pack>/api/session-life.ts`: each token with a
   request that only a live one is answered and the longest it may live, the login, the logout, how a
   password changes, a harmless change made with the cookies and, with OAuth or OIDC, its sign-in
   ([`helpers/session-life.ts`](../../helpers/session-life.ts) defines the format). With a
   `security_scope` that lists `session`, a `specs/security/session.spec.ts` like those of the
   [worked examples](https://github.com/marceloancieta/web-qa-agentic-framework/tree/main/apps)
   checks what a stolen token is still good for. Each check needs an account of its own, so the role
   is a `provisioned` one.

### Start its application

A pack for an application that already runs somewhere needs nothing here. One that brings its
application in a container has `apps/<pack>/service/compose.yml`, with a service named after the
pack, a health check, and the port it publishes on `127.0.0.1`. Then `npm run app:up -- --pack <pack>`
starts it and waits until it is healthy, `app:restart` serves as the pack's `recovery`, and
`app:down` removes it with its data. The disposable copies of the ZAP lanes and of exploratory
sessions are the services `<pack>-scan` (profile `zap`) and `<pack>-explore` (profile `explore`) of
the same file. When starting the containers is not enough, such as an application that needs its
first account, `apps/<pack>/service/service.mjs` prepares it (`scripts/lib/app-service.mjs` says
what it exports).

### What the pipelines run

GitHub Actions and Jenkins run the packs of the `ci` environment, so a pack is added to both by
adding its entry there, and removed by removing it. The entry's `ci` says how much:

```json
"ci": { "shards": 2, "lanes": ["a11y", "visual"], "weekly": ["flake"] }
```

Without it the pack's specs run in one shard and no lane does. Name a lane once the pack has a case
for it: a lane without cases writes no report, and the quality gate fails because it is missing.
`QA_ENV=ci npm run ci:plan` prints what a pipeline will run, and `npm run config:check` reports a
lane the pack cannot run. An environment with no pack runs the gates only, and passes.

An existing account is the one thing a pipeline has to be given: GitHub passes no secret to a job
that does not name it. Add the variables of the pack's actors to the `env` of the `suite` and `lane`
jobs of `ci.yml`, such as `SHOP_USER: ${{ secrets.SHOP_USER }}`; in Jenkins they come from the agent's
environment. An account the run creates needs neither.

### What a run may write

The core aborts the writes an environment does not allow and fails the case that made them, naming
the method and the path ([ADR 0019](../adr/0019-write-guard.md)). `allow_writes` in the pack's entry
takes three values:

| Value | What passes | Use it for |
|---|---|---|
| `false`, the default | reads, and the pack's `writes.always` | a public or shared application |
| `"declared"` | also the pack's `writes.declared` | an account or an environment other people use, where some cases must change something |
| `true` | everything, with no guard | an application the run owns, such as a local container |

The two lists are in `apps/<pack>/app.json`, each write with its reason:

```json
"writes": {
  "always": [{ "method": "POST", "path": "/api/login", "reason": "signing in changes no data" }],
  "declared": [
    { "method": "PUT", "path": "/api/users/*/theme", "reason": "the case puts the theme back" }
  ]
}
```

- `always` is for what changes no data: the login, a session renewal, a read sent as `POST`. The
  first run in a guarded environment names the ones the application needs.
- A path is the address's own, without host or query, and `*` stands for one whole segment.
- **Allowing a path allows everything it serves.** The body is not read: `PUT /api/settings` allows
  every setting behind it, and `POST /graphql` allows its mutations as well as its queries. When that
  is too much, keep the environment at `false` and mock the answer.
- A pack's provider that needs an API client besides `api` opens it with `openApi`, never with
  Playwright's `request.newContext`: `lint-layers` (unguarded-context) reports a context the guard
  would not cover.

### Settings of a shared account

A case that changes a setting of an account other people or cases use leaves it as it was. The pack
describes the setting once, over its `api/` client:

```ts
export const theme: SharedSetting<Theme> = {
  name: 'theme',
  read: ({ api }) => new SettingsClient(api).theme(), // the whole value, not only what cases change
  restore: ({ api }, saved) => new SettingsClient(api).saveTheme(saved), // may run more than once
};
```

and the case keeps it before the change:

```ts
const saved = await settings.keep(theme, { role: 'editor' });
```

- The value goes back when the test ends, after a failure and after a timeout too, in a session of
  its own and in time the test did not use up. It is read again and compared; a restore that does not
  hold is tried three times. If it still differs, the case fails with the setting and the
  fields, never their values.
- `restore` gets a `page` as well, for a setting only the UI can change. Its writes follow the
  environment's rules: with `"declared"`, the write that restores is on the list like the one that
  changes.
- **One case at a time per account.** A second case, worker or run on the same machine is refused
  with who holds the account, and changes nothing. Run those cases with `--workers=1`, keep them in one
  file, or give each an account of its own.
- **A run that was killed is not forgotten.** The setting is on record before it changes, under
  `.web-qa-agentic-framework/settings/` in your home folder, without its value or the account's name.
  The next preflight names it. Put the setting back by hand, then delete the file the message names.
- **Another machine sees none of this.** Two people, or two CI runners, can still change one account at
  once, and a runner that is thrown away takes its record along. Give CI an account of its own and
  let one job at a time use it.
- A case that signs the account out or changes its password cannot keep a setting of it: the restore
  uses the worker's session.

### Production

An environment is production when its name starts with `prod`, or when it carries
`"production": true` for one with another name. The suite may read there. `config:check`, the preflight
and every case refuse to write unless the pack's entry records an exception:

```json
"allow_writes": "declared",
"production_exception": {
  "reason": "the account exists only for these cases",
  "allowed_by": "<ROLE OR TEAM>",
  "expires": "<YYYY-MM-DD>"
}
```

`expires` is the last day it holds. No exception covers `allow_writes: true`: what a run may change in
production is always a list. Each case that ran under an exception carries it as a
`production-writes` annotation, and the quality gate's summary repeats it. Exploratory sessions and
the Lighthouse lane never run in production, with or without one.

### Declare what a security check may send

An active security check sends requests the application's own pages would not send: another user's
ids, headers a server must not trust, files that should not be served. It runs only where the pack's
entry declares its scope, a local application included, and never in production
([ADR 0022](../adr/0022-declared-security-scope.md)):

```json
"security_scope": {
  "hosts": ["https://<QA HOST>"],
  "checks": ["authorization", "untrusted-headers", "session", "exposure"],
  "max_requests_per_minute": 60,
  "authorization": "<REFERENCE TO THE WRITTEN PERMISSION>",
  "expires": "<YYYY-MM-DD>"
}
```

Get the permission in writing from whoever answers for the system, and list only the hosts and the
kinds it covers. Without a scope, or once it expired, a check is refused before its first request.
The scope allows no write: `allow_writes` still decides those.

### Hide personal data from the evidence

Three declarations say what no trace, report or attachment of the pack may show:

- **By key**, in `app.json`: `secret_keys` and `identity_fields`. They hold for what a case attaches
  and for what a saved session keeps in cookies, local storage and session storage.
- **By format**, in `app.json` `evidence_patterns`: whatever has the shape is hidden, whoever it
  belongs to, and the mask shows the name (`***telephone***`). The core has no format of its own,
  since each country and application writes them differently. These are examples to adapt:

  ```json
  {
    "evidence_patterns": [
      { "name": "email", "pattern": "[\\w.+-]+@[\\w-]+\\.[\\w.-]*\\w" },
      { "name": "identity-document", "pattern": "\\b\\d{2}\\.?\\d{3}\\.?\\d{3}-?[A-Z]\\b" },
      { "name": "account-number", "pattern": "\\b[A-Z]{2}\\d{2}(?: ?\\d{4}){4}\\b" },
      { "name": "telephone", "pattern": "\\+\\d{2}(?: ?\\d{3}){3}\\b" }
    ]
  }
  ```

  `flags` takes `i`, `m`, `s` or `u`. `npm run config:check` refuses a pattern that matches the empty
  text or the ordinary words of a page, and one that takes too long on a text that almost matches.
- **By value**, in code: `rememberSecret(value)` (`helpers/run-secrets.ts`) hides one value the run
  learned. When the application also writes it another way, give the other forms:

  ```ts
  rememberSecret(document, {
    forms: (value) => [value.toLowerCase(), value.replace(/^(\d{2})(\d{3})(\d{3})/, '$1.$2.$3-')],
  });
  ```

None of them reads a picture or knows a person's name. On an environment with data of real people,
run with `QA_PAGE_EVIDENCE=off`, which keeps no copy of a page
([running tests](running-tests.md#on-an-application-with-real-data)).

## 5. Map it

```sh
npm run app:map -- --pack <pack> --write
npm run app:map -- --pack <pack> --actor <role> --write   # signed in, after a run wrote the role's state
```

The walk only reads: it aborts every request that is not a `GET`, `HEAD` or `OPTIONS` and never
leaves the application's origin. When it blocked another origin, it prints which: if the page takes its data,
styles or fonts from there, declare it, and only reads pass (an exploratory session reads the same
list):

```json
"app_map": { "read_origins": ["https://api.example.test"] }
```

A page that renews its session with a write when it loads (a token
refresh) declares that request in `app.json` `app_map.session_writes`, the only write the walk lets
through. The map, `apps/<pack>/docs/app-map.json`, is tracked, so a change in
the application shows up as a diff, and it is the structural source of intake. Once the pack has an
entry in the `ci` environment, the weekly [app map drift](running-tests.md#app-map-drift) check
compares it with the live application. Once a map exists,
the accessibility lane sweeps its routes.

To see one page as a role, or what a control opens, without a map and without saving:

```sh
npm run app:look -- --pack <pack> --route /orders --actor <role> --step 'click button "Filters"'
```

It aborts and lists every write, and keeps the accessibility tree, the requests and a picture of
each step under `reports/look/`, with the values of `secret_keys`, `identity_fields` and
`evidence_patterns` hidden. A name the server writes into the HTML matches none of them unless a
pattern does: read the first look before you share it. On Git Bash, set `MSYS_NO_PATHCONV=1`.

## 6. Take a feature through the phases

From here the pack grows feature by feature: intake, design, automate, publish and run, each at its
own review gate. [Working with Claude Code](working-with-claude-code.md) shows how, and the
framework's repository has a
[worked example of every part](https://github.com/marceloancieta/web-qa-agentic-framework/tree/main/apps).
