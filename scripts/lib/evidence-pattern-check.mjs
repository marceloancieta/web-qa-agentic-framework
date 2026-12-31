// The checks of `npm run config:check` that run an evidence pattern (how one is written is checked
// by evidence-patterns.mjs). A pattern replaces text in every report and trace of its pack, so two
// careless kinds are refused: one that matches the ordinary words of a fixture page, which would
// blank the evidence, and one whose time explodes on a text that almost matches, which would hold
// the end of the run for hours.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { runInNewContext } from 'node:vm';
import { patternShapeProblems } from './evidence-patterns.mjs';
import { htmlToText } from './text.mjs';

/** A page of an application with nothing personal on it: no pattern may match its text. */
const ORDINARY_PAGE = new URL(
  '../__fixtures__/evidence-patterns/ordinary-page.html',
  import.meta.url,
);

let ordinary;
const ordinaryText = () => (ordinary ??= htmlToText(readFileSync(ORDINARY_PAGE, 'utf8')));

/** The longest a pattern may take on one probe; a safe one takes a few milliseconds. */
const PROBE_LIMIT_MS = 250;
/** A busy machine can hold one reading past the limit; a pattern that explodes passes it every time. */
const PROBE_ATTEMPTS = 3;
/** As long as the windows helpers/redact.ts reads a text in. */
const PROBE_LENGTH = 4096;

/** Texts that almost match: runs of each kind of character the pattern may repeat, badly ended. */
function probes(pattern) {
  const literal = pattern.replace(/\\[a-zA-Z]/g, '').match(/[^\\^$.*+?()[\]{}|]/g) ?? [];
  const units = new Set(['a', 'A', '0', ' ', 'a0', '0 ', '0-', '0.', 'a.', 'a-', 'aA', ...literal]);
  return [...units].map(
    (unit) => `${unit.repeat(Math.ceil(PROBE_LENGTH / unit.length)).slice(0, PROBE_LENGTH)}\u0000`,
  );
}

/** Reads the whole text, in a context of its own that can be stopped. */
const READ = 'for (const m of text.matchAll(new RegExp(source, flags))) void m;';

/** Whether one reading of `text` ends within the limit. */
function readsInTime(context) {
  try {
    runInNewContext(READ, context, { timeout: PROBE_LIMIT_MS });
    return true;
  } catch (error) {
    if (error.code === 'ERR_SCRIPT_EXECUTION_TIMEOUT') return false;
    throw error;
  }
}

/** Whether a pattern passes the limit on a probe in every attempt (`reads` is replaced in the tests). */
export function isSlow({ pattern, flags = '' }, reads = readsInTime) {
  return probes(pattern).some((text) => {
    const context = { text, source: pattern, flags: `g${flags}` };
    for (let attempt = 0; attempt < PROBE_ATTEMPTS; attempt += 1) if (reads(context)) return false;
    return true;
  });
}

/** Everything wrong with a pack's patterns, one sentence each. */
export function patternProblems(patterns) {
  const shape = patternShapeProblems(patterns);
  if (shape.length > 0 || patterns === undefined) return shape;
  return patterns.flatMap((entry, index) => {
    const at = `evidence_patterns[${index}] (${entry.name})`;
    if (isSlow(entry)) {
      return `${at} takes too long on a text that almost matches: avoid a repeated group that can match one text in several ways, such as (\\d+-?)+`;
    }
    const found = new RegExp(entry.pattern, entry.flags ?? '').exec(ordinaryText());
    if (!found) return [];
    // An expression such as \b, which matches nothing in an empty text but a gap in any other.
    if (found[0] === '') return `${at} matches the empty text between ordinary words`;
    return `${at} matches "${found[0].trim().slice(0, 40)}" on a page with no personal data, so it would blank ordinary text`;
  });
}

/** The problems of every pack's patterns under `<root>/apps`, each with its file. */
export function manifestPatternErrors(root) {
  const apps = join(root, 'apps');
  if (!existsSync(apps)) return [];
  return readdirSync(apps)
    .map((pack) => ({ file: `apps/${pack}/app.json`, path: join(apps, pack, 'app.json') }))
    .filter(({ path }) => existsSync(path))
    .flatMap(({ file, path }) => {
      try {
        const manifest = JSON.parse(readFileSync(path, 'utf8'));
        return patternProblems(manifest.evidence_patterns).map((problem) => `${file}: ${problem}`);
      } catch (error) {
        return [`${file} cannot be read: ${error.message}`];
      }
    });
}
