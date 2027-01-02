# Swag Labs pack

The public Swag Labs demo shop, tested read-only: qa-config gives it `allow_writes: false`, and
the application has no server state to change. Its login, product list and cart run in the browser,
so the pack signs its actors in and prepares their cart by building the cookie and the local
storage the application reads (`docs/app-notes.md`).

## Running it

```sh
npx playwright test --project='saucedemo-*'
```

The `standard` actor needs `SAUCEDEMO_STANDARD_USER` and `SAUCEDEMO_PASSWORD` in the environment
or the local `.env`; `.env.example` says where their values come from.

`npm run lanes:faults -- --pack saucedemo` runs the cases of `faults.json` as `problem_user` and
`error_user`, whose application is broken on purpose, and passes only when exactly the declared cases
fail. The lists come from the application's script; a live run on both devices confirmed them (2026-12-23).

Like every existing actor of the pack, these two need their variables in every run:
`SAUCEDEMO_PROBLEM_USER` and `SAUCEDEMO_ERROR_USER`.

## Sessions

- `anonymous`: a fresh context, no cookie.
- `standard` (`fixtures.ts`): the `session-username` cookie the application writes after a login,
  built from the account's user name. It lasts for the browser session, while the application's
  own cookie expires after 10 minutes. Only the login cases type a password.
- `locked-out`, `performance-glitch`, `visual`, `problem` and `error`: the demo's variant users, each
  named by a variable of its own in qa-config, signed in the same way when a case asks for one. The
  lockout case types its user name in the form instead.

## Layout

| Path | Holds |
|---|---|
| `app.json` | the pack manifest; version `live`, since the public site publishes none |
| `fixtures.ts` | the pack's `test` and the `standard` fixture |
| `faults.json` | the fault runs: who stands in for `standard`, which cases must fail and which must pass (ADR 0017) |
| `api/` | the session cookie, and the cart in local storage |
| `builders/` | user names and passwords no account has; the products the cases use |
| `pages/`, `components/` | the login, the product list, a product, the cart and the home page of the smoke; the header with its menu and cart button |
| `specs/login/`, `specs/inventory/`, `specs/cart/` | each feature's automated cases |
| `specs/visual/`, `visual/` | the visual cases and their baselines, one per device project (ADR 0009) |
| `specs/security/` | the security headers of the app maps' routes, against `headers-known.json` (ADR 0011) |
| `a11y-known.json`, `headers-known.json`, `structure-known.json`, `third-parties-known.json` | the known violations, header gaps and gaps in the structure of a route, and what its pages load from other origins, each with a tracker key and an expiry |
| `specs/smoke/` | the home page smoke and the sign-in smoke of the harness (no case ids) |
| `specs/a11y/` | the accessibility sweep over the app maps |
| `specs/perf/` | the web vitals (`@web-vitals`) of the login page, a few anonymous visits; only `npm run lanes:web-vitals` selects them (ADR 0012) |
| `docs/app-map.json`, `docs/app-map.standard.json` | the app map, anonymous and as `standard` |
| `docs/app-notes.md` | where the application departs from what its pages show |

## Features

| Feature | Contract | Registry |
|---|---|---|
| `LOGIN` | [sign-in](docs/features/login.md) | [sign-in cases](registry/login.md) |
| `INVENTORY` | [product list](docs/features/inventory.md) | [product list cases](registry/inventory.md) |
| `CART` | [cart](docs/features/cart.md) | [cart cases](registry/cart.md) |
