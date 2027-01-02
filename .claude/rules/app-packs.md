---
paths:
  - 'apps/**'
  - '.claude/skills/**'
  - 'qa-config*.json'
---

# App packs

Each application under test is a pack in `apps/<name>/`. The core (`helpers/`, `fixtures/`,
`scripts/`) never imports from a pack; `npm run lint:layers` (core-imports-pack) reports an import
that does. ADR 0005 gives the layers, ADR 0008 the configuration.

## Which pack, which environment

- **The pack** comes from the request: the user names the application, or the routes belong to
  exactly one pack. When more than one could match, ask.
- **The environment** is `QA_ENV` when set, otherwise `app.default_environment` in qa-config. Its
  `projects` list the device projects it runs, and its `packs.<pack>` entry holds the pack's
  `base_url`, `allow_writes`, `recovery`, `ci` (what the pipelines run of it, `npm run ci:plan`),
  `actors` and `default_actor`. A pack without an entry in
  the environment cannot run there; there is no global fallback. `qa-config.json` belongs to one
  machine; without it, `qa-config.example.json` applies.
- **Writes** are held by the run itself (ADR 0019): with `allow_writes` `false` only the pack's
  `writes.always` pass, with `"declared"` also its `writes.declared`, with `true` everything. Any
  other write is aborted and fails its case. In production, writing also needs the entry's
  `production_exception`. Never widen a list or `allow_writes`, or write an exception, without the
  user asking for it.
- **Active security checks** run only inside the entry's `security_scope` (ADR 0022), never in
  production. It records a permission somebody gave in writing: never write one, widen it or renew
  its expiry without the user giving you the reference.
- **Accounts** are named by the pack's `actors`: `provisioned` accounts are created during the run
  through the pack's API, one per worker, or one per test with `actor(role, { fresh: true })` for a
  case that changes what its account holds; `existing` accounts name the variables that hold their
  user and password. Values come from the environment, never from the config file.
- **Run one pack** with `npx playwright test --project='<pack>-*'`, one device of every pack with
  `--project='*-<device>'`.

## What a pack holds

