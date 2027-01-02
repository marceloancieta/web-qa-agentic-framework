# Swag Labs: application notes

Facts about the application that its specs rely on and its pages do not show: layout breakpoints,
messages, how sessions work, what is safe to change. Each one says where it shows, how it was
observed and its status: `by design` (the application means it), `defect` (with its key) or `open`
(not yet known which). The routes are paths after `<base_url>`.

| Fact | Where | Observed | Status |
|---|---|---|---|
| The login runs in the browser: the user names it accepts and the password are built into its script, and no request reaches a server. A successful login writes a `session-username` cookie (path `/`, 10 minutes) holding the user name; the pack's actors are signed in by building that cookie, which here lasts for the browser session. | `/` | the application's script, read as text, 2026-10-31 | by design |
| A session counts when the cookie names an accepted user other than `locked_out_user`. | every route | the application's script, read as text, 2026-10-31 | by design |
| A protected page opened without a session sends the visitor back to `/`, which shows "You can only access '<path>' when you are logged in." | every route but `/` | the application's script, read as text, 2026-10-31 | by design |
| The cart lives in local storage under `cart-contents`, as a JSON array of product ids. | every route | the application's script, read as text, 2026-10-31 | by design |
| Every page load sends to `events.backtrace.io`, an error-reporting service, and a refused login sends it the user name typed (login G4). | every route | live look (hosts asked) and the application's script, 2026-10-31 | open |
| The server answers `404` to the document of a route opened directly, such as `/inventory.html`, and the page still shows (inventory G1). | every route but `/` | live looks and a GET of `/inventory.html`, `/inventory-item.html`, `/cart.html` and `/checkout-step-one.html`, 2026-10-31 | defect LOCAL-27 |
| The script listens to `unload`, which Chromium 161 blocks: every page logs "Permissions policy violation: unload is not allowed in this document", and the pack's fixtures allow that message. | every route | the suite and a page with only such a listener, 2027-01-01 | defect LOCAL-88 |
| The "You can only access" message travels in the browser history's state, not in the URL: a reload or a new visit to `/` in the same tab shows it again, and only a new tab starts without it. | `/` | a read-only probe of `history.state` after Logout and Back, 2026-10-31 | by design |
| No control marks keyboard focus: style and pixels are the same while `:focus-visible` holds. | every route | TC-LOGIN-09 and a read-only probe of the list and the cart, 2026-10-31 | defect LOCAL-26 |
| "Reset App State" empties local storage and the badge, but the open page keeps its old cart (rows in the cart, "Remove" on the list) until a reload. | `/cart.html`, `/inventory.html` | TC-CART-10 and a read-only probe on both devices, 2026-10-31 | defect LOCAL-28 |
| Logout removes only the session cookie, so the next sign-in on the same browser finds the previous cart (login G5, cart G3). | every route | TC-CART-12, 2026-10-31 | defect LOCAL-29 |
| The sort of the product list lives only in the page: a reload or Back shows "Name (A to Z)" again. | `/inventory.html` | live look, 2026-10-31 | open (inventory G4) |
| `performance_glitch_user` blocks the page for 5 seconds each time the product list is drawn. | `/inventory.html` | the application's script, read as text, 2026-10-31 | by design |
| For `problem_user` "Sort products" does nothing, and every product of the list shows the same image, that of the not-found page. | `/inventory.html` | the application's script, read as text, 2026-12-23 | by design |
| For `problem_user` a product's name or image opens the page of the next id, so the Backpack (4) opens id 5. | `/inventory.html`, `/cart.html` | the application's script, read as text, 2026-12-23 | by design |
| For `error_user` "Sort products" shows an alert, reports to the error service and changes nothing, and a product's page shows "A description should be here, but it failed to render!" in place of the description. | `/inventory.html`, `/inventory-item.html` | the application's script, read as text, 2026-12-23 | by design |
| For both, "Add to cart" does not work for a product with an odd id, nor "Remove" for one with an even id, on the list and on a product's page: `problem_user` sees nothing happen, and for `error_user` the page throws. "Remove" in the cart works for both. | `/inventory.html`, `/inventory-item.html` | the application's script, read as text, 2026-12-23 | by design |
| Besides the shop's pages (`inventory.html`, `inventory-item.html`, `cart.html`, `checkout-step-one.html`, `checkout-step-two.html`, `checkout-complete.html`), the script routes `inventory-long.html` and three `dynamic-catalog-*.html` pages (lazy load, spinner, slider). | — | the application's script, read as text, 2026-10-31 | open |
