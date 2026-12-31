# {{name}}

Tests of web user interfaces with Playwright and TypeScript. Each application under test is a pack
in `apps/<pack>/`, and work on it moves through five phases with a review after each one: intake,
design, automate, publish and run ([the process](../../AGENTS.md#the-process)).

This project is based on {{release}} of
[web-qa-agentic-framework](https://github.com/marceloancieta/web-qa-agentic-framework).

## Start

```sh
npm ci --ignore-scripts
npx playwright install chromium
npm run hooks:install             # secret scan before each commit, gates before each push
npm run gates
```

[Onboarding](../../docs/onboarding.md) takes you from there to a first run and a first phase.

## Applications

| Pack | Application |
|---|---|

[Adding an app pack](../../docs/guides/adding-an-app-pack.md) brings one in, with a row in this table.

## Documentation

| For | Read |
|---|---|
| running suites, tags, lanes and reports | [Running tests](../../docs/guides/running-tests.md) |
| the phases, skills, agents and hooks in practice | [Working with Claude Code](../../docs/guides/working-with-claude-code.md) |
| the pipelines, and taking a later release of the framework | [Adopting the framework](../../docs/guides/adopting.md), [Jenkins](../../docs/guides/jenkins.md) |
| the rules any change follows | [`AGENTS.md`](../../AGENTS.md) |
| the design and the reasons behind it | [Architecture](../../docs/architecture.md) |
| test management and trackers | [Test management and trackers](../../docs/test-management.md) |
| the GitHub settings the workflows rely on | [Repository settings](../../docs/repository-settings.md) |
