// The keeper of settings without a browser: what it does when a step hangs, fails or answers wrong.
// How it behaves inside a run is in fixtures/__tests__/settings-verdict.spec.ts.

import { mkdirSync, readdirSync } from 'node:fs';
import type { APIRequestContext, Page } from '@playwright/test';
import { expect, test } from '@playwright/test';
import {
  differences,
  SettingKeeper,
  type KeeperOptions,
  type SharedSetting,
} from '../shared-settings';

const never = () => new Promise<never>(() => undefined);
const LIMITS = { readMs: 100, restoreMs: 100, totalMs: 2_000, pauseMs: 1 };

/** A keeper over a value in memory, with the sessions it opened and how many it closed. */
function shop(dir: string, changes: Partial<KeeperOptions> = {}) {
  mkdirSync(dir, { recursive: true });
  const state = { value: { theme: 'saved-dark', size: 3 } as unknown, opened: 0, closed: 0 };
  const keeper = new SettingKeeper({
    qa: { environment: 'shared', pack: 'shop', baseUrl: 'http://shop.test', writes: 'declared' },
    dir,
    by: 'TC-X-01',
    limits: LIMITS,
    async open() {
      state.opened += 1;
      return {
        page: {} as Page,
        api: {} as APIRequestContext,
        account: { username: 'ana.garcia', password: `pass-${process.pid}` },
        async close() {
          state.closed += 1;
        },
      };
    },
    ...changes,
  });
  const setting: SharedSetting = {
    name: 'theme',
    read: async () => state.value,
    restore: async (_access, saved) => {
      state.value = saved;
    },
  };
  return { state, keeper, setting };
}

const pendingIn = (dir: string) => readdirSync(dir).filter((name) => name.endsWith('.pending'));

test('differences name the fields by path, never a value or a name that may be a person', () => {
  const saved = { a: 1, b: { c: ['x', 'y'], d: null }, 'ana@example.test': true };
  expect(differences(saved, structuredClone(saved))).toEqual([]);
  expect(
    differences(saved, { a: 2, b: { c: ['x'], d: {} }, 'ana@example.test': false, e: 1 }),
  ).toEqual(['a', 'b.c (2 item(s) before, 1 now)', 'b.d', '[name hidden]', 'e (was not there)']);
  expect(differences({ a: 1 }, {})).toEqual(['a (missing now)']);
  expect(differences({ tel600111222: 1 }, {})).toEqual(['[name hidden] (missing now)']);
  expect(differences('x', 'y')).toEqual(['the whole value']);
  expect(differences([1], { 0: 1 })).toEqual(['the whole value']);
});

test('what the case does to the saved value does not reach the restore', async ({}, testInfo) => {
  const dir = testInfo.outputPath('settings');
  const { state, keeper, setting } = shop(dir);
  const saved = (await keeper.keep(setting, 'user')) as { theme: string };
  expect(pendingIn(dir), 'on record before the change').toHaveLength(1);
  saved.theme = 'changed';
  state.value = saved;
  expect(await keeper.keep(setting, 'user'), 'kept once').toEqual({ theme: 'saved-dark', size: 3 });
  expect(await keeper.restoreAll()).toBeNull();
  expect(state.value).toEqual({ theme: 'saved-dark', size: 3 });
  expect(readdirSync(dir)).toEqual([]);
  expect(state.closed).toBe(state.opened);
});

test('a restore that hangs is given up, tried in a new session and reported', async ({}, testInfo) => {
  const dir = testInfo.outputPath('settings');
  const { state, keeper, setting } = shop(dir);
  await keeper.keep({ ...setting, restore: never }, 'user');
  state.value = { theme: 'changed', size: 3 };
  const report = await keeper.restoreAll();
  expect(report).toContain(
    '"theme" of the user account: the restore steps failed: restoring it took more than',
  );
  expect(report).not.toMatch(/saved-dark|changed"/);
  expect([state.opened, state.closed], 'one to save, three to restore').toEqual([4, 4]);
  expect(pendingIn(dir)).toHaveLength(1);
});

test('one setting that hangs leaves time for the others', async ({}, testInfo) => {
  const { state, keeper, setting } = shop(testInfo.outputPath('settings'), {
    limits: { ...LIMITS, restoreMs: 5_000, totalMs: 600 },
  });
  await keeper.keep(setting, 'user');
  await keeper.keep({ ...setting, name: 'hangs', restore: never }, 'user');
  state.value = 'changed';
  const report = await keeper.restoreAll();
  expect(report).toContain('Settings: 1 setting(s)');
  expect(report).toContain('"hangs"');
  expect(state.value).toEqual({ theme: 'saved-dark', size: 3 });
});

test('a read that fails is never called a difference, and a read of nothing is a failed one', async ({}, testInfo) => {
  let mode: 'answers' | 'fails' | 'nothing' = 'answers';
  const dir = testInfo.outputPath('settings');
  const { state, keeper, setting } = shop(dir);
  const read = async () => {
    if (mode === 'fails') throw new Error('502 for ana.garcia at http://shop.test/me?session=1');
    return mode === 'nothing' ? undefined : state.value;
  };
  await keeper.keep({ ...setting, read }, 'user');
  await keeper.keep({ ...setting, read, name: 'other' }, 'user');
  mode = 'fails';
  const report = await keeper.restoreAll();
  expect(report).toContain('it could not be read back: 502 for *** at http://shop.test/me');
  expect(report).not.toMatch(/differs|session=/);

  const next = shop(testInfo.outputPath('next'));
  mode = 'nothing';
  await expect(next.keeper.keep({ ...next.setting, read }, 'user')).rejects.toThrow(
    '"theme" of the user account could not be read: its read step returned no value',
  );
  expect(pendingIn(testInfo.outputPath('next')), 'nothing is recorded').toEqual([]);
  await next.keeper.restoreAll();
  expect(readdirSync(testInfo.outputPath('next')), 'the account is free').toEqual([]);
});

test('a setting still being saved when the test ends is not left on record', async ({}, testInfo) => {
  const dir = testInfo.outputPath('settings');
  const { keeper, setting } = shop(dir);
  let answer: (value: unknown) => void = () => undefined;
  const keeping = keeper.keep(
    { ...setting, read: () => new Promise((resolve) => (answer = resolve)) },
    'user',
  );
  await new Promise((resolve) => setTimeout(resolve, 20));
  expect(await keeper.restoreAll()).toBeNull();
  answer('late');
  await expect(keeping).rejects.toThrow('the test ended before the setting was saved');
  expect(readdirSync(dir)).toEqual([]);
});

test('an environment that does not write keeps nothing', async ({}, testInfo) => {
  const { state, keeper, setting } = shop(testInfo.outputPath('settings'), {
    qa: { environment: 'public', pack: 'shop', baseUrl: 'http://shop.test', writes: 'none' },
  });
  await expect(keeper.keep(setting, 'user')).rejects.toThrow('"public" does not write');
  expect(state.opened).toBe(0);
});
