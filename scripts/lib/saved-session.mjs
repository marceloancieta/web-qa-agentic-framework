// A session a person started because no script can (CORE-25): a CAPTCHA, a second factor, a passkey
// or an external identity provider stands in the way. `npm run session:save` writes it, the actor
// fixtures and the tools that walk as a role read it, and the preflight refuses one that is missing,
// over, or about to end. The pack says how long a session lasts, in app.json:
//
//   "saved_session": {
//     "lasts_minutes": 480,          how long the application keeps a session
//     "run_minutes": 45,             how much of it a run needs (default 60)
//     "signed_in_path": "/home",     where the login ends, so the command knows it is done
//     "origins": ["https://api.example.test"]   other origins whose state belongs to the session
//   }

import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

export const DEFAULT_RUN_MINUTES = 60;
const MINUTE_MS = 60_000;
const KEYS = ['lasts_minutes', 'run_minutes', 'signed_in_path', 'origins'];

/** `<authDir>/<env>/<pack>/<role>-saved.json`: one per role, for every worker. */
export function savedSessionPath(authDir, environment, pack, role) {
  return join(authDir, environment, pack, `${role}-saved.json`);
}

/** The command that saves a role's session, for the messages that ask for it. */
export const saveCommand = (pack, role) => `npm run session:save -- --pack ${pack} --actor ${role}`;

const isMinutes = (value) => Number.isInteger(value) && value >= 1;

function isOrigin(value) {
  try {
    return new URL(value).origin === value;
  } catch {
    return false;
  }
}

/** What is wrong with a pack's `saved_session`, one sentence each; empty when valid or absent. */
export function savedSessionProblems(settings) {
  if (settings === undefined) return [];
  if (settings === null || typeof settings !== 'object' || Array.isArray(settings))
    return ['saved_session must be an object with lasts_minutes'];
  const problems = Object.keys(settings)
    .filter((key) => !KEYS.includes(key))
    .map((key) => `saved_session has "${key}", which is not one of ${KEYS.join(', ')}`);
  const { lasts_minutes: lasts, run_minutes: run, signed_in_path: path, origins } = settings;
  if (!isMinutes(lasts))
    problems.push('saved_session.lasts_minutes must be a whole number of minutes, at least 1');
  if (run !== undefined && !isMinutes(run))
    problems.push('saved_session.run_minutes must be a whole number of minutes, at least 1');
  else if (isMinutes(lasts) && (run ?? DEFAULT_RUN_MINUTES) >= lasts)
    problems.push(
      `saved_session.run_minutes (${run ?? `${DEFAULT_RUN_MINUTES}, the default`}) must be less than lasts_minutes (${lasts}), or no session is ever long enough`,
    );
  if (path !== undefined && !(typeof path === 'string' && /^\/[^\s?]*$/.test(path)))
    problems.push('saved_session.signed_in_path must be a route that starts with /');
  if (origins !== undefined && !(Array.isArray(origins) && origins.every(isOrigin)))
    problems.push('saved_session.origins must list origins, such as https://api.example.test');
  return problems;
}

const minutes = (ms) => Math.max(0, Math.floor(ms / MINUTE_MS));

/**
 * The saved session of a role and why a run cannot use it: `{ session, problem }`, one of them
 * null. `forRun` also asks for the time a whole run needs, which only the preflight does: a case in
 * the middle of the run takes what is left. Messages name the role and the command that renews it,
 * never the file.
 */
export function readSavedSession({
  authDir,
  environment,
  pack,
  role,
  settings,
  forRun = false,
  now = Date.now(),
}) {
  const renew = `Start one with \`${saveCommand(pack, role)}\`.`;
  const who = `Actor "${role}" of pack "${pack}" in "${environment}"`;
  const refuse = (why) => ({ session: null, problem: `${who} ${why}. ${renew}` });
  if (!settings?.lasts_minutes)
    return {
      session: null,
      problem: `${who} uses a saved session, but apps/${pack}/app.json does not say how long one lasts (saved_session.lasts_minutes).`,
    };
  let text;
  try {
    text = readFileSync(savedSessionPath(authDir, environment, pack, role), 'utf8');
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return refuse('has no saved session');
  }
  let saved;
  try {
    saved = JSON.parse(text);
  } catch {
    return refuse('has a saved session that cannot be read');
  }
  const { session: mark, sessionStorage = [], ...storageState } = saved;
  const savedAt = Date.parse(mark?.savedAt ?? '');
  // Only a session this command wrote is one a person started.
  if (mark?.kind !== 'saved' || Number.isNaN(savedAt))
    return refuse('has a saved session without the mark of the command that saves it');
  const left = savedAt + settings.lasts_minutes * MINUTE_MS - now;
  if (left <= 0) return refuse(`has a saved session that ended ${minutes(-left)} minute(s) ago`);
  const needed = settings.run_minutes ?? DEFAULT_RUN_MINUTES;
  if (forRun && left < needed * MINUTE_MS)
    return refuse(
      `has a saved session with ${minutes(left)} minute(s) left, and a run needs ${needed} (saved_session.run_minutes)`,
    );
  return {
    session: { storageState, sessionStorage, endsAt: new Date(now + left).toISOString() },
    problem: null,
  };
}

/** Whether a cookie of `domain` is sent to `host`. */
const reaches = (domain, host) => {
  const bare = domain.replace(/^\./, '').toLowerCase();
  return host === bare || (domain.startsWith('.') && host.endsWith(`.${bare}`));
};

/**
 * What of a browser's state belongs to the application: the cookies its origins receive and their
 * storage. What an identity provider keeps signs the person in to everything else they use, so it
 * stays out unless the pack names the provider's origin.
 */
export function ownState({ cookies = [], origins = [] }, sessionStorage, allowed) {
  const hosts = allowed.map((origin) => new URL(origin).hostname.toLowerCase());
  const isAllowed = ({ origin }) => allowed.includes(origin);
  return {
    cookies: cookies.filter(({ domain }) => hosts.some((host) => reaches(domain, host))),
    origins: origins.filter(isAllowed),
    sessionStorage: sessionStorage.filter(
      (entry) => isAllowed(entry) && Object.keys(entry.items).length > 0,
    ),
  };
}

/** Write a person's session, readable by its owner only. */
export function writeSavedSession({ authDir, environment, pack, role, state, now = new Date() }) {
  const file = savedSessionPath(authDir, environment, pack, role);
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 });
  const marked = { ...state, session: { kind: 'saved', savedAt: now.toISOString() } };
  writeFileSync(file, JSON.stringify(marked), { mode: 0o600 });
}
