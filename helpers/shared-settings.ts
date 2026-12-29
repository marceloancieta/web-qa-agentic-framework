// Settings of an account that other people or cases use, changed by a case and put back after it
// (CORE-28). The pack says how a setting is read and which steps restore it; the `settings` fixture
// (fixtures/index.ts) calls `SettingKeeper`, so the setting goes back after a failure or a timeout
// too. What holds between processes is in scripts/lib/setting-holds.mjs.

import type { APIRequestContext, Page } from '@playwright/test';
import {
  accountId,
  holdAccount,
  leftoverText,
  pendingOf,
  recordPending,
  type AccountHold,
} from '../scripts/lib/setting-holds.mjs';
import type { Account } from './actors';
import type { QaRuntime } from './config';
import { redactText } from './redact';

/** What a setting is read and restored with: a session of its own, never the case's page. */
export interface SettingAccess {
  page: Page;
  api: APIRequestContext;
  account: Account;
}

/** A setting of the pack. Its value is plain data: what `JSON.stringify` keeps. */
export interface SharedSetting<T = unknown> {
  /** What the messages and the record on disk call it. Never a person's data. */
  name: string;
  /** Read the whole setting, including the fields the case does not change. */
  read(access: SettingAccess): Promise<T>;
  /** Put a value `read` returned back. It may run more than once. */
  restore(access: SettingAccess, saved: T): Promise<void>;
}

export interface OpenedAccess extends SettingAccess {
  close(): Promise<void>;
}

export const RESTORE_ATTEMPTS = 3;
export const READ_TRIES = 3;

export interface KeeperLimits {
  /** Opening the session, and reading the setting once. */
  readMs: number;
  /** The pack's restore steps, once. */
  restoreMs: number;
  /** Everything the teardown does; the fixture's own timeout is a little longer. */
  totalMs: number;
  /** Before another try. */
  pauseMs: number;
}

export const LIMITS: KeeperLimits = {
  readMs: 10_000,
  restoreMs: 30_000,
  totalMs: 100_000,
  pauseMs: 500,
};
/** The time of the `settings` fixture: a slot of its own, which a test timeout does not use up. */
export const FIXTURE_TIMEOUT_MS = 120_000;

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object';

// A field's name can be a person's data too, in a setting keyed by address or phone number.
const fieldName = (key: string) =>
  /^[A-Za-z_][\w-]{0,39}$/.test(key) && !/\d{5}/.test(key) ? key : '[name hidden]';

/** The fields of a setting whose value is not the saved one, by path and never with a value. */
export function differences(saved: unknown, current: unknown, path = ''): string[] {
  if (Object.is(saved, current)) return [];
  const at = path || 'the whole value';
  if (Array.isArray(saved) && Array.isArray(current)) {
    const length =
      saved.length === current.length
        ? []
        : [`${at} (${saved.length} item(s) before, ${current.length} now)`];
    const both = Math.min(saved.length, current.length);
    return [
      ...length,
      ...saved.slice(0, both).flatMap((item, i) => differences(item, current[i], `${path}[${i}]`)),
    ];
  }
  if (isObject(saved) && isObject(current) && !Array.isArray(saved) && !Array.isArray(current)) {
    return [...new Set([...Object.keys(saved), ...Object.keys(current)])].flatMap((key) => {
      const field = path ? `${path}.${fieldName(key)}` : fieldName(key);
      if (!(key in current)) return [`${field} (missing now)`];
      if (!(key in saved)) return [`${field} (was not there)`];
      return differences(saved[key], current[key], field);
    });
  }
  return [at];
}

/** The value as plain data, so an `undefined` field or a Date compares as what was read. */
function plain<T>(value: T): T | undefined {
  const text = JSON.stringify(value) as string | undefined;
  return text === undefined ? undefined : (JSON.parse(text) as T);
}

function texts(value: unknown): string[] {
  if (typeof value === 'string') return [value];
  if (typeof value === 'number') return [String(value)];
  return isObject(value) ? Object.values(value).flatMap(texts) : [];
}

