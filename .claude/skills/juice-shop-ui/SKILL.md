---
name: juice-shop-ui
description: Facts about OWASP Juice Shop that the app map does not show - sessions, page behaviour, limits. Read before designing, automating or running cases of the juice-shop pack.
---

# OWASP Juice Shop

A web shop that is insecure on purpose, built for security training, run locally from its official
image pinned by digest in `apps/juice-shop/service/compose.yml`. The `local` environment allows writes and restarts
the container as the recovery of destructive cases. It is the fully worked pack: every phase,
actors, mocks, accessibility and visual checks. Its vulnerabilities belong to the Juice Shop
project; finding them is what it is for, and they are reported to this framework only when a case
depends on one.

## Before you start

- Reachability: `npm run app:up -- --pack juice-shop` starts the container and waits until it is healthy. If
  Docker is not running, say so and wait.
- Configuration: the pack's entry under `app.environments.<env>.packs.juice-shop` in qa-config.
- The pack's map: `apps/juice-shop/README.md`; the app map: `apps/juice-shop/docs/app-map.json`,
  with the routes it walks in `apps/juice-shop/app.json` `app_map`.

## Sessions

| Role | Account | How it signs in | What the session leaves behind |
|---|---|---|---|
| `anonymous` | none | a fresh context | the banner and `language` cookies of `apps/juice-shop/app.json` `cookies`, which every context gets |
| `customer` | created during the run, one per worker (`apps/juice-shop/builders/account-builder.ts`) | `POST /rest/user/login` through `apps/juice-shop/api/account-api.ts` | the token in local storage and a `token` cookie, the basket id (`bid`) in session storage |

The fixture writes the signed-in state of each worker under `.auth/<env>/juice-shop/`, the basket
id included. Design maps the signed-in routes with it,
`npm run app:map -- --pack juice-shop --actor customer --write`, into
`apps/juice-shop/docs/app-map.customer.json`, and never signs up an account of its own. Any spec
run with the `customer` fixture, such as the smoke, leaves a fresh state for it.

## Application notes

Read `apps/juice-shop/docs/app-notes.md` before designing: it holds what the application does that
its pages do not show, each fact with how it was observed. This skill does not repeat those facts;
it says what they change for each phase below.

## Devices

`breakpoints.toolbar` is 960 px. From there up the account is a toolbar button, below it a section
of the side navigation; `apps/juice-shop/components/account-menu.ts` hides the difference behind one
API, so a spec never branches on the device.

## What each phase must know

- Intake and design: the login form is the one form design may fill. The sign-up, basket, address
  and payment forms all write; their states after a submit are unobserved until a spec or a run
  shows them.
- Automate: accounts a spec creates cannot be removed, so every case asserts on its own account and
  never on counts or listings other runs share. A checkout case adds an address, a card or an
  order to its account, so it takes a customer of its own (`actor('customer', { fresh: true })`),
  not the worker's shared one. The order summary and completion page show 0.00¤ until their data
  arrives (LOCAL-13): wait for a product row before reading an amount. The login message does not say which field was
  wrong, so a case checks the generic text. A login through the form lands on `/#/search`; wait for
  that route before the next step.
