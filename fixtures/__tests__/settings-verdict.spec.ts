// What the `settings` fixture leaves behind when a case fails, times out, cannot restore or meets
// another case on the same account, read from the report of runs that do it
// (fixtures/__fixtures__/nested/settings*.spec.ts) and from the server the setting lives in.

import { readdirSync } from 'node:fs';
import { createServer, type ServerResponse } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test as base } from '@playwright/test';
import { leftoverSettingsMessage } from '../../helpers/preflight';
import { runNested, type NestedResult } from './nested-run';

const SAVED = { theme: 'saved-dark', alerts: { mail: true, phones: ['600111222'] } };

interface Shop {
  env: Record<string, string>;
  dir: string;
  /** The setting as it is now. */
  now(): unknown;
  /** The themes the server was given, in order, without repeating one that follows itself. */
  themes: string[];
}

const test = base.extend<{ shop: Shop }>({
  shop: async ({}, use, testInfo) => {
    let setting = JSON.stringify(SAVED);
    const themes: string[] = [];
    const waiting: ServerResponse[] = [];
    const server = createServer(async (request, response) => {
      let body = '';
      for await (const chunk of request) body += chunk;
      if (request.url === '/meet') {
        waiting.push(response);
        if (waiting.length === 2) for (const one of waiting.splice(0)) one.end('both are here');
        return;
      }
      if (request.url === '/setting' && request.method === 'PUT') {
        setting = body;
        const { theme } = JSON.parse(body) as { theme: string };
        if (themes.at(-1) !== theme) themes.push(theme);
      }
      const json = request.url === '/setting';
      response.setHeader('content-type', json ? 'application/json' : 'text/html');
      response.end(json ? setting : '<!doctype html><title>Shop</title>');
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
    const dir = testInfo.outputPath('settings');
    await use({
      env: {
        NESTED_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
        NESTED_SETTINGS: dir,
        NESTED_OUTPUT: testInfo.outputPath('nested'),
      },
      dir,
      now: () => JSON.parse(setting) as unknown,
      themes,
    });
    server.closeAllConnections();
    server.close();
  },
});

test.setTimeout(180_000);

test('a setting is put back after a failure and a timeout, and a case that cannot do it fails', async ({
  shop,
}) => {
  const { results, output } = await runNested('settings.spec.ts', { env: shop.env });
  const of = (title: string) => results.get(title) as NestedResult;

  expect(of('the body fails')).toMatchObject({ verdict: 'unexpected', status: 'failed' });
  for (const title of [
    'the body times out while it keeps changing it',
    'the body times out before it opens its session again',
  ])
    expect(of(title), title).toMatchObject({ verdict: 'unexpected', status: 'timedOut' });
  for (const [title, result] of results) {
    if (title.startsWith('ok: ')) expect(result, title).toMatchObject({ verdict: 'expected' });
  }
  // Each change is followed by the saved value, and nothing of a body that timed out comes after.
  expect(shop.themes).toEqual([
    ...[
      'changed-by-failure',
      'changed-by-timeout',
      'changed-by-new-session',
      'changed-by-page',
      'changed-once',
    ].flatMap((theme) => [theme, SAVED.theme]),
    'left-behind',
    'left-behind-again',
  ]);

  const stays = of('an armed case whose setting stays changed');
  expect(stays.verdict).toBe('unexpected');
  expect(stays.errors[0]).toMatch(
    /Settings: 1 setting\(s\) the case changed were not put back:\n {2}"stays changed" of the user account: the restore steps failed: cannot save \*\*\* for \*\*\* at \/setting; it still differs in theme, alerts\.phones \(1 item\(s\) before, 0 now\)\n/,
  );
  expect(of('the next case that wants it').errors[0]).toMatch(
    /is not as its owner left it.*changed by "an armed case whose setting stays changed" on .* and not put back/,
  );
  const undeclared = of('a restore that is not a declared write');
  expect(undeclared.verdict).toBe('unexpected');
  expect(undeclared.errors.join('\n')).toMatch(/Write guard: .*\n {2}PUT \/setting\/undeclared\n/);
  expect(undeclared.errors.join('\n')).toContain('it still differs in theme');

  // The report quotes the source of a failed line; the saved values are in no source.
  for (const value of ['saved-dark', '600111222']) expect(output).not.toContain(value);

  const files = readdirSync(shop.dir);
  expect(
    files.filter((name) => !name.endsWith('.pending')),
    'no lock is left',
  ).toEqual([]);
  const message = leftoverSettingsMessage({ pack: 'shop', environment: 'shared' }, shop.dir);
  expect(message).toContain('left 2 setting(s) changed');
  expect(message).toContain('"stays changed" of the user account');
  expect(message).toContain('"undeclared" of the user account');
  expect(leftoverSettingsMessage({ pack: 'other', environment: 'shared' }, shop.dir)).toBeNull();
});

/** One of the two cases passed, the other was refused and says who had the account. */
function expectOneRefused(shop: Shop, results: Map<string, NestedResult>) {
  expect(results.size).toBe(2);
  const [winner, ...others] = [...results].filter(([, result]) => result.verdict === 'expected');
  expect(others).toEqual([]);
  const loser = [...results.values()].find((result) => result.verdict === 'unexpected');
  expect(loser?.errors[0]).toContain(`"${winner?.[0]}" (process `);
  expect(loser?.errors[0]).toContain('is changing settings of this account now');
  expect(shop.themes).toEqual(['changed-while-held', SAVED.theme]);
  expect(shop.now()).toEqual(SAVED);
  expect(readdirSync(shop.dir)).toEqual([]);
}

test('of two workers on one account the second is refused', async ({ shop }) => {
  const { results } = await runNested('settings-', {
    env: shop.env,
    args: ['--workers=2', '--fully-parallel'],
  });
  expectOneRefused(shop, results);
});

test('of two runs on one account the second is refused', async ({ shop }, testInfo) => {
  const runs = await Promise.all(
    ['one', 'two'].map((name) =>
      runNested(`settings-${name}.spec.ts`, {
        env: { ...shop.env, NESTED_OUTPUT: testInfo.outputPath(name) },
      }),
    ),
  );
  expectOneRefused(shop, new Map(runs.flatMap((run) => [...run.results])));
});
