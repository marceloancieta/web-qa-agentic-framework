// Starting, restarting and removing the application a pack brings (ADR 0020), for `npm run app:up`,
// `app:restart`, `app:down` and `npm run ci:pack`.
//
// Starting its containers is enough for most applications. One that needs more, such as an account
// or sample data, says so in apps/<pack>/service/service.mjs, which may export:
//
//   up({ env, entry, compose })   starts it and makes it ready: `{ code, lines }`. `entry` is the
//                                 pack's entry in qa-config, `compose(args, options)` runs one
//                                 `docker compose` command and returns its `spawnSync` result.
//   runEnv(env, entry)            for a CI agent, whose application starts empty: `{ env, filled }`,
//                                 the environment with values made up for the run, and their names.

import { spawnSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { composeBase, composeProject, hasService, packServices } from './compose.mjs';
import { exitCodeOf, spawnFailure } from './spawn.mjs';

/** The pack's own service module, or an empty one. */
export async function serviceModule(root, pack) {
  const file = join(root, 'apps', pack, 'service', 'service.mjs');
  return existsSync(file) ? import(pathToFileURL(file).href) : {};
}

/** A runner of `docker compose` commands in the project. */
export function composeRunner(root, env = process.env, run = spawnSync) {
  const base = composeBase(root, composeProject(root, env));
  return (args, options = {}) =>
    run('docker', [...base, ...args], { cwd: root, env, encoding: 'utf8', ...options });
}

/** The environment of a run, with the accounts the pack makes up when it has none: `{ env, filled }`. */
export async function runEnvironment(root, pack, entry, env = process.env) {
  const { runEnv } = await serviceModule(root, pack);
  return runEnv ? runEnv(env, entry) : { env, filled: [] };
}

/**
 * Do `action` (`up`, `restart` or `down`) to the pack's application: `{ code, lines }`. `compose`
 * is replaced in the tests.
 */
export async function appService(
  root,
  action,
  { pack, entry, env = process.env, compose = composeRunner(root, env) },
) {
  if (!hasService(root, pack))
    return {
      code: 2,
      lines: [
        `${pack} brings no application (apps/${pack}/service/compose.yml), so there is nothing to ${action}.`,
      ],
    };
  const services = packServices(root, pack);
  if (action === 'up') {
    const { up } = await serviceModule(root, pack);
    if (up) return up({ env, entry, compose });
  }
  const args = {
    up: ['up', '-d', '--wait', ...services],
    restart: ['restart', pack],
    // The volumes too, so the next start is empty.
    down: ['rm', '--stop', '--force', '--volumes', ...services],
  }[action];
  const result = compose(args, { stdio: 'inherit' });
  const failure = spawnFailure(result);
  const code = exitCodeOf(result);
  const done = { up: 'started and is healthy', restart: 'restarted', down: 'removed' }[action];
  return {
    code,
    lines: [
      code === 0
        ? `${pack} ${done}.`
        : `${pack}: ${action} failed${failure ? ` (${failure})` : ''}.`,
    ],
  };
}
