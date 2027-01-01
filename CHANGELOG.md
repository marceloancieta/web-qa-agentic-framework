# Changelog

All notable changes to this project are recorded here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/), versions follow
[Semantic Versioning](https://semver.org/spec/v2.0.0.html), and each section is generated from the
commit history by `scripts/changelog.mjs`.

## [0.5.0] - 2027-01-01

### Breaking changes

- **feat(core):** an environment stops the writes it does not allow (#100) (CORE-24, GATE-31, CORE-28) `714491d`
- **feat(core):** a verdict that can be trusted (#102) (GATE-37, GATE-38, GATE-26, GATE-29, GATE-36, GATE-27) `522e0c7`
- **feat(core):** lanes, gaps and linters that say what they cover (#105) (CORE-35, CORE-38, CORE-31, CORE-29, GATE-34, GATE-28) `a50be3c`
  - BREAKING CHANGE: a lane or a tm command that names a pack the active environment does not configure, or an environment that configures none, is refused with exit 2.
- **feat(scripts):** a project holds only its own packs, and its pipelines run them (#107) (FUT-23, CI-18) `922857b`
  - BREAKING CHANGE: juice-shop:up, juice-shop:down, spree:up, spree:down and ci:spree are replaced by app:up, app:down and ci:pack with --pack <pack>. The Jenkinsfile has no SHARDS parameter. npm create web-qa no longer includes the example packs.
- **fix(core):** the evidence of a run keeps no session or personal data (#101) (CORE-22, CORE-39, CORE-34) `7c2ecd4`

### Features

- **core:** a session a script cannot start is saved by a person or simulated (#104) (CORE-25, CORE-30) `225421c`
- **scripts:** a generated project passes its gates (#103) (FUT-21, GATE-35, FUT-22, CORE-26, CI-16) `b12920f`
- **scripts:** a page is seen as a role, and the map says what it blocked (#106) (CORE-23, CORE-33) `8d6040e`
- **scripts:** a generated project is tried beyond its gates, and so is its update (#108) (CI-17) `a6df95d`

### Fixes

- **scripts:** a project made on Windows keeps its hooks, and its gates hold under load (#109) (GATE-42, GATE-43) `30e7eb6`

### Other

- **docs(backlog):** plan v0.5.0 and v0.6.0 (#99) (FUT-21) `2a62382`

## [0.4.0] - 2026-12-24

### Features

- **ci:** the model summary runs weekly, inside checked limits (#92) (FUT-18) `7950ae8`
- **core:** npm run triage classifies a run's failures by rules (#85) (PROC-06) `4d19b6a`
- **core:** measure the triage on a report with known answers (#86) (GATE-17) `6dc628a`
- **core:** an optional model summary of the triage (#88) (CORE-21) `ee0a6df`
- **core:** web vitals are compared with the previous run on main (#90) (GATE-19) `a0a8da6`
- **core:** a lane that proves the suite detects its faults (#91) (GATE-18) `5581b1e`
- **core:** a drift lists what relies on each change (#93) (FUT-19) `dede73a`
- **lint:** lint-layers holds fixtures, builders and mocks to their layer (#84) (GATE-16) `415ba4d`

### Other

- **build(deps-dev):** Bump the npm-minor-and-patch group across 1 directory with 12 updates (#89) `a5f656e`
- **build(deps):** take the fixed releases of the advisories audit:deps reports (#80) (CI-14) `b0b5e96`
- **ci(deps):** Bump the actions-minor-and-patch group across 1 directory with 3 updates (#82) `1c58d6b`
- **ci(jenkins):** report the run to allure-report, not Allure TestOps (#83) (CI-15) `86429f6`
- **docs:** the documents match the code, and checks keep the packs' in step (#94) (DOC-06) `45c20e2`
- **docs:** a second review corrects the documents, and tables are checked (#95) (DOC-07) `aa95047`
- **docs(backlog):** is done, proven by the staged release of v0.3.0 (#74) (CI-09) `d28f14e`
- **docs(backlog):** plan v0.4.0 (#79) (CI-14) `4a83682`
- **docs(backlog):** are done (#87) (CI-15, GATE-16, PROC-06, GATE-17) `7713eab`

## [0.3.0] - 2026-11-30

### Features

- **cited-status:** read specs, app notes and known baselines, and a weekly online run (#19) (FUT-17) `2237f64`
- **core:** app map drift is checked weekly against the tracked maps (#12) (FUT-11) `e5353fd`
- **core:** locale projects, pseudo-localization, right-to-left and the Juice Shop language cases (#70) (FUT-04) `aba7e89`
- **explore:** chartered exploratory sessions run in a third mode, held by checks (#63) (FUT-08) `e910870`
- **hooks:** an agent's browser tools are held to the limits of design (#37) (GATE-12) `7fd629b`
- **juice-shop:** the ten approved checkout cases are automated, and FUT-17 moves to Done (#21) (JS-08) `dbe9ad1`
- **juice-shop:** the eight approved login cases are automated, and sideways scroll is measured where it happens (#29) (JS-08) `2283c20`
- **juice-shop:** the twelve approved sign-up cases are automated (#30) (JS-08) `70533ef`
- **juice-shop:** the fourteen approved basket cases are automated (#31) (JS-08) `f1a581a`
- **juice-shop:** the fifteen approved search cases are automated (#32) (JS-08) `1db0f2b`
- **juice-shop:** two-factor setup and sign-in are tested with TOTP codes the test makes (#57) (FUT-07) `ce1863e`
- **lanes:** web vitals against per-pack budgets, and a Lighthouse lane (#14) (FUT-03) `981ec81`
- **lint-docs:** a Done row that cites no closing commit is reported (#27) (GATE-14) `609db36`
- **security:** security headers swept in every run, and a ZAP baseline lane for local packs (#13) (FUT-06) `c9d3f38`
- **spree:** the Spree pack starts, signs its admin in and loads sample data with spree:up (#40) (FUT-01) `533cc3d`
- **spree:** the admin sign-in and the staff roles have their contracts (#41) (FUT-01) `957b34a`
- **spree:** the sign-in and staff roles are designed, automated, published and run in CI (#42) (FUT-01) `c1ec5c5`
- **spree:** the visual cases of the sign-in and the staff roles are automated with their baselines (#48) (SP-02) `02ee09b`
- **spree:** the visual cases of the sign-in and the staff roles are published (#51) (SP-02) `2edb337`
- **spree:** the ZAP baseline lane scans a disposable Spree (#54) (SP-03) `03dfc3d`
- **spree:** the password reset is tested through a mail catcher the test runs (#58) (FUT-07) `f2bc69d`
- **spree:** components are checked against the design tokens, and motion against reduce (#60) (FUT-05) `37ac114`
- **tracker:** the tracker keys the registries and contracts cite are checked for closed and unknown issues (#11) (FUT-16) `147dd15`

### Fixes

- **core:** the page health guard speaks on a case armed with knownGap (#23) (GATE-13) `6bff4aa`
- **core:** an accessibility scan waits for the page's animations to end (#61) (CORE-04) `a0ae9e7`
- **juice-shop:** a basket row is found by its exact name, not by text inside it (#38) (JS-08) `3590365`
- **spree:** a reset request whose click sends nothing fails at once and says so (#65) (FUT-07) `a2ddbd3`
- **tm:** a run is never reported to a project that holds none of its cases (#68) (TM-05) `93d2bfa`

### Other

- **build(deps-dev):** Bump the npm-minor-and-patch group with 4 updates; Playwright stays at 1.64.1 (#49) `d54f0ac`
- **build(deps-dev):** Bump @anthropic-ai/sdk from 0.135.0 to 1.8.0 (#52) `0ff11b9`
- **chore(deps):** the two known advisories are reviewed and kept until 2026-12-15 (#47) (CI-03) `49e6b40`
- **ci(browsers):** apt gets short timeouts and retries on a CI runner (#26) (CI-13) `dee8148`
- **ci(deps):** Bump the actions-minor-and-patch group across 1 directory with 2 updates (#34) `af0ad01`
- **ci(deps):** TypeScript 7 waits for typescript-eslint (#56) (CI-03) `2dccab5`
- **ci(github):** every job of the workflow has a time limit, and FUT-16, 11, 06 and 03 move to Done (#15) (CI-10) `377c76e`
- **ci(github):** the job limits leave room for a slow apt step, and CI-10 moves to Done (#16) (CI-10) `918d05d`
- **ci(github):** the apt packages of the browser install are cached between jobs (#17) (CI-11) `6b75ace`
- **ci(performance):** the ci budgets of Juice Shop are calibrated on three runs (#53) (GATE-15) `7defa3c`
- **ci(performance):** the web vitals lane gates each change, Lighthouse stays weekly (#72) (GATE-15) `f0197eb`
- **ci(release):** each tag gets a GitHub release with its changelog section (#22) (CI-12) `267f8aa`
- **ci(release):** create-web-qa is staged, and reaches the registry once the owner approves it on npm (#39) (CI-09) `206c2d1`
- **ci(spree):** the accessibility sweep of the Spree pack runs in CI against its baseline (#45) (SP-01) `3f88508`
- **docs(adr):** exploration is a third mode for chartered sessions (#20) (FUT-08) `242d407`
- **docs(backlog):** publishing create-web-qa from a release tag is done (#9) (FUT-12) `2f8ad1e`
- **docs(backlog):** open work moves to v0.3.0 now that v0.2.0 is released (#10) (FUT-12) `d0ea808`
- **docs(backlog):** caching the apt packages of the browser install is done (#18) (CI-11) `89928f9`
- **docs(backlog):** and SD-02 are done (#25) (CI-12, GATE-13) `1aa932b`
- **docs(backlog):** and GATE-14 are done (#28) (CI-13) `58d16b9`
- **docs(backlog):** is done (#33) (JS-08) `ecdec1f`
- **docs(backlog):** is done, and SP-01 SP-02 SP-03 bring the Spree lanes to CI (#43) (FUT-01) `08099e1`
- **docs(backlog):** is done, closed by the merge of the Spree accessibility sweep (#46) (SP-01) `4216f1f`
- **docs(backlog):** is done, closed by the merge of the Spree visual lane (#50) (SP-02) `fcbf18c`
- **docs(backlog):** is done, closed by the merge of the Spree ZAP lane (#55) (SP-03) `a0dfe7a`
- **docs(backlog):** is done, closed by the merges of the TOTP and mail catcher work (#59) (FUT-07) `ccf3a7c`
- **docs(backlog):** is done, closed by the merge of the design tokens and reduced motion work (#62) (FUT-05) `de66433`
- **docs(backlog):** is done, closed by the merge of the exploratory sessions work (#64) (FUT-08) `0725cd9`
- **docs(backlog):** a run is never reported to a project that holds none of its cases (#67) (TM-05) `72003d8`
- **docs(backlog):** is done, proven by Jenkins build 19 (#69) (TM-05) `0af911d`
- **docs(backlog):** is done, proven by the locale projects of PR #70's CI (#71) (FUT-04) `1a44c78`
- **test(core):** the mid-fade control holds the fade at its middle frame (#66) (CORE-04) `ca4688f`
- **test(saucedemo):** the placeholder contrast is filed and known to the a11y sweep (#24) (SD-02) `4286977`

## [0.2.0] - 2026-11-03

### Features

- **ci:** advisory AI review of pull requests (FUT-14) `449a21a`
- **core:** pairwise over browser, form factor and role (FUT-10) `1c18553`
- **core:** the a11y sweep follows the pairwise set (FUT-10) `eadca61`
- **gate:** mutation testing of the libraries, judged by the quality gate (FUT-15) `925c596`
- **template:** adopting the framework from the template, updates and pack removal (FUT-13) `6b3c1dd`
- **template:** the create-web-qa package (FUT-02) `a15f23e`

### Fixes

- **ci:** CodeQL has no open alert (#5) (CI-07) `c623788`
- **template:** the update tests keep their line endings on Windows (FUT-13) `16f8d87`
- **template:** the package tests let mutation testing start (FUT-02) `de045b1`
- **visual:** the basket title stays on one line in visual comparisons (#4) (CORE-20) `2b24c58`

### Other

- **ci(deps):** Node's typings stay on the Node major the project supports (#6) (CI-08) `cd40a34`
- **ci(release):** create-web-qa is published from a release tag with npm trusted publishing (#7) (FUT-12) `99bd43f`
- **docs(backlog):** the advisory AI review is done (FUT-14) `d895bdf`
- **docs(backlog):** the done row cites the sweep commit (FUT-10) `a9d9c80`
- **docs(backlog):** the changelog and the v0.1.0 tag are done (DOC-03) `c16cd09`
- **docs(backlog):** GitHub Flow on the public repository is done (#3) (DOC-05) `a11cd0c`

## [0.1.0] - 2026-11-02

### Features

- **ci:** sharded blob reports, ci:merge and a quality gate that refuses another run's report (CI-01) `f47f5a0`
- **core:** qa-config, device projects, preflight and layer linter (CORE-01, CORE-02, CORE-10, CORE-11, GATE-01) `12b64de`
- **core:** actors, accessibility, visual, network, evidence and page health fixtures (CORE-03..09) `58a7a83`
- **core:** scaffold:app, read-only app map, and the login page in the session probe (CORE-12..14) `5e8e527`
- **core:** QA_SLOWMO to watch a headed run (CORE-15) `41321bd`
- **core:** fresh actors, browser storage and watching for what must not appear (CORE-17) `31fbfed`
- **core:** the run's secrets removed from Playwright's own artifacts (CORE-18) `3775015`
- **gate:** mocked, known-gap, destructive, flake and a11y sweep lanes (GATE-08) `4448890`
- **gate:** lint-docs closing-commit rule (GATE-10) `52825ee`
- **gates:** harness and docs linters with the public-wording rule (GATE-02, GATE-04) `672badc`
- **gates:** registry format, suite linter, coverage status and traceability (GATE-03, GATE-05) `a05be7e`
- **gates:** quality gate and the visual lane in the pinned Playwright image (GATE-06, GATE-07) `ed0acfa`
- **juice-shop:** Juice Shop pack with sign-in smoke on desktop and mobile (JS-01..04) `b267400`
- **juice-shop:** intake of login, sign-up, basket and search, with signed-in maps (JS-05, CORE-16) `80d284c`
- **juice-shop:** registries of login, sign-up, basket and search, with decision tables (JS-05, GATE-09) `9302196`
- **juice-shop:** checkout intake from an observed walk, its gaps filed (JS-07) `efb7a59`
- **juice-shop:** checkout and journey registries, approved (JS-07) `f5ec183`
- **juice-shop:** journeys and a checkout sample automated, reviewed and run (JS-06) `79d8df3`
- **juice-shop:** blocks for the login, sign-up, basket and search sample (JS-06) `f73a71a`
- **juice-shop:** blocks the login, sign-up and search authors asked for (JS-06) `75df5d5`
- **juice-shop:** login, sign-up, basket and search sample automated and reviewed (JS-06) `db7795c`
- **juice-shop:** visual cases for login, search, basket and order completion (JS-06) `d34c717`
- **proc:** rules, templates and the cited status of contract rules (PROC-01, PROC-03) `b854691`
- **proc:** phase skills, the juice-shop-ui pack skill and checked references (PROC-02, PROC-04) `4530c9b`
- **proc:** spec-author, ui-spec-reviewer and behaviour-investigator agents (AGT-01, AGT-02, AGT-03) `f6b9e06`
- **proc:** evaluation fixtures for ui-spec-reviewer, measured on a first run (AGT-02) `8cd45ad`
- **proc:** end-to-end journeys as a capability of their own (PROC-05) `1c2a64f`
- **release:** release:check runs the checks before a tag (DOC-03) `37034b3`
- **saucedemo:** the pack with cookie sign-in, app maps and three feature contracts (SD-01) `d9d4bfd`
- **tm:** test-management and tracker adapters with read-back, devices and known gaps (TM-01..03) `457f6a5`
- **tm:** the allure-testops adapter publishes case definitions before a run (TM-04) `30a13fa`

### Fixes

- **ci:** the visual lane reaches Juice Shop on the compose network and shares the run id (CI-02) `6b695c0`
- **ci:** a re-run of failed jobs stays one run for the quality gate (CI-06) `c3defba`
- **core:** each run keeps and forgets its own secrets (CORE-18) `7af7642`
- **core:** the sweep's settle check is tested on a clock it controls (GATE-11) `78c42ba`
- **core:** the guard names logged errors, and screenshots wait for images (CORE-19) `1d330c8`
- **core:** the page health guard excuses the error a page logs for a request it cancelled (CORE-19) `fbd4248`
- **core:** the delayed answer unit test sees the loading indicator on a busy machine (CORE-19) `b10f9ed`
- **juice-shop:** first ci-environment run: WebKit fixes, @not-webkit, reset connections retried (CI-01) `f573cd2`
- **proc:** reviewer fixtures follow what W8 learned, measured again (AGT-02) `e26f88e`
- **release:** release:check runs the gates on Windows (DOC-03) `9046aab`
- **tm:** a known gap is uploaded to TestOps with the manifest's status (TM-04) `867f9f5`
- **tm:** a report to TestOps leaves the published test case as it was (TM-04) `fc4d4fa`
- **tm:** a run started within minutes of the one before is reported on its own (TM-04) `50b5c13`

### Other

- **chore(juice-shop):** 55 cases published and the first reported run (JS-06) `c83ee32`
- **chore(release):** version 0.1.0 and its changelog section (DOC-03) `566bc90`
- **chore(repo):** bootstrap repository, safety gates and agent guides (REPO-01) `678ffb6`
- **ci(ci):** GitHub Actions workflow and Jenkinsfile that only call the npm scripts (CI-02) `c92da8a`
- **ci(github):** CodeQL, npm audit, history scans and Dependabot (CI-03) `dac5b15`
- **ci(github):** GitHub Flow, required checks and pull-request titles (DOC-05) `c02e192`
- **ci(github):** the workflows run on the local machine with act (CI-05) `76a41e2`
- **ci(jenkins):** the Jenkinsfile runs on a Windows or a Linux agent (CI-04) `7db44f5`
- **ci(jenkins):** a build reports its run to Allure TestOps when it names the token's credential (TM-04) `010b328`
- **docs(adr):** the history as it is kept until the repository is public (DOC-02) `8ea81fc`
- **docs(backlog):** done, the first green CI run (CI-02) `2500082`
- **docs(backlog):** W8 closed with JS-07 and PROC-05 (JS-06) `92a4608`
- **docs(backlog):** the Jenkinsfile proven on a real Jenkins (CI-04) `489faf1`
- **docs(backlog):** the TestOps adapter proven on a real TestOps (TM-04) `6b72dc8`
- **docs(backlog):** release hygiene for W9 and later work in v0.2.0 (DOC-05) `15c8f73`
- **docs(backlog):** the SauceDemo pack is done (SD-01) `18a250c`
- **docs(backlog):** the deterministic settle check is done (GATE-11) `c656bb5`
- **docs(backlog):** one run id across re-runs is done (CI-06) `8e67900`
- **docs(backlog):** the local act runs are done (CI-05) `4806f9c`
- **docs(backlog):** the Jenkinsfile proven on Windows and Linux agents is done (CI-04) `daba3b3`
- **docs(backlog):** the intermittent page health and visual failures diagnosed is done (CORE-19) `d153f9a`
- **docs(backlog):** the documentation and history review before the release is done (DOC-02) `69fbde3`
- **docs(backlog):** the allure-testops adapter proven on a real Allure TestOps is done (TM-04) `80d0abe`
- **docs(community):** security policy, contributing guide and code of conduct (DOC-04) `6cddc1f`
- **docs(readme):** README, onboarding and guides (DOC-01) `bc88072`
- **docs(review):** documentation review before the release (DOC-02) `6a1ac9a`
- **test(juice-shop):** visual baselines for firefox, webkit, tablet and mobile-safari (CI-02) `720e51c`
- **test(saucedemo):** registries for sign-in, product list and cart (SD-01) `4218a42`
- **test(saucedemo):** specs of sign-in, product list and cart, five defects armed (SD-01) `18a766d`
- **test(saucedemo):** the 45 cases published and run with a report (SD-01) `9a3885d`
- **test(tm):** the adapter contract self-test asks the child runner for TAP (TM-01) `b4e6c85`
