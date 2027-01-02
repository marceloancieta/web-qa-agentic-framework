# Architecture Decision Records

One file per decision, `NNNN-short-title.md`, with Status, Context, Decision and Consequences. A
decision changes through a new ADR that supersedes the old one; accepted ADRs are not rewritten. A
change that extends a decision without reversing it is a dated amendment in the same file, with the
backlog item that made it.

| ADR | Title | Status |
|---|---|---|
| [0001](0001-repository-hygiene.md) | Repository hygiene: secret scanning and a local denylist | Accepted |
| [0002](0002-runtime-and-test-runner.md) | Node and TypeScript only, with Playwright Test | Accepted |
| [0003](0003-claude-code-hooks.md) | Three Claude Code hooks in exec form | Accepted |
| [0004](0004-apache-2-license.md) | Apache License 2.0 | Accepted |
| [0005](0005-layered-ui-test-architecture.md) | Page objects, components, role fixtures and optional flows | Accepted |
| [0006](0006-branching-and-traceability.md) | Branching model and change traceability | Accepted |
| [0007](0007-locator-policy.md) | Locator policy, and no self-healing locators | Accepted |
| [0008](0008-per-pack-configuration.md) | Configuration per app pack and per environment | Accepted |
| [0009](0009-container-lanes.md) | The visual lane runs in one pinned Playwright image | Accepted |
| [0010](0010-test-management-and-trackers.md) | Test management and trackers behind adapters | Accepted |
| [0011](0011-security-headers-and-zap-lane.md) | Security headers in every run, and a ZAP baseline lane for local packs only, with an active scan beside it | Accepted |
| [0012](0012-performance-lanes.md) | Web vitals and Lighthouse run in lanes of their own, against budgets per environment | Accepted |
| [0013](0013-exploration-mode.md) | Chartered exploratory sessions are a third mode, with limits a check enforces | Accepted |
| [0014](0014-codes-and-mail-from-test-channels.md) | One-time codes and mail come only from channels the test controls | Accepted |
| [0015](0015-design-tokens-and-reduced-motion.md) | Design tokens and reduced motion are checked against the browser's own rendering | Accepted |
| [0016](0016-optional-triage-summary.md) | A model may summarize the triage, off by default and as advice only | Accepted |
| [0017](0017-fault-lane.md) | A lane runs the suite against known faults and expects exact failures | Accepted |
| [0018](0018-web-vitals-against-the-previous-run.md) | Web vitals are also compared with the previous run on main, and only for review | Accepted |
| [0019](0019-write-guard.md) | An environment stops the writes it does not allow, in the browser and in the API client | Accepted |
| [0020](0020-a-pack-owns-what-it-needs.md) | A pack owns everything it needs, so a project can hold only its own | Accepted |
| [0021](0021-sessions-a-script-cannot-start.md) | A session a script cannot start is saved by a person or simulated, and says so | Accepted |
| [0022](0022-declared-security-scope.md) | Active security checks run only inside a declared scope | Accepted |
| [0023](0023-defects-that-appear-at-times.md) | A defect that appears only at times is accepted by its signal, for a while | Accepted |
