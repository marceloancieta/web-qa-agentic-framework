#!/usr/bin/env node
/**
 * `npm run lint:removed`: no tracked file names an example pack the project removed (ADR 0020).
 * The names are those .web-qa.json keeps under `removed`, written by `npm run examples:remove` and
 * by `npm create web-qa`; the licences and that file may name them. A project whose own application
 * has such a name takes it out of `removed`.
 *
 * Exit codes: 0 no mention, or no example was removed; 1 a file names one.
 */

import { REPO_ROOT } from './lib/cli.mjs';
import { mentions } from './lib/pack-removal.mjs';
import { readRecord, RECORD_FILE } from './lib/product.mjs';
import { trackedRepository } from './remove-app.mjs';

const { removed = [] } = readRecord(REPO_ROOT);
const found = mentions(trackedRepository(REPO_ROOT), removed);
for (const { path, line, text } of found)
  console.error(`${path}${line ? `:${line}` : ''}  removed-pack  ${text.slice(0, 120)}`);
if (found.length > 0) {
  console.error(
    `lint-removed: ${found.length} mention(s) of an example ${RECORD_FILE} says was removed.`,
  );
  process.exitCode = 1;
} else
  console.log(
    removed.length > 0
      ? `lint-removed: clean (${removed.map(({ name }) => name).join(', ')}).`
      : 'lint-removed: no example was removed.',
  );
