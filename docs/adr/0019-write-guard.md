# 0019 - An environment stops the writes it does not allow, in the browser and in the API client

**Status:** Accepted (2026-12-29)

## Context

`allow_writes: false` said that a pack's data in an environment is not to be changed, and nothing
held it. The core refused to create accounts there, exploratory sessions refused to write, and each
case that writes had to skip by itself. One spec without that skip, or a page that saves on load,
changed data other people use.

`allow_writes: true` has the opposite problem: it lets everything through. An account or an
environment shared with other people may accept one kind of write and no other, and there was no way
to say so.

## Decision

**What an environment lets a spec write holds in the run itself: every other write is aborted
before it leaves, and the case fails naming it.**

- **By default an environment does not write.** Without `allow_writes`, or with `false`, the core
  aborts every request of a spec's contexts whose method is not `GET`, `HEAD` or `OPTIONS`, to any
  origin. The case fails and names the method and the path, never the body, the query or a header.
- **`allow_writes` takes a third value, `"declared"`.** Only the writes the pack declares pass; every
  other one is aborted, `DELETE` included. `true` still means everything, and no guard is installed.
- **The pack declares its writes in `app.json` `writes`**, each with its method, its path and the
  reason. `always` holds in every environment: the login, a session renewal, a read sent as `POST`.
  `declared` holds only where `allow_writes` is `"declared"`. A `*` in a path stands for one whole
  segment, and `config:check` refuses a path made only of them, since such a list allows everything.
  `app_map.session_writes` is another list with another reader, the app map's walk, and stays as it is.
- **The API clients follow the same rules**: the actor's `api`, the page's own `page.request`, the
  `request` fixture, and the clients the core hands to the pack's `signIn`, `provision` and
  `remove`. A refused call throws before anything is sent.
- **A mock that answers a request is fine**, since nothing leaves. A mock that lets the request go on
  (`route.fallback`, `route.continue`, `route.fetch`) is held to the rules like the page.
- **While the guard is on, service workers are blocked.** Playwright does not intercept what they
  send. A spec that turns them back on is refused.
- **A page that is going away is held in the page itself.** What a page sends from `pagehide` on (a
  beacon, a request kept alive, a save on leaving) reached the server in Chromium, Firefox and WebKit
  with no route and no event (measured 2026-12-29). A script of the guard, first in every frame, stops
  those writes by the same lists.
- **A stopped write fails the case whatever it expected.** A case armed with `knownGap` would
  otherwise count it as the failure it waits for. The report of the guard comes first among the
  errors of the case, before the assertion or the timeout the stopped write caused, and the page
  health guard keeps quiet about its consequences.

Alternatives not taken: a tag on the cases that write, since it says what the author believed and
not what the page sent; a proxy in front of the browser, which would see everything but needs a
certificate in each engine and could not tell a mock's answer from a real one; reading the skips of
the specs in a linter, which finds a missing skip and not a page that writes on its own.

## Limits

- **A path is allowed with everything it serves.** Allowing `POST /graphql` allows its mutations too,
  because the body is not read. Allowing `PUT /api/settings` allows every setting behind it.
- **An entry has no host.** A declared path passes on any origin, since where an application and its
  API run belongs to qa-config and changes per environment.
- **Only the contexts the core opens are covered.** A context a pack or a spec creates by itself has
  no guard. `lint-layers` (unguarded-context) reports each one in a pack; a pack that needs another
  API client asks for it with `openApi`, which every method of its provider receives.
- **A redirect the browser follows cannot be stopped.** Playwright does not intercept redirected
  requests, so a declared write whose answer repeats it at another path (307, 308) has been sent
  when the guard sees it. The case fails and says that it was sent. The API clients follow redirects
  one at a time and stop there.
  A mock that sends a declared write with `route.fetch` follows its redirects unseen.
- **A write stopped while its page closes is not always named.** A navigation within the application
  is always reported. When a case closes the page, or goes to another origin, the write is stopped and
  the report depends on the engine. What a page tries when the run closes it at the end is stopped and
  fails nothing.
- **Code of a pack that sends HTTP by its own means** (Node's `fetch`, an HTTP package in `api/`)
  passes no client of the core, so nothing holds it.
- **WebSocket messages are not HTTP writes.** The guard does not read them.
- **A `GET` that changes data passes.** The method is all the guard knows of what a request does.

## Consequences

- Juice Shop and Spree allow every write, so nothing changes for them. Swag Labs sends no write of its
  own and declares none.
- An environment that had no `allow_writes` and whose pages write, or whose login is a `POST`, fails
  until the pack declares those requests. The message names each one.
- With `"declared"`, cases that write run instead of skipping: `qa.allowWrites` is true there, and
  `qa.writes` tells the three values apart.
- The guard intercepts every request of the page, which costs a round trip each. Budgets of the
  performance lanes were measured per environment and may need another look where it is on.
