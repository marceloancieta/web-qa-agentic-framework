// The writes a pack declares, read from its app.json for `config:check`, which knows qa-config but
// not the packs. The rules on the lists are in write-policy.mjs.

import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { writeListProblems, writeMode } from './write-policy.mjs';

/** The `writes` of `apps/<pack>/app.json`; undefined without a readable manifest or without them. */
export function packWrites(root, pack) {
  const file = join(root, 'apps', pack, 'app.json');
  if (!existsSync(file)) return undefined;
  try {
    return JSON.parse(readFileSync(file, 'utf8')).writes;
  } catch {
    // A broken manifest is reported by `loadAppPack`, with its file.
    return undefined;
  }
}

/**
 * What is wrong with the writes of a pack for one environment entry: a list that says nothing or
 * everything, and an environment limited to a list the pack does not have.
 */
export function packWriteErrors(at, pack, entry, writes) {
  const errors = writeListProblems(writes).map((problem) => `apps/${pack}/app.json: ${problem}`);
  if (
    errors.length === 0 &&
    writeMode(entry.allow_writes) === 'declared' &&
    !writes?.declared?.length
  )
    errors.push(
      `${at}.allow_writes is "declared", but apps/${pack}/app.json declares no write in writes.declared: list them there, or set it to false`,
    );
  return errors;
}