- Run: a restart (the pack's `recovery`, or `npm run app:down -- --pack juice-shop` then `app:up`) empties
  the database, so data a run needs is created by the run. The ZAP lane's spider opens what
  `robots.txt` lists (`/ftp` and its files; the scan of 2026-11-03 fetched them), which can solve
  the shop's challenges, and the shop announces a solved challenge on the pages open at that moment.
  So `npm run lanes:zap -- --pack juice-shop` never scans the shop at `<base_url>`: it starts the
  compose service `juice-shop-scan`, a disposable copy on no host port, and removes it afterwards.
  It may run beside any other lane. `npm run lanes:zap-active -- --pack juice-shop` attacks such a
  copy: the parameters it finds and the requests of `zap-requests.json`, without signing in.
  It is not in the weekly work yet (GATE-46): the shop answers 429 to part of it and the lane fails.

## Known defects

Filed in the local tracker. Juice Shop's training vulnerabilities are filed like any defect, so the
cases that check them run as known gaps. The registries' Defect column says which cases cite each key.

| Key | What |
|---|---|
| LOCAL-1 (S1) | a customer reads another customer's basket by its id (REQ-BASKET-09) |
| LOCAL-2 (S2) | the search term is rendered as markup (REQ-SEARCH-04) |
| LOCAL-3 (S3) | `/#/basket` and the checkout routes open without a session (REQ-BASKET-10, REQ-CHECKOUT-12) |
| LOCAL-4 (S3) | the password counter reads `/20` while the field takes 40 |
| LOCAL-5 (S2) | the title of the search list is not a heading |
| LOCAL-6 (S2) | the toolbar's search box has no accessible name |
| LOCAL-7 (S2) | an order is placed without an address, a delivery method or a payment (REQ-CHECKOUT-11) |
| LOCAL-8 (S2) | anyone with an order id reads the order without a session (REQ-CHECKOUT-15) |
| LOCAL-9 (S2) | the checkout's radios have no accessible name |
| LOCAL-10 (S2) | the checkout's step buttons and Add New Address are named differently from their text |
| LOCAL-11 (S3) | the order summary and history have no heading for their content |
| LOCAL-12 (S4) | an address without a State shows an empty slot |
| LOCAL-13 (S3) | the summary and completion page show 0.00 amounts before their answers |
| LOCAL-14 (S3) | the address form refuses mobile numbers from 1000000 to 1111110 (REQ-CHECKOUT-03) |
| LOCAL-15 (S3) | a failed address save empties the form without saying it failed |
| LOCAL-16 (S2) | on a phone the Print icon covers Track Your Order in the order history |
| LOCAL-17 (S3) | a failed basket answer is shown as an empty basket |
| LOCAL-18 (S3) | the search page never says "Searching for products" while the catalogue loads |
| LOCAL-19 (unconfirmed) | a server error at the login shows the alert "[object Object]" |
| LOCAL-20 (S3) | the rating slider of the feedback form has no accessible name |
| LOCAL-21 (S2) | the feedback carousel of About Us has images without alternative text and cannot be reached with the keyboard |
| LOCAL-22 (S3) | a link in the text of About Us is told apart by colour alone |
| LOCAL-23 (S3) | the products table of the basket and the order summary has no column headers |
| LOCAL-24 (S3) | the email in the title of the basket and the order summary has too little contrast |
| LOCAL-25 (S3) | the stock ribbon of a product card has too little contrast |
| LOCAL-31 (S3) | the documents carry no Content-Security-Policy, Referrer-Policy or Permissions-Policy (`headers-known.json`; ZAP 10038 in `zap-known.json`) |
| LOCAL-32 (S3) | every response sends `Access-Control-Allow-Origin: *` (ZAP 10098) |
| LOCAL-34 (S2) | the decrease, increase and remove buttons of a basket row have no accessible name |
| LOCAL-35 (S3) | the Track Orders link of the completion page is told apart by colour alone |
| LOCAL-37 (S2) | the error colour has too little contrast: the refusal of the login, and the messages and invalid labels of the registration form |
| LOCAL-38 (S3) | a long address line runs out of the delivery step and the summary, which scroll sideways |
| LOCAL-39 (S2) | the progress bar of the registration form has no accessible name |
| LOCAL-40 (S2) | pressing a quantity button of the basket loses the keyboard focus |
| LOCAL-41 (S3) | a long email in the basket title runs out of its card and the viewport |
| LOCAL-42 (S4) | a very long search term runs out of the title of the product list |
| LOCAL-43 (S4) | an empty catalogue shows "All Products" and "0 of 0" without "No results found" |
| LOCAL-60 (S2) | the two-factor QR code has no text alternative, and the secret is never shown as text |
| LOCAL-61 (S3) | every load of the two-factor setup page logs a QR code console error |
| LOCAL-62 (S2) | the invalid-token message of `/#/2fa/enter` is not announced |
| LOCAL-63 (S2) | a used two-factor code is accepted again, and a pending-login token completes more than one login |
| LOCAL-64 (S3) | `totp_tmp_token` stays in local storage after the sign-in |
| LOCAL-65 (S3) | a failure message of the two-factor setup stays after a later success |
| LOCAL-66 (S4) | an empty token field says it is invalid, and an empty password field says nothing |
| LOCAL-70 (S2) | `html lang` stays `en` whichever language is chosen |
| LOCAL-71 (S3) | right-to-left languages keep the left-to-right layout |
| LOCAL-72 (S3) | the paginator's texts stay English in every language |
| LOCAL-73 (S2) | accessible names stay English in every language |
| LOCAL-74 (S3) | prices ignore the chosen language's number format |
| LOCAL-75 (S2) | the toolbar's home, basket and language buttons are named differently from their text |
| LOCAL-76 (S2) | every product card has the same accessible name, without the product |
| LOCAL-77 (S2) | the submit buttons of the forms are named differently from their text |
| LOCAL-78 (S3) | the deluxe membership button and the terms link of About Us are named differently from their text |
| LOCAL-80 (S3) | every page has the same title (`structure-known.json`, like the next two) |
| LOCAL-81 (S3) | the Deluxe membership page has no heading |
| LOCAL-82 (S4) | 14 pages have no `main` landmark |
| LOCAL-89 (S2) | `/ftp/` lists the files of a folder to anyone (`exposure-known.json`, like the next two) |
| LOCAL-90 (S3) | `/metrics` shows internal metrics without a session |
| LOCAL-91 (S3) | a malformed address shows a stack trace and the version of Express |
| LOCAL-94 (S2) | a token still works after the logout (`session-known.json`, like the next three) |
| LOCAL-95 (S2) | the sessions opened before a password change still work |
| LOCAL-96 (S2) | the session token never expires |
| LOCAL-97 (S2) | another site can change the user name of a signed-in customer |
| LOCAL-98 (S3) | in the checkout, the address and the card arrive late and move the controls; the page objects wait for them before a click |
| LOCAL-99 (S1) | the sign-in puts the email into its SQL query (`zap-known.json`, like the next one) |
| LOCAL-100 (S2) | the product search puts its text into the SQL query |

## Accessibility baseline

`apps/juice-shop/a11y-known.json` holds the known violations, each with a tracker key and an expiry.
The completion page's route holds the order id, so its entry uses route `*`.
