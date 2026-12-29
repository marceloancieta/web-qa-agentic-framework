// What a run keeps of the pages it saw. Redaction reads text, so it cannot clean a picture, and a
// text it was never told about stays readable. On an application with real data,
// `QA_PAGE_EVIDENCE=off` keeps every copy of a page from being made at all:
//
//   screenshots   Playwright's on a failure, `attachScreenshot`, and the pictures of a visual check
//   trace         every action, the DOM around it, the requests and the answers; QA_TRACE is ignored
//   video         none, whatever a spec asks for
//   page snapshot the page as text, which Playwright adds to error-context.md for every failure,
//                 an armed known gap included. It comes from two places, and each is switched off
//                 on its own: Playwright's recorder (a variable), and an assertion that found no
//                 element (its error, read before the file is written)
//
// What is left is the case, its steps and its error message. A message still quotes the value it
// compared, which the run's secrets and the pack's `evidence_patterns` hide.
// fixtures/__tests__/evidence-run.spec.ts fails when a Playwright update adds another copy.

import type { PlaywrightWorkerOptions, TestInfo } from '@playwright/test';

export const PAGE_EVIDENCE_ENV = 'QA_PAGE_EVIDENCE';
/** Playwright's own switch for the page snapshot its recorder takes. */
const NO_PAGE_SNAPSHOT = 'PLAYWRIGHT_NO_COPY_PROMPT';

type Recording = Pick<PlaywrightWorkerOptions, 'screenshot' | 'trace' | 'video'>;

/** Whether the run may keep copies of pages: QA_PAGE_EVIDENCE, `on` unless it says `off`. */
export function keepsPageEvidence(env: NodeJS.ProcessEnv = process.env): boolean {
  const raw = env[PAGE_EVIDENCE_ENV] || 'on';
  if (raw === 'on' || raw === 'off') return raw === 'on';
  throw new Error(`${PAGE_EVIDENCE_ENV} must be on or off, got "${raw}".`);
}

// Traces record what is typed and every response; the redaction reporter cleans them after the run.
function traceMode(env: NodeJS.ProcessEnv): 'off' | 'on' | 'retain-on-failure' {
  const raw = env.QA_TRACE ?? 'retain-on-failure';
  if (raw === 'off' || raw === 'on' || raw === 'retain-on-failure') return raw;
  throw new Error(`QA_TRACE must be off, on or retain-on-failure, got "${raw}".`);
}

/**
 * The recording options of the Playwright configuration. With page evidence off it also switches
 * the recorder's page snapshot off, in the runner and in the workers, which load the configuration
 * too.
 */
export function pageRecording(env: NodeJS.ProcessEnv = process.env): Recording {
  if (keepsPageEvidence(env))
    return { trace: traceMode(env), screenshot: 'only-on-failure', video: 'off' };
  env[NO_PAGE_SNAPSHOT] = '1';
  return { trace: 'off', screenshot: 'off', video: 'off' };
}

const modeOf = (option: Recording[keyof Recording]): string =>
  typeof option === 'object' ? option.mode : String(option || 'off');

/**
 * What would record a page although the run may not, as a message, or null: `--trace on`, the
 * editor's trace switch or a `test.use` in a spec, which all win over the configuration.
 */
export function recordingProblem(
  recording: Recording,
  env: NodeJS.ProcessEnv = process.env,
): string | null {
  if (keepsPageEvidence(env)) return null;
  const on = (['trace', 'screenshot', 'video'] as const)
    .filter((name) => modeOf(recording[name]) !== 'off')
    .map((name) => `${name}: ${modeOf(recording[name])}`);
  if (on.length === 0) return null;
  return (
    `${PAGE_EVIDENCE_ENV}=off keeps no copy of a page, but this case would record one ` +
    `(${on.join(', ')}). Remove the option (--trace, the editor's trace setting or test.use).`
  );
}

/** Drop the page snapshot an assertion left in the case's errors, before Playwright writes it. */
export function dropPageSnapshots(
  testInfo: Pick<TestInfo, 'errors'>,
  env: NodeJS.ProcessEnv = process.env,
): void {
  if (keepsPageEvidence(env)) return;
  for (const error of testInfo.errors) delete error.errorContext;
}

/** Why a visual check cannot run, or null: comparing takes a picture and keeps it on a failure. */
export function visualRefusal(env: NodeJS.ProcessEnv = process.env): string | null {
  if (keepsPageEvidence(env)) return null;
  return `${PAGE_EVIDENCE_ENV}=off takes no pictures, so a visual check has nothing to compare`;
}
