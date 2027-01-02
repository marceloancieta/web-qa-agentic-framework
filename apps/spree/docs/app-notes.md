# Spree Commerce admin: application notes

Facts about the application that its specs rely on and its pages do not show: layout breakpoints,
messages, how sessions work, what is safe to change. Each one says how it was observed.

## Sessions

- **A sign-in gives two things**: an access token in the answer of `POST /api/v3/admin/auth/login`
  (a JWT for the `Authorization` header, valid 5 minutes) and the `spree_admin_refresh_token`
  cookie (`httpOnly`, `SameSite=Lax`, path `/api/v3/admin/auth`, 30 days). The dashboard keeps the
  access token in memory and gets a new one from the cookie on every page load
  (`POST /api/v3/admin/auth/refresh`). Observed through the API and the dashboard's requests,
  2026-11-10.
- **The refresh cookie is single-use.** Each refresh destroys it and sets a new one; a used cookie
  gets `401`. One sign-in therefore opens one browser context, and the pack's provider declares
  `singleUseSessions` so the core signs in again for each context. Observed through the API,
  2026-11-10; Spree's `RefreshToken#rotate!`.
- **A password change revokes every refresh cookie of the account** (`RefreshToken.revoke_all_for`),
  so `npm run app:up -- --pack spree` ends the admin's sessions when it sets a new password. Spree's code.
- **Lockout**: five wrong passwords lock an account for 30 minutes, and the right password is
  refused meanwhile with "Account temporarily locked. Try again later.". `npm run app:up -- --pack spree` clears
  the lockout of the admin; any other account a case locks is its own. Observed with a probe account,
  2026-11-10; Spree configuration.
- **Rate limits** on sign-in, refresh and the API per client IP are raised in `apps/spree/service/compose.yml`,
  since every worker of a run shares one IP.

## The store and its data

- The dashboard's routes carry the store's id, `/dashboard/store_<id>/...`. The sample data gives
  the same ids on every install (the store, the products, the customers, the orders), observed on
  three installs on 2026-11-10, but cases take the store's route from the page a sign-in lands on.
- The sample data (`spree:load_sample_data`) holds 38 products, 125 variants, the orders `#R1001`
  and `#R1002` of the customer `spree@example.com`, and customers; it is the same on every install.
  The default order of the products list changes as background jobs update products, so no case
  relies on a row's position.
- Staff are invited, not created: a role, an invitation in it, the invitation's acceptance link
  (read by an admin through the API) and its acceptance with a password. No email has to be read,
  though the invitation is also sent: every provisioned member has been sent an "Invitation to join
  Shop" before anything else, so a case picks its messages by subject. Observed in the mail catcher,
  2026-11-25.

## Mail

- Every email goes to the mail catcher of `apps/spree/service/compose.yml` (`SMTP_HOST=mailpit`) and nowhere
  else. Spree sends it from a job that runs inside its web process, after the request that caused it
  has answered: a reset email arrived 1.6 s after "Send reset link". Cases wait for the message
  (`mail.waitForMessage`), never for a fixed time. Observed with a probe account, 2026-11-25.
- The sender is the store's own address, `no-reply@example.com` in the sample data, whatever the SMTP
  settings say; subjects start with the store's name ("Shop Password Reset Instructions"). Observed,
  2026-11-25.
- A reset link stays valid for 15 minutes or until the password changes, whichever comes first;
  every link sent before a change is refused afterwards. Asking twice gives two links that both work
  until one is used. Spree's `generates_token_for :password_reset`; observed with a probe account,
  2026-11-25.
- The reset link in the email leads to `<base_url>/reset-password`, which answers `404`; the page is
  `<base_url>/dashboard/reset-password` (G1 of `docs/features/password-reset.md`). The dashboard
  builds the link from its origin alone. Observed, 2026-11-25.
- A signed-in member who opens a reset link is sent to the dashboard instead of the form, so a case
  opens the links in a context without a session. Observed, 2026-11-25.

## Design and motion

- The design system is the stylesheet's own: Tailwind 4 with custom properties on `:root`
  (`--background`, `--foreground`, `--primary`, `--border`, `--ring`, `--link`…), colours in oklch.
  `design-tokens.json` holds the ones the DESIGN cases read, each naming its variable
  (`docs/features/design.md`). Browsers report these colours as `oklch(…)`, `oklab(…)` or `rgb(…)`,
  so the cases compare them as pixels, never as text. Read 2026-11-25.
- On a coarse pointer (every touch device project) form controls are at least 1rem, against
  0.875rem with a mouse: the stylesheet's `@media (pointer: coarse)` rule.
- `prefers-reduced-motion: reduce` limits every transition to colour, shadow and opacity properties
  and runs every animation once in 0.01 ms, except `.animate-spin`. Menus then fade instead of
  scaling in. Read 2026-11-25.