| Path | Holds |
|---|---|
| `app.json` | name and version (part of every case identity), title, `login_path`, `testIdAttribute`, `breakpoints`, `third_party_hosts`, `example` (`true` in a pack that comes with the framework, which `npm run examples:remove` takes out), `secret_keys`, `identity_fields` and `evidence_patterns` (named formats, checked by `npm run config:check`) for redaction, `workers`, `visual` settings, `a11y_sweep.ready` (what tells the accessibility sweep a route is ready: its map marks, or its headings alone) and `a11y_sweep.exclude` (selectors it leaves out), `cookies` every context starts with (banners, language; never a session), `writes` (the requests that pass where `allow_writes` is not `true`, each with its reason; `scripts/lib/write-policy.mjs`), `app_map` routes, with the routes only a role reaches under `app_map.actors` and the session renewals the walk may send under `app_map.session_writes` and the other origins it may read under `app_map.read_origins`, and the addresses that are one page under `app_map.same_page`, `saved_session` (how long a session a person starts lasts, ADR 0021), `captcha.adapter`, `access_refused_at` (where the application sends whoever it refuses, besides the login) and `untrusted_headers` (the groups of the authorization sweep's headers turned `off`, and the pack's own under `add`; `scripts/lib/untrusted-headers.mjs`); checked by `loadAppPack` (`helpers/app-pack.ts`) whenever Playwright loads its configuration, so every run and `npm run gates` refuse a broken one |
| `README.md` | the map of the pack: how to run it, its sessions, its layout, facts about the application |
| `fixtures.ts` | the pack's `test`: `createTest(provider)` with its way of creating and signing in accounts, plus one fixture per role |
| `service/` | optional: the application the pack brings. `compose.yml` has a service named after the pack and what it needs, with the disposable copies `<pack>-scan` and `<pack>-explore` under their profiles; `service.mjs` prepares it when starting its containers is not enough (`scripts/lib/app-service.mjs`, ADR 0020). `npm run app:up -- --pack <pack>` starts it |
| `api/` | thin clients over `APIRequestContext` that prepare and verify state |
| `builders/` | data: accounts, products, texts at the boundaries; unique per run |
| `pages/`, `components/` | page objects; locate and act, never assert |
| `flows/` | business tasks used by two or more specs |
| `mocks/` | the pack's network handlers, over the core `helpers/network.ts` |
| `simulated-sessions.json` | the invented browser state of each actor with a simulated session (ADR 0021), when the pack has one |
| `captcha/` | the pack's own CAPTCHA adapters, when it brings one (`helpers/captcha.ts`) |
| `rules/` | decision tables as YAML |
| `specs/` | Playwright specs |
| `visual/` | visual baselines, one folder per device project, rendered only in the pinned container |
| `visual.css` | optional: parts hidden in every visual comparison because they change between runs (`app.json` `visual.stylePath`) |
| `a11y-known.json` | known accessibility violations, each with a tracker key and an expiry |
| `access.json` | who may reach each route and API call of the app maps, reviewed by a person: the roles that get in, what an account gets from another's object (`others`), and the known gaps with a tracker key and an expiry (`scripts/lib/access-table.mjs`); the access lane checks it |
| `headers-known.json` | known security header gaps (rule, route, cookie for a cookie rule), each with a tracker key and an expiry (`helpers/security-headers.ts`) |
| `exposure-known.json` | optional: what the server is known to hand out by mistake (address, kind of content), each with a tracker key and an expiry (`npm run exposure -- --pack <pack>`; `scripts/exposure.mjs`) |
| `session-known.json` | optional: the known findings about the life of a session (check, token), each with a tracker key and an expiry (`helpers/session-life.ts`) |
| `structure-known.json` | known routes of the app maps without a title, a title of their own, a level 1 heading or a `main` landmark, each with a tracker key and an expiry (`npm run lint:structure`, in the gates; `scripts/lint-structure.mjs` defines the rules); a pack without the file is not checked, and the output says so |
| `third-parties-known.json` | the scripts, frames and origins of others its pages load, reviewed (kind, source, route), each with a tracker key and an expiry, and for a script its vendor changes in place the reason it has no `integrity` (`helpers/third-parties.ts`) |
| `design-tokens.json` | optional: the design system's tokens the pack's design cases compare components with, in the Design Tokens Community Group format (`helpers/design-tokens.ts`, ADR 0015); a unit test refuses a broken one in the gates |
| `zap-known.json` | accepted ZAP alerts of a local pack (plugin id, name), each with a tracker key, an expiry and a reason (`scripts/zap-lane.mjs`), and for a rule that attacks the place it holds for (`at`); the pack also needs a disposable `<pack>-scan` service in `apps/<pack>/service/compose.yml` for the lane to scan |
| `zap-requests.json` | the requests the active ZAP lane attacks besides what ZAP's spider finds: method, path, body and the status each answers (`scripts/zap-active-lane.mjs`). No real account or value |
| `faults.json` | optional: runs against behaviour of the application that is wrong on purpose, each with the actor that stands in, the cases that must fail and the ones that must pass, and the devices the fault exists on when not all (`scripts/lib/faults.mjs`, ADR 0017); `lint-suite` fault-run checks it and `npm run lanes:faults` runs it |
| `apps/<pack>/docs/app-map.json` | the app map (`npm run app:map -- --pack <pack> --write`); tracked, never edited by hand. `docs/app-map.<role>.json` is the same walk signed in as a role (`--actor <role>`) |
| `docs/features/` | feature contracts written at intake |
| `docs/sessions/` | the sheets of exploratory sessions, once there is one (`docs/templates/session-sheet.md`) |
| `apps/<pack>/docs/app-notes.md` | where the application behaves differently from what its pages suggest, with status; repro steps write `<base_url>` (`lint-docs` host-in-notes) |
| `registry/` | designed cases (`.claude/rules/registry.md`) |

The pack's skill (`.claude/skills/<name>-ui/SKILL.md`, from
[the pack skill template](../../docs/templates/pack-skill.md)) records what an agent needs to know
about the application that the app map does not show.

## A new pack

`npm run scaffold:app -- --name <pack> --base-url <url>` prints the files it would write and the
qa-config entry to add; `--write` writes them, with the entry in `qa-config.example.json`, and refuses when the pack or its skill already exists.
The skeleton runs at once: anonymous only, a home page object and a smoke spec under the page health
guard. The pack's skill starts as the template's example with the pack's name and title, and intake
fills its placeholders.
Never copy another pack by hand: facts about that application would come along and be wrong.
