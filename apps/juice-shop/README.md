# Juice Shop pack

[OWASP Juice Shop](https://owasp.org/www-project-juice-shop/) is a web shop that is insecure on
purpose, built for security training. It runs locally from its official image, pinned by digest in
[`service/compose.yml`](service/compose.yml), and is the pack where every part of the framework
is shown: the five phases, actors, mocks, accessibility and visual checks.

Its vulnerabilities belong to the Juice Shop project; finding them is what it is for. A defect of
this framework is reported here.

## Running it

```sh
npm run app:up -- --pack juice-shop                       # start the container and wait until it is healthy
npx playwright test --project='juice-shop-*'
npm run app:down -- --pack juice-shop                     # stop it; the next start has an empty database
```

To watch a run, open the browser and slow every action down (`QA_SLOWMO`, in milliseconds), or step
through it with `--debug`, or replay it action by action with `--ui`:

```sh
QA_SLOWMO=800 npx playwright test --project=juice-shop-desktop-chromium --headed --workers=1
```

The `local` environment of `qa-config.example.json` points the pack at `http://localhost:3000`,
allows writes and restarts the container as the recovery of destructive cases.

## Sessions

| Actor | Account | How it signs in |
|---|---|---|
| `customer` | created during the run, one per worker (`builders/account-builder.ts`) | `POST /rest/user/login`; the token goes to local storage and a `token` cookie, the basket id to session storage, as the frontend does after its own login |
| `anonymous` | none | a fresh context |

Every context carries the cookies of `app.json` `cookies`: they dismiss the welcome and cookie
banners and fix the language. Accounts are not removed; the [application notes](docs/app-notes.md) say why.

## Layout

| Folder | Holds |
|---|---|
| `api/` | `AccountApi` (sign-up, login, the signed-in account), `BasketApi`, `CatalogueApi` (products, and the most stocked ones a run can order), `CheckoutApi` (addresses, cards, delivery methods, orders, tracking), `LanguageApi` (the languages the shop offers), `TwoFactorApi` (status, setup, and the sign-in with a code) |
| `builders/` | accounts with a unique email and a random password; addresses and fake cards (numbers starting 9000); search terms with no match, with markup or very long; two-factor codes that are wrong |
| `pages/` | the login, registration, search, basket and about pages, the two-factor setup and code pages, and each checkout step, from the address to the order history |
| `components/` | `AccountMenu`: one API for the toolbar menu (from 960 px wide, `breakpoints.toolbar`) and the side navigation below it; `Toolbar`: the search box and the basket button; `LanguageMenu`: the menu of languages and the cookie that keeps the choice |
| `flows/` | `shopping.ts`: sign in and register through the forms, search and add, and each checkout step, shared by the journeys and the feature specs; `two-factor.ts`: a customer with two-factor authentication on, and the password step of its sign-in |
| `mocks/` | `account-mocks.ts`: a failed or slow login, security questions that do not load; `shop-mocks.ts`: a failed, slow or empty catalogue, a failed basket; `checkout-mocks.ts`: a failed address save, a slow basket or order answer; `language-mocks.ts`: pseudo-localized messages |
| `rules/` | the decision tables of the login, sign-up and two-factor setup forms |
| `specs/smoke/` | the harness smoke: a customer starts signed in through the API, and the API client shares its session, on every device project |
| `specs/login/`, `specs/signup/`, `specs/basket/`, `specs/search/`, `specs/two-factor/`, `specs/i18n/` | each feature's automated cases |
| `specs/security/` | the security headers of the app maps' routes, against `headers-known.json` (ADR 0011); and who reaches each route and API call, against `access.json` (`@access-sweep`), which only `npm run lanes:access` selects (ADR 0022); and the life of a session, against `session-known.json` (`api/session-life.ts` says how it travels) |
| `a11y-known.json`, `exposure-known.json`, `headers-known.json`, `session-known.json`, `structure-known.json`, `third-parties-known.json`, `zap-known.json` | the known violations, addresses the server exposes, header gaps, what a stolen session is still good for, gaps in the structure of a route and ZAP alerts, and what its pages load from other origins, each with a tracker key and an expiry |
| `zap-requests.json` | the requests the active ZAP lane attacks besides what it finds, each with the status it answers |
| `specs/journeys/`, `specs/checkout/` | the journeys (`@e2e`) and the checkout cases |
| `specs/a11y/` | the accessibility sweep (`@a11y-sweep`): every route of the app maps, as each map's role, against `a11y-known.json`; only `QA_A11Y_SWEEP=1` selects it (`helpers/a11y-sweep.ts`) |
| `specs/perf/` | the web vitals (`@web-vitals`) of the product list and the login page, against the environment's budget; only `npm run lanes:web-vitals` selects them (ADR 0012) |
| `specs/visual/`, `visual/` | the visual cases and their baselines, one per device project, rendered in the pinned image: `npm run lanes:visual` compares, `npm run lanes:visual -- --phase automate --update` rewrites them (ADR 0009) |
| `visual.css` | parts hidden in every visual comparison because they change between starts, such as the cards' stock ribbons (`app.json` `visual.stylePath`) |
| `docs/app-map.json` | the app map: `npm run app:map -- --pack juice-shop --write` walks the routes of `app.json` `app_map` read-only; `npm run app:map:check -- --pack juice-shop` reports drift |
| `docs/app-map.customer.json` | the same walk signed in as `customer`, plus the basket and checkout routes of `app.json` `app_map.actors.customer`: `--actor customer` with either command, after a spec run that signed a customer in |

## Features

| Feature | Contract | Registry |
|---|---|---|
| `LOGIN` | [sign-in](docs/features/login.md) | [sign-in cases](registry/login.md) |
| `SIGNUP` | [sign-up](docs/features/signup.md) | [sign-up cases](registry/signup.md) |
| `BASKET` | [basket](docs/features/basket.md) | [basket cases](registry/basket.md) |
| `SEARCH` | [product search](docs/features/search.md) | [search cases](registry/search.md) |
| `CHECKOUT` | [checkout](docs/features/checkout.md) | [checkout cases](registry/checkout.md) |
| `TWOFACTOR` | [two-factor authentication](docs/features/two-factor.md) | [two-factor cases](registry/two-factor.md) |
| `I18N` | [languages](docs/features/i18n.md) | [language cases](registry/i18n.md), `@i18n` in the locale projects |
| `JOURNEY` | [journeys](docs/features/journeys.md), across the features above | [journey cases](registry/journeys.md), tagged `@e2e` |

## Facts about the application

What the application does that its pages do not show (the breakpoint of the account menu, the
generic login message, where a login lands, why accounts stay) is in
[`docs/app-notes.md`](docs/app-notes.md). What an agent needs before working on the pack is in its
skill, [`juice-shop-ui`](../../.claude/skills/juice-shop-ui/SKILL.md).
