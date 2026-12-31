#!/usr/bin/env node
/**
 * The application a pack brings in apps/<pack>/service/ (ADR 0020):
 *
 *   npm run app:up -- --pack <pack>        start it, wait until it is healthy and make it ready
 *   npm run app:restart -- --pack <pack>   restart it, such as a pack's `recovery` in qa-config
 *   npm run app:down -- --pack <pack>      remove its containers and volumes; the next start is empty
 *
 * Without --pack it does it for every pack of the environment that brings an application, one after
 * another; a pack without one needs nothing.
 *
 * How it starts, and what a pack may add to it, is in scripts/lib/app-service.mjs. On a CI agent
 * (`CI` set) the accounts the environment does not hold are made up for the run.
 *
 * Exit codes: 0 done; 1 Docker or the application failed; 2 refused (usage, a pack the environment
 * does not configure or that brings no application, a missing variable).
 */

import { parseArgs } from 'node:util';
import { appService, runEnvironment } from './lib/app-service.mjs';
import { REPO_ROOT } from './lib/cli.mjs';
import { hasService } from './lib/compose.mjs';
import { loadLocalEnv } from './lib/env.mjs';
import { activeEnvironment, packEntry } from './lib/qa-config.mjs';

const ACTIONS = ['up', 'restart', 'down'];

async function main() {
  const { values, positionals } = parseArgs({
    options: { pack: { type: 'string' } },
    allowPositionals: true,
  });
  const [action] = positionals;
  if (!ACTIONS.includes(action))
    throw new Error(`usage: npm run app:<${ACTIONS.join('|')}> [-- --pack <pack>]`);
  loadLocalEnv();
  if (values.pack) return serve(action, values.pack);
  const packs = Object.keys(activeEnvironment(REPO_ROOT).packs).filter((pack) =>
    hasService(REPO_ROOT, pack),
  );
  if (packs.length === 0) console.log('app-service: no pack of the environment brings one.');
  let worst = 0;
  for (const pack of packs) worst = Math.max(worst, await serve(action, pack));
  return worst;
}

/** One action on one pack's application; returns the exit code. */
async function serve(action, pack) {
  const { entry } = packEntry(pack, REPO_ROOT);
  // Elsewhere a missing variable is named, and nothing starts.
  const { env, filled } = process.env['CI']
    ? await runEnvironment(REPO_ROOT, pack, entry)
    : { env: process.env, filled: [] };
  if (action === 'up' && filled.length > 0)
    console.log(`app-service: set for this run only: ${filled.join(', ')}`);
  const { code, lines } = await appService(REPO_ROOT, action, { pack, entry, env });
  for (const line of lines) (code === 0 ? console.log : console.error)(`app-service: ${line}`);
  return code;
}

main().then(
  (code) => {
    process.exitCode = code;
  },
  (error) => {
    console.error(`app-service: ${error.message}`);
    process.exitCode = 2;
  },
);