- Two heading styles: the sign-in, the forgot-password page and the home dashboard use a bold
  2xl heading; a section (Orders, Products…) a semibold one, xl below 640 px and 2xl from 640 px.
  `/dashboard/orders` is not a route: it opens the home dashboard. Read 2026-11-25.
- The stylesheet also has a `.dark` theme, chosen through "Theme" in the user menu; a fresh context
  starts in the light theme.

## Pages

- The `spree` service keeps its uploaded files (product images) inside its container, and the
  `spree-db` service its rows; neither has a volume. When compose recreates `spree` alone (a change
  to its settings) the rows still name images whose files are gone, and the dashboard's product
  images answer `404`, which the page health guard reports as broken images. `npm run app:down -- --pack spree`
  then `npm run app:up -- --pack spree` starts both again with the sample data. Seen 2026-11-25.

- The dashboard is drawn by its scripts after the page loads; a page's heading can appear a moment
  before its form or its rows. The app map waits until the accessibility tree stops changing.
- A section a role cannot read still opens by its address: its heading and its buttons appear over
  an empty table (contract `docs/features/roles.md`, G1, G2).
- The home dashboard reads its reports with `POST /api/v3/admin/reporting/query`, which the app
  map blocks as a write; its charts are empty in the map.
- Product pages link to `/store_<id>/settings/stock-locations`, without `/dashboard`, which answers
  `404`; pressing the "Shop location" link loads that address and the page stays blank. Seen in the
  admin app map, 2026-11-10; confirmed on desktop Chromium and Pixel 7 and filed as `LOCAL-49`,
  2026-11-14. The app map leaves links outside `/dashboard` out (`app_map.exclude` `^/store_`), so
  the sweeps over the map no longer open that empty 404, and leaves out `/rails/` links too, which
  download files (the store's handbook PDF) instead of opening pages; rewritten 2026-11-14.
- The settings page shows its "Settings navigation" from 1024 px up (`hidden … lg:block` in the
  dashboard's code); below that, its cards in the main region are the only list. Observed on the
  tablet project (810 px), 2026-11-14.
- Below 768 px the sidebar is a dialog, "Sidebar", that "Toggle Sidebar" opens; from 768 px up it
  is on the page, with "Settings" in a list of its own below the other sections. Read in the
  dashboard's code (`max-width: 767px`) and on desktop Chromium and Pixel 7, 2026-11-14.
- On narrow screens a section's table scrolls sideways inside a container of its own (409 px on
  Orders at Pixel 7); the page itself does not scroll. Observed 2026-11-14.
- The admin API and the products list order the products differently, so a case matches a row
  against the store's product names rather than one name.
- Removing a member (`DELETE /api/v3/admin/admin_users/<id>`) takes them out of the store, not out
  of Spree: they still sign in and land on "You don't have access to any store". Observed on
  desktop Chromium and Pixel 7, 2026-11-14.
- An email field with a malformed address is stopped by the browser's own `type=email` check
  before the page validates it; the page's "Invalid email address" shows for an empty field only.
  Observed on desktop Chromium and Pixel 7, 2026-11-14.
- WebKit reports a fetch that a navigation cuts off as an uncaught error, "Fetch API cannot load
  <url> due to access control checks."; the page health guard leaves it out for a same-origin URL
  (`cutOffSameOriginFetch`). The dashboard retries a refused list, and the next page cuts the retry
  off. Observed on desktop WebKit and the tablet, 2026-11-14.
- A refused section asks for more than its list: Products, opened by the orders reader, is refused
  `products`, `custom_field_definitions`, `markets` and `dashboard/counters` (`403` each), and shows
  no message (`LOCAL-48`); `channels`, `reporting/schema` and `POST reporting/query` are refused too
  when the pages ask for them before the next page loads. Observed on desktop Chromium and Pixel 7,
  2026-11-14.
- Every page has a "Notifications" region (`role=region`, `aria-live=polite`) that is empty, and so
  not visible, until a toast arrives. The dashboard's controls carry run data in their names: the
  date range of the dashboard ("Oct 16 – Nov 14"), the unread count of the notifications and the
  progress of "Getting Started". With the sidebar out of the page below 768 px, the accessibility
  sweep waits for each route's headings only (`a11y_sweep.ready` in `app.json`). Observed in the
  first sweep, 2026-11-16, where every route waited on one of those marks.
- On desktop Firefox a click on "Send reset link" is lost at times: the page receives the move and the
  release of the mouse and no press, nothing in it changes, and Playwright reports the click done.
  Seen in 13 of 4,500 clicks in the Linux image of Playwright 1.66.1, 2027-01-02; the cause is not
  known (GATE-45). `ForgotPasswordPage.requestSent` fails at once and names the mouse events that
  arrived.
