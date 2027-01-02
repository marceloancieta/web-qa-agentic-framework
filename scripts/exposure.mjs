#!/usr/bin/env node
/**
 * `npm run exposure -- --pack <pack>`: what the server of a pack hands out by mistake. It asks with
 * `GET`, as a visitor, for a short reviewed list of addresses (scripts/lib/exposure-paths.mjs):
 * environment files, repository folders, backups, debug and status pages, and the source maps of
 * the scripts its first page loads. Then it asks for an address that does not exist and for one
 * that is badly written, and reads their error pages for stack traces and product versions.
 *
 * It is an active check of kind `exposure` (ADR 0022): it runs only inside the pack's
 * `security_scope`, never in production, at the rate the scope gives.
 *
 * A finding needs the content of the file, not a 200. The report,
 * reports/security/<environment>-<pack>-exposure.json, keeps the address and the kind of content,
 * never the content.
 *
 * `apps/<pack>/exposure-known.json` holds the known findings, `{ path, kind, key, expires }`, with a
 * tracker key and the day the entry stops excusing (`YYYY-MM-DD`). An entry that excuses nothing any
 * more fails too, so it is removed.
 *
 * Exit codes: 0 nothing new; 1 a finding, or an entry to remove; 2 refused (usage, scope, a broken
 * baseline) or the application did not answer.
 */

import { randomBytes } from 'node:crypto';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { readTextIfExists, REPO_ROOT } from './lib/cli.mjs';
import { loadLocalEnv } from './lib/env.mjs';
import { errorPageLeaks, EXPOSED_PATHS, isSourceMap, ownScripts } from './lib/exposure-paths.mjs';
import { isDate } from './lib/production.mjs';
import { openScope } from './lib/scoped-client.mjs';
import { scopeLines } from './lib/security-scope.mjs';

const TOOL = 'exposure';
export const BASELINE = 'exposure-known.json';
/** Enough to recognise a file: a server that honours it does not send a whole backup. */
const FIRST_BYTES = { range: 'bytes=0-8191' };
const MAX_SCRIPTS = 20;
/** In the report and the baseline the made-up address has one name, whatever this run asked. */
const MISSING = '/<missing>';
const MALFORMED = '/%';

/** The entries of a baseline, or an error that names what is wrong with each. */
export function readBaseline(text, file = BASELINE) {
  if (text === null) return [];
  const entries = JSON.parse(text);
  if (!Array.isArray(entries)) throw new Error(`${file} must be a list.`);
  const problems = entries.flatMap((entry, index) => [
    ...['path', 'kind', 'key', 'expires']
      .filter((field) => typeof entry?.[field] !== 'string' || !entry[field])
      .map((field) => `entry ${index} has no ${field}`),
    ...(entry?.expires && !isDate(entry.expires)
      ? [`entry ${index} expires is not YYYY-MM-DD`]
      : []),
  ]);
  if (problems.length > 0) throw new Error(`${file}: ${problems.join('; ')}.`);
  return entries;
}

/**
 * Ask for everything through `send` and return the findings, `{ path, kind }`, with the number of
 * addresses asked. An error of the network stops the check: an address that did not answer is not
 * one that gives nothing away.
 */
export async function findExposed(
  send,
  baseUrl,
  missing = `/web-qa-${randomBytes(6).toString('hex')}`,
) {
  const findings = [];
  const ok = (status) => status === 200 || status === 206;
  for (const { path, kind, found, large } of EXPOSED_PATHS) {
    const headers = large ? FIRST_BYTES : {};
    const { status, text } = await send('GET', path, { redirect: false, headers });
    if (ok(status) && found(text)) findings.push({ path, kind });
  }
  const page = await send('GET', '/');
  // The first page may live on another origin of the scope: its scripts are of the one it came from.
  const scripts = ownScripts(page.text, page.url || baseUrl).slice(0, MAX_SCRIPTS);
  for (const script of scripts) {
    const { status, text } = await send('GET', `${script}.map`, { redirect: false });
    if (ok(status) && isSourceMap(text))
      findings.push({ path: `${new URL(script).pathname}.map`, kind: 'source map' });
  }
  for (const [path, address] of [
    [MISSING, missing],
    [MALFORMED, MALFORMED],
  ]) {
    const { text, headers } = await send('GET', address, { redirect: false });
    for (const kind of errorPageLeaks(text, headers)) findings.push({ path, kind });
  }
  return { findings, asked: EXPOSED_PATHS.length + 1 + scripts.length + 2 };
}

/** A build names its scripts anew each time, so an entry may hold `*` for the part that changes. */
const matches = (entry, { path, kind }) =>
  entry.kind === kind &&
  new RegExp(`^${entry.path.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '[^/]*')}$`).test(
    path,
  );

/** Split the findings by the baseline; an entry past its day excuses nothing. */
export function compare(findings, entries, today = new Date().toISOString().slice(0, 10)) {
  const fresh = [];
  const known = [];
  for (const finding of findings) {
    const covering = entries.filter((entry) => matches(entry, finding));
    const entry = covering.find(({ expires }) => expires >= today);
    if (entry) known.push({ ...finding, key: entry.key });
    else fresh.push({ ...finding, ...(covering[0] ? { expired: covering[0].key } : {}) });
  }
  const gone = entries.filter((entry) => !findings.some((finding) => matches(entry, finding)));
  return { fresh, known, gone };
}

/** Check one pack and write its report; returns the exit code. */
export async function checkPack({
  root = REPO_ROOT,
  pack,
  today,
  out = console,
  open = openScope,
  ...options
}) {
  const file = `apps/${pack}/${BASELINE}`;
  const entries = readBaseline(readTextIfExists(join(root, file)), file);
  const scoped = open({ root, pack, check: 'exposure', today, ...options });
  const { findings, asked } = await findExposed(scoped.send, scoped.baseUrl);
  const { fresh, known, gone } = compare(findings, entries, today);

  for (const line of scopeLines(scoped)) out.log(line);
  for (const { path, kind, key } of known) out.log(`  known    ${path}  ${kind}  ${key}`);
  for (const { path, kind, expired } of fresh)
    out.log(`  NEW      ${path}  ${kind}${expired ? `  (the entry of ${expired} expired)` : ''}`);
  for (const { path, kind, key } of gone)
    out.log(`  GONE     ${path}  ${kind}  ${key}: remove the entry from ${file}`);

  const report = join(root, 'reports', 'security', `${scoped.environment}-${pack}-${TOOL}.json`);
  mkdirSync(dirname(report), { recursive: true });
  writeFileSync(
    report,
    `${JSON.stringify({ pack, environment: scoped.environment, asked, new: fresh, known, gone }, null, 2)}\n`,
  );
  out.log(
    `${TOOL}: ${asked} addresses asked of ${pack}: ${fresh.length} new finding(s), ${known.length} known, ${gone.length} entry(ies) to remove.`,
  );
  if (fresh.length > 0)
    out.log(
      `Close them, or file each one and add it to ${file} with its tracker key and an expiry.`,
    );
  return fresh.length + gone.length > 0 ? 1 : 0;
}

async function main() {
  const { values } = parseArgs({ options: { pack: { type: 'string' } } });
  if (!values.pack) throw new Error('name the pack: npm run exposure -- --pack <pack>.');
  loadLocalEnv(REPO_ROOT);
  return checkPack({ pack: values.pack });
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    process.exitCode = await main();
  } catch (error) {
    const cause = error.cause?.code ? ` (${error.cause.code})` : '';
    console.error(`${TOOL}: ${error.message}${cause}`);
    process.exitCode = 2;
  }
}
