// Where actor fixtures keep a role's signed-in browser state, and how a tool finds the newest one,
// so no command line ever has to name a file in that folder: the secret guard refuses those.
//
// A state file is Playwright's saved state (`cookies`, `origins`) plus `sessionStorage`, the
// session storage the application expects per origin, which Playwright's own state does not keep.

import { existsSync, readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import { readSavedSession, savedSessionPath } from './saved-session.mjs';

/** `<authDir>/<env>/<pack>/<role>-<worker>.json`. */
export function statePath(authDir, environment, pack, role, worker) {
  return join(authDir, environment, pack, `${role}-${worker}.json`);
}

/** The most recently written state of a role, or null when no spec run has signed it in yet. */
export function latestStatePath(authDir, environment, pack, role) {
  const dir = join(authDir, environment, pack);
  if (!existsSync(dir)) return null;
  const name = new RegExp(`^${role.replace(/[^a-z0-9-]/gi, '')}-\\d+\\.json$`);
  const files = readdirSync(dir)
    .filter((file) => name.test(file))
    .map((file) => join(dir, file))
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs);
  return files[0] ?? null;
}

/** A state file split into what Playwright restores and the session storage to write by hand. */
export function readState(file) {
  const { sessionStorage = [], ...storageState } = JSON.parse(readFileSync(file, 'utf8'));
  // The mark of a session a person started (saved-session.mjs); Playwright has no use for it.
  delete storageState.session;
  return { storageState, sessionStorage };
}

/**
 * The state file a tool walks as a role with, by how the role's actor signs in: the session a person
 * saved, while it lasts, or the newest one a spec run wrote. A simulated actor has none: the real
 * application would answer its invented session as signed out. Throws with what to do instead.
 */
export function roleStateFile({ authDir, environment, pack, role, actor, app, device }) {
  if (actor?.session === 'simulated')
    throw new Error(
      `"${role}" has a simulated session in environment "${environment}", which only the pack's ` +
        'mocks answer; the application itself shows it nothing. Use an actor with a real session.',
    );
  if (actor?.session === 'saved') {
    const { problem } = readSavedSession({
      authDir,
      environment,
      pack,
      role,
      settings: app.saved_session,
    });
    if (problem) throw new Error(problem);
    return savedSessionPath(authDir, environment, pack, role);
  }
  const file = latestStatePath(authDir, environment, pack, role);
  if (!file)
    throw new Error(
      `no signed-in state for "${role}" in environment "${environment}" yet. Run a spec that ` +
        `signs ${role} in first, such as npx playwright test --project=${pack}-${device} ` +
        `--grep @smoke.`,
    );
  return file;
}
