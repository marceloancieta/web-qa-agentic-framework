# 0021 - A session a script cannot start is saved by a person or simulated, and says so

**Status:** Accepted (2026-12-30)

## Context

A pack's provider signs its actors in through the API or a form. A CAPTCHA, a second factor, a
passkey or an external identity provider stops that, and then every page behind the login is out of
reach. Two ways around it are common, and each can mislead: a browser state copied by hand, whose end
shows up as unrelated failures in the middle of a run; and mocks for everything, whose green says
nothing of the application and can let a request reach the real API unnoticed.

## Decision

**An actor declares how it gets its session, `form`, `saved` or `simulated`, in qa-config. The run
says which one each case used and never replaces one with another.**

- **`saved`: a person signs in.** `npm run session:save` opens the pack's login, waits, and keeps the
  cookies, local storage, session storage and IndexedDB of the application's own origins. It fills no
  field. What an identity provider keeps signs the person in elsewhere too, so it stays out unless
  the pack lists that origin.
- **The pack says how long a session lasts** and how much of it a run needs. The preflight refuses
  one that is missing, over, or too short for the run, and names the command that renews it.
- **`simulated`: nobody signs in.** The browser state is invented data of the pack and its provider
  gives the answers. What the page asks for as data is answered or aborted, and an unanswered request
  fails the case whatever the case expected. The site still serves its documents, scripts, styles,
  images and fonts.
- **A server that checks the session cannot be simulated.** The preflight asks for a signed-in page
  with the invented cookies and refuses when the answer is a redirect elsewhere, a 401 or a 403.
- **The mark of a saved session is written by the command alone**, and a simulated one is never
  written to disk, so neither is taken for the other.
- **A CAPTCHA has a stand-in, never a way through.** The core defines what a case does to the widget
  and an adapter imitates one vendor in the page. The login request behind it is answered by the case
  and is never sent. Adapters are loaded by the name a pack gives; `recaptcha-v2` is the example.

Alternatives not taken: a flag that falls back from a saved session to a simulated one when the first
is over, since the same green would mean two different things; recording real answers for the simulated
session, since they carry a real account's data; test keys of a CAPTCHA vendor, which work only where
the application under test can be configured with them (a team that can do so needs no stand-in).

## Limits

- The end of a saved session is computed from what the pack declares. A session the server ends
  earlier is seen when a case fails.
- A saved session does not suit a provider with `singleUseSessions`: the first context spends it.
- An invented session proves nothing of the integration. A case whose claim depends on an answer of
  the API carries `@mocked`, and `traceability` asks for another case.
- What a page sends while it is being left (a beacon) passes no route. In a simulated context it can
  reach the server, with an invented session.
- Two roles whose saved sessions belong to one account are two accounts for `settings.keep`, since a
  saved session does not say whose it is.

## Consequences

- Existing packs change nothing: an actor without `session` signs in as before.
- `actor(role).account` is null for both new kinds; a case that needs the account's name reads it
  from the page or from the pack's invented data.
- A web vitals measurement of a saved or simulated session is compared only with others of its kind.