/** The first line of an error of the pack's steps, without queries, the account or a value. */
function reasonOf(error: unknown, account: Account | null, values: unknown[]): string {
  const line = (error instanceof Error ? error.message : String(error)).split('\n')[0] ?? '';
  return redactText(line.replace(/\?[^\s"')]*/g, ''), {
    knownSecrets: [
      ...(account ? [account.username, account.password] : []),
      ...values.flatMap(texts),
    ],
  });
}

class TimedOut extends Error {}

/** `work`, or an error once `ms` have passed. The caller closes what the work was using. */
async function within<T>(ms: number, what: string, work: () => Promise<T>): Promise<T> {
  if (ms <= 0) throw new TimedOut(`no time was left for ${what}`);
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<never>((_, reject) => {
    timer = setTimeout(() => reject(new TimedOut(`${what} took more than ${ms} ms`)), ms);
  });
  try {
    return await Promise.race([work(), late]);
  } finally {
    clearTimeout(timer);
  }
}

const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

interface Kept {
  setting: SharedSetting;
  role: string;
  account: string;
  saved: unknown;
  restored(): void;
}

export interface KeeperOptions {
  qa: Pick<QaRuntime, 'environment' | 'pack' | 'baseUrl' | 'writes'>;
  /** Where the locks and the records are (`SETTINGS_DIR`). */
  dir: string;
  /** The title of the case. */
  by: string;
  /** Open a session of the role that belongs to the keeper. */
  open(role: string): Promise<OpenedAccess>;
  run?: string;
  limits?: KeeperLimits;
}

/** The settings one case changes: saved before, put back after. */
export class SettingKeeper {
  readonly #options: KeeperOptions;
  readonly #limits: KeeperLimits;
  readonly #kept: Kept[] = [];
  readonly #holds = new Map<string, AccountHold>();
  #over = false;

  constructor(options: KeeperOptions) {
    this.#options = options;
    this.#limits = options.limits ?? LIMITS;
  }

  /**
   * Save a setting of the role's account before the case changes it, and return its value. Refuses,
   * before anything changes, when the environment does not write, when another case or run is
   * changing settings of the account, and when an earlier run left this one changed.
   */
  async keep<T>(setting: SharedSetting<T>, role: string): Promise<T> {
    const { qa, dir, by, open, run } = this.#options;
    const what = `settings: "${setting.name}" of the ${role} account`;
    if (qa.writes === 'none') {
      throw new Error(
        `${what} cannot be changed: the environment "${qa.environment}" does not write. Skip the ` +
          'case where qa.allowWrites is false.',
      );
    }
    const access = await open(role);
    try {
      const account = accountId(qa.baseUrl, access.account.username);
      const known = this.#kept.find(
        (kept) => kept.account === account && kept.setting.name === setting.name,
      );
      if (known) return structuredClone(known.saved) as T;
      this.#refuseOnceOver(what);
      let hold = this.#holds.get(account);
      if (!hold) {
        const answer = holdAccount(dir, account, by);
        if (answer.refusal !== undefined) throw new Error(`${what}: ${answer.refusal}.`);
        hold = answer;
        this.#holds.set(account, hold);
      }
      const left = pendingOf(dir, account, setting.name);
      if (left && left.token !== hold.token) {
        throw new Error(
          `${what} is not as its owner left it, so its value now is not the one to put back: ${leftoverText(left)}.`,
        );
      }
      const saved = await this.#read(setting, access, Date.now() + this.#limits.totalMs, []);
      if ('problem' in saved) throw new Error(`${what} could not be read: ${saved.problem}.`);
      // The test can time out during any wait above, and the teardown does not see what comes later.
      this.#refuseOnceOver(what);
      const restored = recordPending(dir, account, {
        environment: qa.environment,
        pack: qa.pack,
        role,
        setting: setting.name,
        by,
        token: hold.token,
        ...(run ? { run } : {}),
      });
      this.#kept.push({
        setting: setting as SharedSetting,
        role,
        account,
        saved: saved.value,
        restored,
      });
      return structuredClone(saved.value) as T;
    } finally {
      await access.close();
    }
  }

  #refuseOnceOver(what: string) {
    if (this.#over) throw new Error(`${what}: the test ended before the setting was saved.`);
  }

  /** Read a setting, trying again when a read fails: that says nothing about the value. */
  async #read(
    setting: SharedSetting,
    access: SettingAccess,
    deadline: number,
    values: unknown[],
  ): Promise<{ value: unknown } | { problem: string }> {
    let problem = '';
    for (let tries = 1; tries <= READ_TRIES; tries += 1) {
      if (tries > 1) await pause(this.#limits.pauseMs);
      try {
        const ms = Math.min(this.#limits.readMs, deadline - Date.now());
        const value = plain(await within(ms, 'reading it', () => setting.read(access)));
        // Nothing equals nothing: a read that forgets its return would pass every comparison.
        if (value === undefined) throw new Error('its read step returned no value');
        return { value };
      } catch (error) {
        problem = reasonOf(error, access.account, values);
        // The read that hung is still using the session.
        if (error instanceof TimedOut) break;
      }
    }
    return { problem };
  }

  /** Put one setting back; null once its saved value was read again, else why not. */
  async #restore(kept: Kept, deadline: number): Promise<string | null> {
    const { setting, role, saved } = kept;
    const left = () => deadline - Date.now();
    let problem = '';
    for (let attempt = 1; attempt <= RESTORE_ATTEMPTS && left() > 0; attempt += 1) {
      if (attempt > 1) await pause(this.#limits.pauseMs);
      let access: OpenedAccess | undefined;
      // A session that opens too late is closed when it does.
      const opening = this.#options.open(role);
      try {
        access = await within(
          Math.min(this.#limits.readMs, left()),
          'opening a session',
          () => opening,
        );
      } catch (error) {
        void opening.then((late) => late.close()).catch(() => undefined);
        problem = `no session could be opened: ${reasonOf(error, null, [saved])}`;
        continue;
      }
      const session = access;
      try {
        let step = '';
        try {
          await within(Math.min(this.#limits.restoreMs, left()), 'restoring it', () =>
            setting.restore(session, structuredClone(saved)),
          );
        } catch (error) {
          step = `the restore steps failed: ${reasonOf(error, session.account, [saved])}`;
          problem = step;
          // The steps that hung could still write after the value is read back.
          if (error instanceof TimedOut) continue;
        }
        const now = await this.#read(setting, session, deadline, [saved]);
        if ('problem' in now) {
          problem = `${step ? `${step}; ` : ''}it could not be read back: ${now.problem}`;
          continue;
        }
        const fields = differences(saved, now.value);
        if (fields.length === 0) return null;
        problem = `${step ? `${step}; ` : ''}it still differs in ${fields.join(', ')}`;
      } finally {
        await session.close().catch(() => undefined);
      }
    }
    return problem || 'no time was left to try';
  }

  /**
   * Put every setting back, the last one first, and release the accounts. Returns what the test
   * fails with, or null. A setting that could not be put back stays on record, so the next run
   * names it and no case takes its value for the original one.
   */
  async restoreAll(): Promise<string | null> {
    this.#over = true;
    const started = Date.now();
    const problems: string[] = [];
    try {
      for (const [index, kept] of [...this.#kept].reverse().entries()) {
        // Each one gets its share of what is left, so one that hangs does not leave the others out.
        const remaining = started + this.#limits.totalMs - Date.now();
        const deadline = Date.now() + remaining / (this.#kept.length - index);
        const problem = await this.#restore(kept, deadline);
        if (problem === null) kept.restored();
        else problems.push(`  "${kept.setting.name}" of the ${kept.role} account: ${problem}`);
      }
    } finally {
      for (const hold of this.#holds.values()) hold.release();
      this.#holds.clear();
    }
    if (problems.length === 0) return null;
    return (
      `Settings: ${problems.length} setting(s) the case changed were not put back:\n` +
      `${problems.join('\n')}\n` +
      `Restore them by hand. They stay on record in ${this.#options.dir}, and the next run names ` +
      'them until their files are deleted.'
    );
  }
}
