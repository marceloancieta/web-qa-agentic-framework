// The secrets a run learns while it runs: generated passwords, the passwords of existing accounts,
// the tokens a login answers with, what a saved session keeps under a secret or an identity key.
// Each worker writes what it learns to a file of its own under
// `.auth/run-secrets/<run>/`, which git ignores and the secret guard protects, so that once every
// reporter has written its output the redaction reporter can remove them from the artifacts
// (helpers/redact-artifacts.ts) and then delete the files.
//
// A run is identified by the process of the test runner: the workers are its children, and the
// reporters run in it. Runs that overlap on one machine each keep and forget their own secrets.

import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import type { EvidencePattern } from './redact';

/** Where the runs keep their secrets until each run's artifacts are redacted. */
export const RUN_SECRETS_ROOT = join(__dirname, '..', '.auth', 'run-secrets');

/** The folder of the run a worker belongs to: named after its parent, the test runner. */
export const workerRunDir = (): string => join(RUN_SECRETS_ROOT, String(process.ppid));

/** The folder of the run the current process leads, for the reporter in the test runner. */
export const runnerRunDir = (): string => join(RUN_SECRETS_ROOT, String(process.pid));

/** Values shorter than this are not secrets worth scrubbing and would mask ordinary text. */
export const MINIMUM_LENGTH = 6;

/** A value hidden only beside the key it was stored under, since elsewhere it is ordinary text. */
export interface KeyedValue {
  key: string;
  value: string;
}

export interface RememberOptions {
  /**
   * The other forms the application writes the value in: with separators, in another case, with a
   * country code, partly masked. The core knows no format, so the pack says them. A form shorter
   * than 6 characters is left alone, like a value.
   */
  forms?: (value: string) => readonly string[];
  /** The run's folder; the worker's own by default. */
  dir?: string;
}

type Line = string | KeyedValue | EvidencePattern;

function record(lines: readonly Line[], dir: string): void {
  if (lines.length === 0) return;
  mkdirSync(dir, { recursive: true });
  const text = lines.map((line) => `${JSON.stringify(line)}\n`).join('');
  appendFileSync(join(dir, `${process.pid}.jsonl`), text);
}

/** Remember a secret the run learned, so the artifacts are redacted of it at the end. */
export function rememberSecret(
  value: string,
  { forms, dir = workerRunDir() }: RememberOptions = {},
): void {
  const all = [value, ...(forms?.(value) ?? [])];
  record(
    [...new Set(all)].filter((form) => form.length >= MINIMUM_LENGTH),
    dir,
  );
}

/** Remember a value that is hidden only beside its key (helpers/storage-secrets.ts says which). */
export function rememberKeyedValue({ key, value }: KeyedValue, dir = workerRunDir()): void {
  if (key && value) record([{ key, value }], dir);
}

/** Remember the formats a pack hides, so the artifacts of a run of the pack lose them too. */
export function rememberPatterns(patterns: readonly EvidencePattern[], dir = workerRunDir()): void {
  record(patterns, dir);
}

function records(dir: string): Line[] {
  if (!existsSync(dir)) return [];
  const lines = readdirSync(dir)
    .filter((name) => name.endsWith('.jsonl'))
    .flatMap((name) => readFileSync(join(dir, name), 'utf8').split('\n'))
    .filter(Boolean);
  return [...new Set(lines)].map((line) => JSON.parse(line) as Line);
}

/** Every secret the run's workers remembered. */
export function runSecrets(dir = runnerRunDir()): string[] {
  return records(dir).filter((line) => typeof line === 'string');
}

/** Every value the run's workers remembered with its key. */
export function runKeyedValues(dir = runnerRunDir()): KeyedValue[] {
  return records(dir).filter((line) => typeof line !== 'string' && 'key' in line);
}

/** The evidence patterns of every pack whose cases ran. */
export function runPatterns(dir = runnerRunDir()): EvidencePattern[] {
  return records(dir).filter((line) => typeof line !== 'string' && 'pattern' in line);
}

/** Forget this run's secrets only; other runs on the machine keep theirs. */
export function forgetRunSecrets(dir = runnerRunDir()): void {
  rmSync(dir, { recursive: true, force: true });
}
