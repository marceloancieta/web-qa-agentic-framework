// Who may change the settings of an account on this machine, and which settings an earlier run left
// changed (CORE-28). The `settings` fixture writes both; the preflight reads what was left.
//
// Two kinds of file in one folder of the user's home, so that two checkouts of the project see each
// other's:
//
//   <account>.lock                a process is changing settings of the account now. Its time is
//                                 renewed while the process lives, so a lock is stale once its
//                                 process is gone (same machine) or its time stopped moving.
//   <account>.<setting>.pending   the setting is to be put back. Written before the change and
//                                 removed once the old value was read back, so one that outlives its
//                                 run names a setting a killed process or a failed restore left.
//
// `<account>` is a digest of the application's origin and the account's user name. The files hold
// no user name, no value of the setting and nothing the application answered.
//
// The folder is this machine's: a run on another machine, or a CI runner that is thrown away with
// its home, sees nothing of it.

import { createHash, randomUUID } from 'node:crypto';
import {
  closeSync,
  fstatSync,
  mkdirSync,
  openSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { homedir, hostname } from 'node:os';
import { join } from 'node:path';

export const SETTINGS_DIR = join(homedir(), '.web-qa-agentic-framework', 'settings');
export const HEARTBEAT_MS = 10_000;
/** A lock whose time stopped this long ago belongs to nobody, whatever its process id says. */
export const STALE_MS = 120_000;

const digest = (text) => createHash('sha256').update(text).digest('hex').slice(0, 16);

/** The name an account goes by here: the same for every checkout, environment name and role. */
export function accountId(baseUrl, username) {
  return digest(`${new URL(baseUrl).origin}\n${username.trim().toLowerCase()}`);
}

const lockFile = (dir, account) => join(dir, `${account}.lock`);

/** The record of one setting; the name's digest keeps two names with the same letters apart. */
export function pendingFile(dir, account, setting) {
  const slug = setting
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .slice(0, 40);
  return join(dir, `${account}.${slug}-${digest(setting).slice(0, 6)}.pending`);
}

function processRuns(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (error) {
    // Another user's process answers EPERM: it is there.
    return error.code === 'EPERM';
  }
}

/** The lock as its file says: `{ holder, stale }`, or null when there is none. */
function readLock(file, now) {
  let age;
  let holder = null;
  let opened;
  try {
    // Opened once, so the time and the holder are of the same lock when another one replaces it.
    opened = openSync(file, 'r');
    age = now - fstatSync(opened).mtimeMs;
    holder = JSON.parse(readFileSync(opened, 'utf8'));
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    // Being written this moment, or cut off while it was: its time tells which.
  } finally {
    if (opened !== undefined) closeSync(opened);
  }
  const gone = holder !== null && holder.host === digest(hostname()) && !processRuns(holder.pid);
  return { holder, stale: gone || age > STALE_MS };
}

const CREATE_TRIES = 20;
const sleep = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);

/**
 * Create `file` with `text`; false when it is already there. Windows answers EPERM, not EEXIST, for a
 * name another process is removing this moment, so that answer is asked again for up to 0.2 s; a
 * folder that may not be written keeps giving it, and then it is thrown.
 */
export function create(file, text, write = writeFileSync) {
  for (let tries = 1; ; tries++) {
    try {
      write(file, text, { flag: 'wx' });
      return true;
    } catch (error) {
      if (error.code === 'EEXIST') return false;
      if (error.code !== 'EPERM' || tries === CREATE_TRIES) throw error;
      sleep(10);
    }
  }
}

const REFUSED = 'nothing was changed; run the cases one after the other, or give them accounts';

/**
 * Hold an account for this process, or say who does: `{ token, release }` or `{ refusal }`. It never
 * waits for the holder, so two cases that need two accounts each cannot wait for each other.
 * @param {string} dir      the folder of the files (`SETTINGS_DIR`)
 * @param {string} account  `accountId`
 * @param {string} by       what holds it, for the other one's message: a case's title
 */
