# Spree Commerce admin pack

The admin dashboard of [Spree Commerce](https://spreecommerce.org) 6, run locally in Docker (the
`spree` and `spree-db` services of [`service/compose.yml`](service/compose.yml), pinned by
digest), with the mail catcher `mailpit` that receives every email Spree sends (ADR 0014). The
storefront is not part of the pack.


## Features

| Feature | Contract | Registry |
|---|---|---|
| `LOGIN` | [admin sign-in](docs/features/login.md) | [sign-in cases](registry/login.md) |
| `ROLES` | [staff roles](docs/features/roles.md) | [staff role cases](registry/roles.md) |
| `PWRESET` | [admin password reset](docs/features/password-reset.md) | [password reset cases](registry/password-reset.md) |
| `DESIGN` | [design system and reduced motion](docs/features/design.md), against [`design-tokens.json`](design-tokens.json) | [design cases](registry/design.md) |

## Layout

| Path | Holds |
|---|---|
| `fixtures.ts` | the `admin` actor, and the provisioned `staff`, `orders-reader` and `catalog-editor` (a role, an invitation and its acceptance through the admin API, removed when the worker ends), each signed in through the admin API once per context (`singleUseSessions`) |
| `api/auth-api.ts` | the admin sign-in, the access token and the single-use refresh cookie; `whoami` reads a context's session |
| `api/staff-api.ts`, `api/catalog-api.ts` | roles, invitations and members; the status of a section's list; the products' names |
| `builders/staff-builder.ts` | members, their names and roles, each actor's permissions, unknown addresses |
| `builders/password-builder.ts` | passwords of a chosen length, tokens Spree never issued |
| `pages/`, `components/` | the login, the forgot and reset password pages, a dashboard section, the settings, the page of a member without a store; the sidebar, the user menu and the page frame (the body the design cases read) |
| `flows/password-reset.ts` | asking for a reset and taking the link from the member's email in the mail catcher |
| `mocks/auth-mocks.ts` | a delayed sign-in answer, and a count of the sign-ins, reset requests and password changes sent |
| `mocks/dashboard-mocks.ts` | the home dashboard's reports held back, so its loading placeholders stay |
| `design-tokens.json` | the design system's tokens the DESIGN cases compare components with (ADR 0015) |
| `rules/TC-ROLES-07.yaml` | the admin API's answer per role and section |
| `registry/`, `specs/login/`, `specs/roles/`, `specs/password-reset/`, `specs/design/` | the LOGIN, ROLES, PWRESET and DESIGN cases and their specs |
| `specs/smoke/` | the smoke of the harness, on every device project (no case ids) |
| `specs/a11y/` | the accessibility sweep over the app maps (`@a11y-sweep`), against `a11y-known.json` |
| `specs/security/` | the security headers of the app maps' routes, against `headers-known.json` (ADR 0011); and the life of a session: logout, password change, expiry, another site (`api/session-life.ts` says how it travels) |
| `specs/visual/`, `visual/`, `visual.css` | the visual cases, their baselines per device project, and what every comparison hides (ADR 0009) |
| `a11y-known.json`, `headers-known.json`, `structure-known.json`, `third-parties-known.json`, `zap-known.json` | the known violations, header gaps, gaps in the structure of a route and ZAP alerts, and what its pages load from other origins, each with a tracker key and an expiry |
| `zap-requests.json` | the requests the active ZAP lane attacks besides what it finds, each with the status it answers |
| `docs/app-map.json`, `docs/app-map.admin.json` | the app maps, anonymous and as the admin |
| `docs/app-notes.md` | sessions, the store's ids, the sample data, page behaviour |

## Running it

```sh
npm run app:up -- --pack spree                    # start Spree and Mailpit, make the admin, load the sample data once
npx playwright test --project='spree-*'
npm run app:down -- --pack spree                  # remove the containers; the next start is empty
```

`app:up` ([`service/service.mjs`](service/service.mjs)) reads the admin's email and
password from the variables the `admin` actor names in qa-config (`SPREE_ADMIN_EMAIL`,
`SPREE_ADMIN_PASSWORD` in `.env`), creates that admin with the admin role of the store, sets the
password again when it differs and clears a lockout. A Spree that is already running keeps its data.
The application answers on `http://localhost:3100`, the dashboard under `/dashboard`. The mail
catcher's page and API answer on `http://localhost:8025`, the `mail_catcher` of the pack's entry in
qa-config; it keeps messages in memory, so a restart empties it.
