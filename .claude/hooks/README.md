# Claude Code hooks

The hook registrations live in [`.claude/settings.json`](../settings.json); the code lives in this
folder as Node ES modules, so the hooks behave identically on Windows, macOS, Linux and CI.

The same file holds a first layer in front of the hooks: `permissions.deny` refuses the environment
dumps (`printenv`, `env`, `set`) and reading or editing the files that usually hold secrets (`.env`
and its local variants, keys, certificates, `credentials*`, `~/.ssh`, and the browser sessions the
actor fixtures keep under `.auth/`). Claude Code applies it before
any hook runs; secret-guard still checks every call, because a rule matches a tool and a path, not
what a command does. `__tests__/settings.test.mjs` keeps the read and edit lists equal.

| Script | Events | What it does |
|---|---|---|
| `secret-guard.mjs` | `UserPromptSubmit`, `PreToolUse` (every tool), `PostToolUse` (every tool) | Refuses prompts and tool calls that contain credentials, refuses access to files that usually hold secrets, refuses network commands or web/subagent calls carrying secrets, and masks credentials in tool output. Encoded media in the output (an image or PDF the Read tool returns, an MCP block with a `mimeType`) is left whole, since masking its bytes would corrupt the file without hiding any text. |
| `git-policy.mjs` | `PreToolUse` (`Bash`, `PowerShell`) | Optional commit and pull-request rules read from `qa-config` (`tracker`, `policies`). Each rule applies once configured; with no qa-config at all, none applies. |
| `browser-guard.mjs` | `PreToolUse` (Playwright MCP `browser_*`, Claude in Chrome) | Holds an agent's browser to the browser limits of design in [`modes.md`](../rules/modes.md); see [Browser tools](#browser-tools). |
| `explore-guard.mjs` | `PreToolUse` (`Write`, `Edit`, `MultiEdit`, `NotebookEdit`, `Bash`, `PowerShell`, every MCP tool) | Holds an agent to the limits of an exploratory session (ADR 0013) while one is open, and refuses the session browser when none is; see [Exploratory sessions](#exploratory-sessions). |
| `session-probe.mjs` | `SessionStart` | Adds a short status report to the session: setup state, application reachability (one line per pack the active environment configures, with its login page when app.json names one), coverage totals once the coverage report exists, and an exploratory session left open. |

Shared modules in `lib/`:

- `io.mjs` reads the event payload and writes verdicts;
- `config.mjs` reads `qa-config` without third-party packages;
- `browser.mjs` holds the verdict of every browser tool call `browser-guard` knows;
- `explore.mjs` reads the open exploratory session and holds the verdicts of `explore-guard`;
- `secrets.mjs` holds every credential pattern, so there is one place to extend;
- `shell.mjs` splits a command line into words.

## Registering a hook

Use the exec form, an executable plus an argument list, so no shell is started:

```json
{
  "type": "command",
  "command": "node",
  "args": ["${CLAUDE_PROJECT_DIR}/.claude/hooks/<name>.mjs"],
  "timeout": 10,
  "statusMessage": "<what the user sees while it runs>"
}
```

Keep logic in the script, not in the `command` string. A shell-based hook needs a working shell on
every contributor machine, and on Windows that shell can be broken by endpoint-security software,
which turns every tool call into a timeout.

## Verdicts

| Outcome | How |
|---|---|
| Let it through | exit 0 with `{}` on stdout |
| Ask the user | exit 0 with `hookSpecificOutput.permissionDecision: "ask"` and a reason |
| Refuse | `permissionDecision: "deny"`, or exit 2 with the reason on stderr |

Ask when a legitimate exception is plausible; refuse only when there is none. `SessionStart` hooks
only add context: they cannot block, so every failure inside them is reported as unknown.

## When a rule cannot be evaluated

If a hook cannot inspect what it is meant to check (a command it cannot parse, a file it cannot read),
it reports that explicitly with ask or deny. It never answers as if the check had passed.
`secret-guard` also refuses payloads it cannot parse; `git-policy` lets them through, because
secret-guard already covers that case.

## Secret files named in a shell command

`secret-guard` reads every word of a shell command as a possible file name, except inside code the
command hands to an interpreter: the body of a heredoc with a quoted delimiter (`<<'EOF'`) that does
not feed a shell, and the argument of an inline-code flag (`node -e`, `python -c`). Code names a file
as a string literal or a path, so there a word counts only when it opens right after a quote or
contains a path separator; `issue.key` is a member access and passes, `'server.key'` and
`certs/tls.pem` are refused. Command substitutions inside a double-quoted argument and unquoted
heredoc bodies run in the shell, so they are read as shell words.

## Browser tools

In design an agent's browser navigates and reads, and types only into the pack's login. Execution
never drives one, so `browser-guard` applies in every session. A hook sees a tool's name and
arguments, not the page, so it cannot tell a link from a submit button or a login field from a
search box:

| Verdict | Calls |
|---|---|
| allow | snapshots, screenshots, page text, console and network reads, hovering, scrolling, waiting, resizing, tab lists, dismissing a dialog, keys that only move (Tab, arrows, Page Up and Down, Home, End, Escape), navigation to a base URL of any environment qa-config names (with the active environment's `QA_<PACK>_BASE_URL`), `about:blank`, back and forward |
| ask | clicks, typing, filling and selecting, other keys, drags, accepting a dialog, code run in the page, navigation anywhere else, a tool it does not know |
| deny | uploading a file |

A control that has to be used to see what it shows needs none of these: `npm run app:look` takes the
step in a browser that aborts every write ([`modes.md`](../rules/modes.md)).

A Claude in Chrome `browser_batch` gets the verdict of its strictest step. The registration matches
Playwright MCP under any server name that contains `playwright` (a plugin's included) and
Claude in Chrome; a browser tool of another server is not matched, and a script started through
Bash is seen by no hook, so `behaviour-investigator` probes keep their own route guard.

## Exploratory sessions

`npm run explore -- open <sheet>` (ADR 0013) starts a browser whose context guards the network:
other origins, and writes in a session without them, never leave it. `explore-guard` keeps the
agent's tools to that browser and to the sheet while `reports/explore/open.json` names a session:

| Verdict | Calls |
|---|---|
| allow | every tool of the MCP server named `explore-browser`, which `.mcp.json` declares (`scripts/explore-browser.mjs`: Playwright MCP with `--cdp-endpoint` set to the endpoint `explore open` prints): clicks, typing and keys included, since the guard stops what they would send; navigation to the session's origin; Write and Edit of the session's sheet and of files outside the repository |
| deny | navigation of the session browser to any other origin, code run in the page, uploads; any other Playwright MCP server, which drives a browser of its own; Claude in Chrome, which holds the person's real sign-ins; Write and Edit of any other file in the repository; `tm:*` scripts |

With no session open it refuses only the `explore-browser` tools. A session whose `session.json`
cannot be read keeps the refusals and allows no navigation and no repository write. A script started
through Bash is seen by neither the hook nor the guard; `explore close` fails on any change to the
repository besides the sheet, and on an empty record, which is what a session driven in another
browser leaves.

## Configuration

`git-policy`, `browser-guard` and `session-probe` read `qa-config.json` and fall back to `qa-config.example.json`. They
use only Node built-ins, so they work in a fresh clone before `npm ci`.

## Tests

`npm run test:hooks` runs `node:test` suites in `__tests__/`. Each suite starts the hook as a child
process with a synthetic payload and checks the verdict, using tables that include calls which must be
allowed: a rule that matches too much is otherwise indistinguishable from one that works.

The suites share `__tests__/harness.mjs`: `runHook` starts a hook, `tempProject` builds a throwaway
project with its own qa-config, and `FAKE` holds the runtime-built fake credentials. Hooks and the
suites' git calls run with `gitFreeEnv()`, which drops inherited `GIT_*` variables, so a test never
reads or rewrites the repository it runs from. New suites use it.

Fixtures never contain a literal credential. Values are concatenated at runtime
(`'AKIA' + 'ABCDEFGHIJKLMNOP'`), which keeps the repository clean for gitleaks and for the hook itself.

## After editing

Changes to a hook script apply to the next event it handles. Claude Code normally detects edits to
`settings.json` while running; if a new registration does not take effect, start a new session.