export function holdAccount(dir, account, by) {
  mkdirSync(dir, { recursive: true });
  const file = lockFile(dir, account);
  const token = randomUUID();
  const since = new Date().toISOString();
  const text = JSON.stringify({ token, pid: process.pid, host: digest(hostname()), by, since });

  if (!create(file, text)) {
    const lock = readLock(file, Date.now());
    if (lock && !lock.stale) {
      const who = lock.holder
        ? `"${lock.holder.by}" (process ${lock.holder.pid}, since ${lock.holder.since})`
        : 'another process';
      return {
        refusal: `${who} is changing settings of this account now: ${REFUSED} of their own`,
      };
    }
    // One process at a time replaces a stale lock, or the second would remove the first one's new
    // one. It is left behind only by a process killed between these lines, and then a person
    // removes it: guessing its age here would bring the same race back.
    const turn = `${file}.takeover`;
    if (!create(turn, text))
      return {
        refusal: `another process is taking over the lock of a run that ended: ${REFUSED} of their own. If none is running, delete ${turn}`,
      };
    try {
      if (readLock(file, Date.now())?.stale) rmSync(file, { force: true });
      if (!create(file, text))
        return {
          refusal: `another process holds this account since a moment ago: ${REFUSED} of their own`,
        };
    } finally {
      rmSync(turn, { force: true });
    }
  }

  const renew = () => {
    try {
      const now = new Date();
      utimesSync(file, now, now);
    } catch {
      // Removed by hand: the hold is over, and the settings are still put back.
    }
  };
  const heartbeat = setInterval(renew, HEARTBEAT_MS);
  heartbeat.unref();
  return {
    token,
    release() {
      clearInterval(heartbeat);
      // Never another process's lock.
      if (readLock(file, Date.now())?.holder?.token === token) rmSync(file, { force: true });
    },
  };
}

/** Record that a setting is about to change; returns the function that says it was put back. */
export function recordPending(dir, account, record) {
  const file = pendingFile(dir, account, record.setting);
  // Whole or not at all: a process killed here must not leave half a record.
  const draft = `${file}.${randomUUID()}.tmp`;
  writeFileSync(draft, JSON.stringify({ ...record, since: new Date().toISOString() }));
  renameSync(draft, file);
  return () => rmSync(file, { force: true });
}

/** The record of one setting of an account, or null: `{ file, ...record }`. */
export function pendingOf(dir, account, setting) {
  return readPending(pendingFile(dir, account, setting));
}

function readPending(file) {
  let text;
  try {
    text = readFileSync(file, 'utf8');
  } catch (error) {
    if (error.code === 'ENOENT') return null;
    throw error;
  }
  try {
    return { ...JSON.parse(text), file };
  } catch {
    return { file };
  }
}

/**
 * The settings no process is going to put back, for one pack in one environment: every record whose
 * run no longer holds the account. A record that cannot be read is anyone's.
 */
export function leftoverSettings(dir, { environment, pack }) {
  let names;
  try {
    names = readdirSync(dir).filter((name) => name.endsWith('.pending'));
  } catch (error) {
    if (error.code === 'ENOENT') return [];
    throw error;
  }
  return names.flatMap((name) => {
    const record = readPending(join(dir, name));
    if (!record) return [];
    if (record.setting && (record.environment !== environment || record.pack !== pack)) return [];
    const lock = readLock(lockFile(dir, name.split('.')[0]), Date.now());
    const held = lock && !lock.stale && lock.holder?.token === record.token;
    return held ? [] : [record];
  });
}

/** One leftover in words: which setting, which run left it and what to do. */
export function leftoverText(record) {
  if (!record.setting)
    return `a setting whose record cannot be read (${record.file}): check the account, then delete the file`;
  return (
    `"${record.setting}" of the ${record.role} account, changed by "${record.by}" on ` +
    `${record.since}${record.run ? ` (run ${record.run})` : ''} and not put back: restore it by hand, ` +
    `then delete ${record.file}`
  );
}
