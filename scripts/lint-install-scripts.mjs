#!/usr/bin/env node
/**
 * `npm run lint:install-scripts`: no package of the lockfile runs code when it is installed, unless
 * someone reviewed that version (CI-16). A package that is taken over usually runs its payload from
 * an install hook (`preinstall`, `install`, `postinstall`), on every machine that installs it. The
 * pipelines install with `--ignore-scripts`; this keeps the lockfile such that a person who forgets
 * the option runs nothing either, and such that nothing in it needs the scripts to work.
 *
 * npm marks a package that has an install script (a native build included) with `hasInstallScript`
 * in package-lock.json. A reviewed one goes to `install-scripts-known.json` with the package, its
 * exact version and the reason; the next version is reviewed again. Findings:
 *
 *   install-script  a package with an install script that the list does not name at that version
 *   stale           an entry whose package has no install script at that version: remove it
 *   malformed       an entry without a package, an exact version or a reason
 *
 * It reads the mark, so it does not see a lockfile edited by hand to leave it out; `--ignore-scripts`
 * covers that one.
 *
 * Usage:
 *   node scripts/lint-install-scripts.mjs [--lock <package-lock.json>] [--known <file>]
 * Exit codes: 0 clean; 1 findings; 2 a file could not be read, or the lockfile has no `packages`.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from './lib/cli.mjs';

export const TOOL = 'lint-install-scripts';
export const KNOWN_FILE = join(REPO_ROOT, 'install-scripts-known.json');
const LOCK_FILE = join(REPO_ROOT, 'package-lock.json');
const VERSION = /^\d+\.\d+\.\d+(?:[-+][\w.+-]+)?$/;

/** The packages of a lockfile that npm marked as having an install script, as `name@version`. */
export function packagesWithInstallScripts(lock) {
  if (!lock || typeof lock.packages !== 'object' || lock.packages === null)
    throw new Error('the lockfile has no packages section (lockfileVersion 2 or later)');
  const found = Object.entries(lock.packages)
    .filter(([path, entry]) => path !== '' && entry.hasInstallScript === true)
    // An aliased package keeps its real name in `name`; the others are named by their folder.
    .map(([path, entry]) => `${entry.name ?? path.split('node_modules/').at(-1)}@${entry.version}`);
  return [...new Set(found)].sort();
}

/** What is wrong with one entry of the reviewed list, or null. */
function entryProblem(entry) {
  if (!entry || typeof entry !== 'object') return 'is not an object';
  if (!entry.package) return 'names no "package"';
  if (!VERSION.test(entry.version ?? '')) return 'has no exact "version"';
  if (!entry.reason?.trim()) return 'gives no "reason"';
  return null;
}

/**
 * Findings of a lockfile against the reviewed list.
 * @returns {{ rule: string, package: string, message: string }[]}
 */
export function installScriptFindings(lock, known) {
  const findings = [];
  const add = (rule, name, message) => findings.push({ rule, package: name, message });
  if (!Array.isArray(known)) {
    add('malformed', '-', 'the reviewed list is not a JSON array');
    known = [];
  }
  const reviewed = new Set();
  known.forEach((entry, index) => {
    const problem = entryProblem(entry);
    if (problem) add('malformed', entry?.package ?? `entry ${index}`, `entry ${index} ${problem}`);
    else reviewed.add(`${entry.package}@${entry.version}`);
  });
  const found = packagesWithInstallScripts(lock);
  for (const name of found)
    if (!reviewed.has(name))
      add(
        'install-script',
        name,
        'runs code when it is installed; replace it, or review and list it',
      );
  for (const name of reviewed)
    if (!found.includes(name)) add('stale', name, 'has no install script here; remove the entry');
  return findings;
}

function main() {
  const { values } = parseArgs({
    options: { lock: { type: 'string' }, known: { type: 'string' } },
  });
  const read = (file) => JSON.parse(readFileSync(file, 'utf8'));
  const findings = installScriptFindings(
    read(values.lock ?? LOCK_FILE),
    read(values.known ?? KNOWN_FILE),
  );
  for (const { rule, package: name, message } of findings)
    console.log(`${name}  ${rule}  ${message}`);
  console.log(`${TOOL}: ${findings.length === 0 ? 'clean' : `${findings.length} finding(s)`}.`);
  process.exitCode = findings.length === 0 ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main();
  } catch (error) {
    console.error(`${TOOL}: ${error.message}`);
    process.exitCode = 2;
  }
}
