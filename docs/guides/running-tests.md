# Running tests

How to choose what runs, where it runs and what it leaves behind. The `qa-run` skill does all of this
in a session, with a data gate before the run and every result explained after it
([`qa-run`](../../.claude/skills/qa-run/SKILL.md)); this guide is the same ground by hand.

## Choosing the environment

`QA_ENV` (or `app.default_environment` in qa-config) picks an environment. An environment names the
packs it runs, their base URLs, whether they allow writes, how each one recovers, and the device
projects ([ADR 0008](../adr/0008-per-pack-configuration.md)). The example configuration has
`local`, with two devices, and `ci`, with six.

To point one pack at another address for a single run, set `QA_<PACK>_BASE_URL`, the pack's name in
capitals with hyphens as underscores:

```sh
QA_MY_SHOP_BASE_URL=http://localhost:3001 npx playwright test --project='my-shop-*'
```

A case that fails with `Write guard:` sent a write the environment does not allow, and nothing was
changed unless the line says it was sent. Either the case does not belong there and skips, or the
pack declares the write
([what a run may write](adding-an-app-pack.md#what-a-run-may-write)). In a production environment a run
that would write is refused without a
[recorded exception](adding-an-app-pack.md#production).

## Choosing projects and cases

Projects are named `<pack>-<device>`; the devices are defined in
[`helpers/device-projects.json`](../../helpers/device-projects.json) and each environment picks its
own. A `unit` project runs the core's own tests. `npm run pairwise -- --env ci` prints which roles
each project needs so that every pair of browser, form factor and role is covered once.

An environment's `locales` in qa-config add a locale project per pack and entry,
`<pack>-<device>-<locale>` (`my-shop-desktop-chromium-es-es`): the device with that language and
time zone. Only the `@i18n` cases run there, and the other projects leave them out
([tagging](../../.claude/rules/tagging.md)). A result there is reported under its device and locale,
`desktop-chromium es-ES`.

```sh
npx playwright test --project='my-shop-*'                       # one pack, every device
npx playwright test --project=my-shop-mobile-chrome             # one pack, one device
npx playwright test --project='my-shop-*-es-es'                 # one pack, one locale
npx playwright test --project='my-shop-*' --grep @smoke         # by tag
npx playwright test --project='my-shop-*' --grep TC-LOGIN-03    # one case by its id
npx playwright test apps/my-shop/specs/basket/                  # one feature's specs
```

Every case carries a layer tag, the tags of the quality dimensions it covers and its handling tags
(`@desktop-only`, `@mocked`, `@known-gap`, `@destructive` and others). Their meaning, and what each
project leaves out, is in the [tagging rule](../../.claude/rules/tagging.md).

## Watching a run

```sh
QA_SLOWMO=800 npx playwright test --project=my-shop-desktop-chromium --headed --workers=1
npx playwright test --project=my-shop-desktop-chromium --debug    # step through with the inspector
npx playwright test --project=my-shop-desktop-chromium --ui       # replay action by action
```

`QA_SLOWMO` is the wait before each action, in milliseconds; the test timeout grows with it.

## Lanes

A lane runs one kind of case with what that kind needs before and after it. Unless its row says
otherwise, it takes the usual Playwright options (`--project`, a spec file, a narrower `--grep`) and
writes its report to `reports/lanes/<lane>.json`.

Every lane takes the packs the environment configures and names the ones it leaves out in one line,
so `npm run lanes:visual` needs no `--project` in an environment that serves some of the packs. A
pack you name (`--project`, `--pack` or a spec file) has to be configured there: otherwise the lane
is refused with exit 2, and so it is when the environment configures none. `npx playwright test`
keeps every pack, and one without an entry fails in its preflight.

| Lane | Runs | Notes |
|---|---|---|
| `npm run lanes:visual` | the `@visual` cases | in the pinned Playwright container, so screenshots match the baselines; it refuses `--update-snapshots` ([ADR 0009](../adr/0009-container-lanes.md)) |
| `npm run lanes:a11y` | an accessibility sweep over every route of the app maps, per role; in a `pairwise` environment (`ci`) each project sweeps only the roles `npm run pairwise` gives it | new violations fail; known ones are in the pack's `a11y-known.json` with a tracker key and an expiry |
| `npm run lanes:mocked` | the `@mocked` cases | answers come from route mocks, not the application |
| `npm run lanes:known-gap` | the `@known-gap` cases | then a summary of which gaps still fail as armed, which now pass and which the page health guard noted; a gap limited to some devices must fail there and pass on the others |
| `npm run lanes:destructive` | the `@destructive` cases | one worker, then each selected pack's recovery; refused for a pack without one |
| `npm run lanes:flake` | the `@quarantine` cases, ten times each, without retries | weekly in CI |
| `npm run lanes:zap -- --pack <pack>` | OWASP ZAP's baseline scan (a spider that submits no form, then the passive scan) of a disposable copy of one pack's application, in the ZAP image pinned in `docker/compose.yml` | local packs only: it refuses a pack whose base URL is not a loopback address or an application a pack brings (`apps/<pack>/service/compose.yml`), and one without a `<pack>-scan` service. It starts that copy in a compose project of its own, scans it and removes it, also on failure. New alerts of risk Low or above fail, and so does any request but GET, HEAD or OPTIONS; known alerts are in the pack's `zap-known.json` with a tracker key, an expiry and a reason. Reports in `reports/zap/` ([ADR 0011](../adr/0011-security-headers-and-zap-lane.md)) |
| `npm run lanes:zap-active -- --pack <pack>` | attacks (injection, traversal, server-side requests) on a disposable copy of one pack's application, which has no way out to the internet or this machine | the same packs as `lanes:zap`, and no option or `security_scope` opens another target. It attacks the parameters of the pages ZAP's spider finds and of the requests in the pack's `zap-requests.json`, signed in as nobody, for at most `--minutes` (10). A finding is one rule in one parameter; a known one is in `zap-known.json` with that place. It says what each rule sent and what a limit cut short, and fails when it attacked nothing. `--self-check` proves it on an application with defects. Weekly in CI ([ADR 0011](../adr/0011-security-headers-and-zap-lane.md)) |
| `npm run lanes:access` | who reaches each route and API call of the app maps: every role, a visitor without a session, another account of the same role, and a visitor who sends headers a server must not trust | against the pack's reviewed `access.json`; a route or call without a row fails, and so does an answer that proves nothing; a known gap has a tracker key and an expiry. Only inside the pack's `security_scope` ([ADR 0022](../adr/0022-declared-security-scope.md)) |
| `npm run lanes:web-vitals` | the `@web-vitals` tests: LCP, CLS and INP of a pack's pages over several visits, on one worker | medians against the environment's budget for the pack; engines without the APIs skip with the reason; a lane of every CI run, read by the quality gate, which also [compares it with an earlier run](#web-vitals-against-an-earlier-run) ([ADR 0012](../adr/0012-performance-lanes.md)) |
| `npm run lanes:lighthouse` | Lighthouse audits of the routes qa-config lists for each pack, per form factor (`--pack`, `--form-factor` narrow it) | median scores against the environment's minimums; HTML reports and `summary.json` in `reports/lighthouse/`, not a Playwright report; weekly in CI ([ADR 0012](../adr/0012-performance-lanes.md)) |
| `npm run lanes:faults` | the cases each pack's `faults.json` declares, signed in as an account whose application is wrong on purpose (`--pack`, `--run`, `--project`, `--workers`, `--headed`; no other Playwright option) | passes only when exactly the declared cases fail, each by its own assertion, and the ones that must pass do; a run whose fault exists on some devices names them (`on`) and takes only those; by hand, never in CI. Reports in `reports/faults/<pack>-<run>/`, which the quality gate refuses, and nothing for test management ([ADR 0017](../adr/0017-fault-lane.md)) |
| `npm run lanes:races -- --pack <pack> --route </route>` | one route, opened once for each file of the application's own origin that it loads, with that file held back (`--delay`, 3000 ms) | fails on what the page health guard finds only when a file comes late, and names the file; by hand, for a page that fails now and then. `--actor <role>` signs in, `--device` picks the device project, and no visit starts after `--limit` seconds (600), which names the files left. Results in `reports/races/`, nothing for test management |

How each lane is built is described at the top of [`scripts/lanes.mjs`](../../scripts/lanes.mjs),
the ZAP lanes at the top of [`scripts/zap-lane.mjs`](../../scripts/zap-lane.mjs) and
[`scripts/zap-active-lane.mjs`](../../scripts/zap-active-lane.mjs), and the fault lane at the top of [`scripts/fault-lane.mjs`](../../scripts/fault-lane.mjs), with the format of its
declaration in [`scripts/lib/faults.mjs`](../../scripts/lib/faults.mjs). The race sweep is in
[`helpers/startup-races.ts`](../../helpers/startup-races.ts).

The ZAP spider changes an application's state by following its links, which is why it
never scans the instance at the pack's base URL, and why the ZAP lane may run beside the others. In CI
it is a job of its own.

The security headers of each pack's documents are checked in every run, not in a lane: the sweep in
`apps/<pack>/specs/security/headers.spec.ts` opens one route per document of the app maps and fails
on a gap its `headers-known.json` does not list (`helpers/security-headers.ts` names the rules).

What each page loads from other origins is checked by `npm run lanes:a11y`, whose sweep has every route
of the app maps open anyway: it fails on a script, a frame or an origin that
`third-parties-known.json` does not list, and on a script of another origin without an `integrity`
attribute (`helpers/third-parties.ts` says what is listed and what an entry excuses). That failure
comes before the accessibility scan of the same route.

What the server hands out by mistake is checked by hand, one pack at a time, with
`npm run exposure -- --pack <pack>`: environment files, repository folders, backups, debug and status
pages, source maps, and error pages that show a stack trace or a version. It is an active check, so
it runs only inside the pack's `security_scope`
([ADR 0022](../adr/0022-declared-security-scope.md)), and a finding that
`exposure-known.json` does not list fails it. Its report, in `reports/security/`, keeps the address
and the kind of content, never the content. [`scripts/lib/exposure-paths.mjs`](../../scripts/lib/exposure-paths.mjs)
is the list.

The life of a session is checked in the ordinary run, on desktop Chromium, for a pack with a
`specs/security/session.spec.ts`: a token is refused after the logout, after a password change and
after its end, every login gives a new one, and a change sent from another site is refused. It is an
active check, so it stays inside the `security_scope`. A token whose end is far away is read and not
waited for, and the finding says so; `waitMinutes` of `checkExpiry` waits for a near one.

The structure of each route is checked without a browser: `npm run lint:structure`, a step of the
gates, reads the app maps and fails on a route without a title, a title of its own, a level 1
heading or a `main` landmark that `structure-known.json` does not list. The axe tags of the
accessibility lane report none of these. It is as current as the maps are; the drift lane below says
when they are not.

Baselines are design, not execution: only the automate phase rewrites them, with
`npm run lanes:visual -- --phase automate --update`, and the diff images are shown at its gate.

## App map drift

```sh
npm run app:drift                          # every pack of the environment QA_ENV names
npm run app:drift -- --pack my-shop     # one pack
npm run app:map:check -- --pack my-shop --actor customer   # one signed-in map, same rules
```

`app:drift` walks each pack again, read-only, and compares the result with its tracked
`apps/<pack>/docs/app-map.json`. It fails on a route added or removed, a changed title, a landmark,
heading or interactive element whose role or accessible name changed, and a form field whose type or
HTML constraints changed. It ignores what changes between two walks of the same application: the
order of entries, how many times an element repeats (it follows the data), the endpoints a page
called and its links. The full list, with the reasons, is at the top of
[`scripts/lib/app-map-drift.mjs`](../../scripts/lib/app-map-drift.mjs).

For a pack that drifted, `summary.md` also lists what relies on each change: the locators and
addresses in its pages, components and specs that name it, the tests that reach them and their
registry rows. It is read from the code and never changes the result of the check. A name or a route
only a run knows is listed as one that could match, not guessed, and text, test id and CSS locators
are not covered; how a match is made and what is left out is at the top of
[`scripts/lib/drift-reliance.mjs`](../../scripts/lib/drift-reliance.mjs).

The tracked maps are never written: each live map goes to `reports/app-map-drift/<pack>.json`, with
`summary.md` beside it and, after a drift, that list as data in `<pack>.reliance.json`. A pack that
does not answer is named with what to check, and the others are still compared.
[`app-map-drift.yml`](../../.github/workflows/app-map-drift.yml) runs it every
Monday and on demand in the `ci` environment, writes the summary to the run's page and keeps the live
maps as an artifact; it is not a check of any change. A drift that is expected is taken into the map
in a design phase (`npm run app:map -- --pack <pack> --write`), then into the contracts and specs it
touches.

## Reports

| Output | Where | Open it with |
|---|---|---|
| HTML report | `playwright-report/` | `npx playwright show-report` |
| Allure results | `allure-results/` | `npm run report:html`, then `reports/allure-report/index.html` |
| JSON report for the quality gate | `reports/playwright.json` | `npm run quality:gate` |
| Traces and screenshots of failures | `test-results/` | the HTML report, or `npx playwright show-trace <trace.zip>` |
| Failure triage | `reports/triage.md`, `reports/triage.json` | `npm run triage`, with the gate's `--report`s |
| Triage summary, optional | `reports/triage-summary.md`, `reports/triage-summary-requests.json` | `npm run triage:summary`, after the triage |

A case armed for a defect that appears at times
([ADR 0023](../adr/0023-defects-that-appear-at-times.md)) says in the HTML report, as the annotation
`intermittent-gap`, whether the defect appeared and in how many of the executions and runs this
folder keeps. The quality gate has a line for the run. To see how often it appears, repeat the case:
`npx playwright test --grep "@intermittent-gap" --repeat-each=10`.

Each run adds its results to `allure-results/`, and nothing empties it. `npm run report:html` builds
the report of the latest run and says which one it is; `-- --run <id>` shows another and `-- --all`
every one. `npm run results` lists the runs kept, and `npm run results:clean` says which older ones it
would remove, with their attachments; `-- --keep <n>` keeps the newest `n`, and `-- --write` removes
them. It never removes the latest run, nor one that wrote a result in the last ten minutes
([`scripts/run-results.mjs`](../../scripts/run-results.mjs)).

Every artifact is redacted after the run by the last reporter: the run's secrets, what a saved
session keeps under a secret or an identity key, and what the pack's
[`evidence_patterns`](adding-an-app-pack.md#hide-personal-data-from-the-evidence) match are removed
from traces, the failure context and every report. A value that is also an ordinary text, such as
`true`, is hidden only beside its key (`helpers/storage-secrets.ts` gives the rule). A file that
cannot be redacted is removed and fails the run, even when every case passed.

Do not pass `--reporter`: it replaces the configured reporters, the redaction among them, so the run
stops before its first case. Add a report through `QA_JSON_REPORT=<file>`, `QA_JUNIT_REPORT=<file>`
or `QA_BLOB_REPORT=1`. `--list` and the editor extension work as usual.

### On an application with real data

```sh
QA_PAGE_EVIDENCE=off npx playwright test --project='<pack>-*'
```

Redaction reads text: it cannot clean a picture, and it does not know a name nobody declared. On an
environment that holds data of real people, set `QA_PAGE_EVIDENCE=off`, in the command or in `.env`.
The run then keeps no copy of a page at all: no screenshot, trace or video, and not the page snapshot
Playwright adds to `error-context.md` for every failure, an armed known gap included. `QA_TRACE=off`
alone turns off the trace only. A case that asks for a recording (`--trace on`, the editor's trace
setting, `test.use`) fails with the reason, and visual checks are skipped. A failure is left with its
steps and its error message, which still quotes the values it compared, so declare the pack's
`evidence_patterns` as well. An exploratory session keeps its own evidence and does not read this
setting.

The quality gate gives a run one verdict, PASS, REVIEW or FAIL, from the pass rate, new
accessibility violations by impact, failed visual cases and, with `--previous`, the web vitals of an
[earlier run](#web-vitals-against-an-earlier-run); its thresholds are qa-config `quality_gate`.
A gate that judged nothing does not pass: without thresholds it exits 2 and names the key to add,
and when every check was skipped its verdict is SKIPPED, with exit 1.
`npm run triage` sorts every failed, flaky or unexpectedly passing case of the run
into a category by fixed rules (the header of `scripts/triage.mjs` lists them), with the rule that
fired and its evidence; it changes no result and no verdict. `npm run triage:corpus` measures those
rules on a report with known answers ([the corpus](../../scripts/__fixtures__/triage/README.md)). `npm run tm:report` sends a run's results to the configured test-management tool
([test management](../test-management.md)).

### A model's summary of the triage

`npm run triage:summary` asks a model which failures of the triage probably share a cause and what to
check next. It is off by default, and advice only: no result, gate or definition reads it
([ADR 0016](../adr/0016-optional-triage-summary.md)).

```sh
npm run triage
npm run triage:summary -- --dry-run   # writes the requests that would leave; sends none, needs no key
npm run triage:summary                # sends them, when the variables below are set
npm run triage:corpus -- --summary    # its rate beside the rate of the rules; sends one request
```

Set `QA_SUMMARY_PROVIDER=anthropic` and `QA_SUMMARY_API_KEY` in `.env`; the header of
[`scripts/lib/summary-provider.mjs`](../../scripts/lib/summary-provider.mjs) lists the model and the
budget. Each request is billed to the key's organization. When the summary is off, refused by its own
scan or unreachable, the command says why, exits 0 and the triage stands.

In GitHub Actions, [`triage-summary.yml`](../../.github/workflows/triage-summary.yml) does the same
every Monday over the latest finished run on `main`, and keeps the summary and its requests as the
`triage-summary` artifact. It needs the repository secret `QA_SUMMARY_API_KEY`; without it, the
summary is off and nothing is sent.

### Web vitals against an earlier run

The budgets fail a slow page. The quality gate can also compare the medians with an earlier run and
ask for a REVIEW when one got much worse within its budget
([ADR 0018](../adr/0018-web-vitals-against-the-previous-run.md)). The lane overwrites its report, so
keep the earlier one first:

```sh
npm run lanes:web-vitals -- --project='my-shop-*'
cp reports/lanes/web-vitals.json reports/web-vitals-before.json
# ... the change to compare, then:
npm run lanes:web-vitals -- --project='my-shop-*'
npm run quality:gate -- --report reports/lanes/web-vitals.json \
  --previous reports/web-vitals-before.json
```

Only measurements of the same environment, pack, route, role and device project are compared. How
much worse is too much is qa-config `quality_gate.web_vitals`: a share of the previous value, and a
smallest change per metric. An earlier file that is missing, unreadable or in an older format means
no comparison: the check is SKIPPED with the reason, and the verdict does not change. In GitHub
Actions, `npm run ci:previous-vitals` fetches the report of the last run on `main` whose web vitals
lane passed.

## Mutation testing

`npm run mutation` measures how well the unit tests of the framework's own libraries
(`scripts/lib` and `.claude/hooks/lib`) catch a change: Stryker changes one expression at a time,
runs the `node:test` suites against it, and counts the changes no test noticed. It takes about half
an hour, so it runs on demand and never inside `npm run gates`. There is one run per library, each
writing an HTML report (each surviving mutant, in its source) and a JSON report under
`reports/mutation/`: `scripts-lib` and `hooks-lib`. The quality gate then judges both JSON reports
as one score against qa-config `quality_gate.mutation` (verdict in
`reports/mutation/quality-gate.md`). To judge the reports again without running Stryker:

```sh
npm run mutation:gate
```

Settings are in [`stryker.config.mjs`](../../stryker.config.mjs), which also says why the hooks
library runs differently ([`stryker.hooks.config.mjs`](../../stryker.hooks.config.mjs)). The suites
that open a browser need the Playwright browsers installed, as for `npm run gates`.

## Sharding, as CI does

```sh
QA_BLOB_REPORT=1 npx playwright test --project='my-shop-*' --shard=1/4
# ... the other shards, then:
npm run ci:merge
npm run quality:gate -- --report reports/playwright.json --report reports/lanes/a11y.json \
  --report reports/lanes/web-vitals.json
```

One `QA_RUN_ID` covers the shards, the lanes, the quality gate and the report; the gate refuses a
report of another run. In GitHub Actions it is the run id without the attempt, so "Re-run failed
jobs" stays one run with the reports of the jobs that passed before. The workflow in [`.github/workflows/ci.yml`](../../.github/workflows/ci.yml)
is the reference.

CI runs each pack with `npm run ci:pack -- --pack <pack>`, and each of its lanes with
`--lane <lane>`. It starts the application the pack brings, empty, and makes up for the run the
accounts the environment does not hold; the account's password stays in memory. The blob of every
pack joins the others in `ci:merge`, and a lane writes `reports/lanes/<lane>-<pack>.json`. The visual
lane reaches the application by its service name and gets the variables of its accounts by name.
Which packs, shards and lanes a pipeline runs is in qa-config
([what the pipelines run](adding-an-app-pack.md#what-the-pipelines-run)), and
`QA_ENV=ci npm run ci:plan` prints it. With one `QA_RUN_ID`, `npm run quality:gate -- --planned .`
reads every report of that plan and fails when one is missing.

## The workflows on your machine

[`act`](https://github.com/nektos/act) runs the jobs of the GitHub workflows in Docker, so a change
to a workflow is tried before it is pushed. [`.actrc`](../../.actrc) holds the settings every
command needs: the runner image for each `runs-on` label, one job at a time, and the host network.
A job starts the application of its pack on the host's Docker, which publishes it on the host's
loopback; only the host network reaches it there, at the same address CI uses. A service name such as
`http://my-shop:3000` is another origin, and an application may offer less there, such as a social
login that works on `localhost` only.

```sh
act push -j gates                                  # the gates on Linux
act push -j suite --matrix pack:my-shop --matrix shard:1   # the gates, then one shard of a pack
act push -j lane --matrix pack:my-shop --matrix lane:a11y  # the gates, then one lane
act pull_request -j title -e <event.json>          # the title check, with a pull_request payload
```

A job runs the jobs it `needs` first, so every job of `ci.yml` starts with the plan and the gates. An event
file for the title check holds `{"pull_request": {"number": 1, "title": "<title>"}}`. A run that is
interrupted leaves its job containers running; `docker ps --filter name=act-` lists them.

What `act` does not reproduce:

| Job or step | Why |
|---|---|
| upload and download of artifacts | its artifact server does not speak the protocol of `upload-artifact` v7; the steps are skipped when `ACT` is set, and the reports stay in the job's container |
| `report`, and `required`, which needs it | without the artifacts there is nothing to merge; run `npm run ci:merge` and the quality gate on the host after the shards ([sharding](#sharding-as-ci-does)) |
| the visual lane | its container mounts the repository from the host's Docker, which does not see the copy inside the job; run `npm run lanes:visual` on the host, which uses the same pinned image |
| `codeql.yml` | needs GitHub code scanning to receive the results |
| the cache of the `apt` packages | the step is skipped, so `npm run ci:browsers` fetches them all |
| the job's environment | `act` passes the local env file to every job, and its values win over the workflow's `env`: a `QA_ENV` there picks another environment, and its admin variables keep `ci:pack` from generating its own. Try a job as CI runs it with `--env-file` naming an empty file |
| `schedule` triggers | the flake lane runs with `act workflow_dispatch -j flake`, the drift check with `act workflow_dispatch -W .github/workflows/app-map-drift.yml`, the cited keys with `act workflow_dispatch -W .github/workflows/cited-status.yml`; `triage-summary.yml` has no other trigger: run its commands on the host |

The jobs share the applications of the host, while on GitHub each job starts its own: the
destructive lane restarts it, and the next job sees a fresh one. A failure seen only under `act`
is repeated with `npm run lanes:flake` before it is treated as a defect.
