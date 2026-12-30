// The global setup of the Playwright configuration: it stops a run whose evidence would not be
// redacted, before any case starts. `--reporter` replaces the configured reporters, the redaction
// reporter among them, and `--add-reporter` or PW_TEST_REPORTER adds one that writes where the
// redaction does not look or after it has finished.
//
// It reads the reporters the run ended up with, not the command line, so it holds for any way of
// setting them. Playwright runs no global setup for `--list`. The editor extension and UI mode pass
// too: they keep the configured reporters and listen beside them, the older extension through
// PW_TEST_REPORTER with a module of its own, which only reports to the editor.

import { resolve } from 'node:path';
import type { FullConfig } from '@playwright/test';

export const REDACT_REPORTER = resolve(__dirname, 'redact-reporter.ts');

/** Built-in reporters that only print. */
const PRINTS_ONLY = new Set(['list', 'line', 'dot', 'github', 'null']);
/** Built-in reporters that write files. */
const WRITES = new Set(['html', 'json', 'junit', 'blob', 'perfetto', 'coverage']);

const INSTEAD =
  'Add a report through its variable instead: QA_JSON_REPORT=<file>, QA_JUNIT_REPORT=<file> or ' +
  'QA_BLOB_REPORT=1. The console list and the HTML report are always written.';

/** Why the run may not start with these reporters, or null. */
export function reporterProblem(
  reporters: FullConfig['reporter'],
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  const names = reporters.map(([name]) => name);
  const at = names.findIndex((name) => resolve(name) === REDACT_REPORTER);
  if (at === -1) {
    return (
      'this run would keep its secrets: --reporter replaces the configured reporters, and with ' +
      `them the one that redacts the evidence. ${INSTEAD}`
    );
  }
  const after = names.slice(at + 1).filter((name) => !PRINTS_ONLY.has(name));
  const added = env.PW_TEST_REPORTER;
  if (added && WRITES.has(added)) after.push(added);
  if (after.length === 0) return null;
  return (
    `the reporter ${after.join(', ')} was added after the one that redacts the evidence ` +
    `(--add-reporter or PW_TEST_REPORTER), so what it writes would keep the run's secrets. ${INSTEAD}`
  );
}

export default function requireRedaction(config: FullConfig): void {
  const problem = reporterProblem(config.reporter);
  if (!problem) return;
  // Printed here as well: the reporter that replaced the others may print nothing.
  console.error(`redact: ${problem}`);
  throw new Error(`The run was stopped: ${problem}`);
}
