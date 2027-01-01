# 0022 - Active security checks run only inside a declared scope

**Status:** Accepted (2027-01-01)

## Context

ADR 0011 limits security scanning to packs that run on the machine. That protects public sites, and
it also means that a team with a QA environment of its own, and permission to test it, can check
nothing there beyond what a visitor sees.

v0.6.0 adds checks that send more than a visitor would: each route asked for with every role, another
user's object ids, headers a server must not trust, files that should not be served, a session used
after logout. On somebody else's system any of them can look like an attack, and may be one in law.
Today nothing in the repository says who allowed them, against which hosts or until when.

`allow_writes` (ADR 0019) does not answer this. It says what may change in an environment, and most of
these checks only read.

## Decision

**An active check asks for the scope of its pack before its first request, and every request it sends
goes through one client that holds the scope.** An active check is one that sends requests the
application's own pages would not send for that user.

- **The scope is declared per pack and environment**, in qa-config, as `security_scope`:

  ```json
  "security_scope": {
    "hosts": ["https://qa.shop.example", "https://api.qa.shop.example"],
    "checks": ["authorization", "session", "exposure"],
    "max_requests_per_minute": 60,
    "authorization": "SEC-142, approved by the product owner",
    "expires": "2027-03-31"
  }
  ```

  Every field is required. `hosts` holds exact origins, without wildcards. `authorization` is a
  reference to the written permission, never its text. `expires` is the last day it holds.
- **The kinds are a closed list of the core**: `authorization`, `untrusted-headers`, `session` and
  `exposure`. Each check names its kind, and a kind the scope leaves out is refused. A new kind is an
  amendment of this ADR.
- **Nothing is assumed, on a local application either.** Without a scope, with an expired one or with
  a field missing, the check is refused before it sends anything, and the message names the field. The
  examples declare theirs, so the rule has one form and a copied pack shows what to fill in.
- **Production is refused whatever the scope says**, by the same function that answers for the rest of
  the framework (`scripts/lib/production.mjs`). There is no exception like that of `allow_writes`, and
  `config:check` refuses a scope declared there.
- **One client sends.** It refuses an origin outside `hosts`, follows redirects one at a time so that
  none leaves the scope, and keeps the rate across the workers of a run. A lint rule reports an active
  check that sends by other means.
- **The scope does not allow writes.** A check that writes also needs what ADR 0019 asks for.
- **The report names the scope**: hosts, kinds, rate, reference and expiry, with the number of requests
  sent to each host.

**What this changes in ADR 0011.** Security checks are no longer for local packs only: those that send
through the client above may run on any environment that is not production and declares a scope. ZAP
stays as it was, on a disposable copy that the lane starts and removes, and needs no scope because it
reaches nothing else. ZAP sends with its own client, which this one cannot hold to a host or a rate,
and its spider changes the state of an application that others use.

## Alternatives

- **Let a scope open ZAP to a QA environment.** Discarded for now, for the two reasons above. It can be
  an amendment once the hosts and the rate of ZAP are proven to hold.
- **A command-line flag or a variable that confirms the permission.** Discarded: it leaves no record,
  has no expiry and ends up fixed in a pipeline.
- **A scope in the pack.** Discarded: permission belongs to an environment and the same pack runs in
  several.
- **No scope for loopback addresses.** Discarded: a tunnel or a proxy makes a shared system answer on
  `localhost`.

## Consequences

- A team can run these checks on its QA environment, and a reviewer sees in one place what was allowed.
- The framework checks that a permission is declared, not that it is true. Whoever writes the scope
  answers for it.
- A scope that expires turns the security lanes red until somebody renews it. That is intended.
- The rate makes a large matrix slow: 60 requests per minute are 3,600 in an hour.
- A host behind the application, such as its database or a third party it calls, is reached by the
  application and not by the check; the scope cannot see it.
