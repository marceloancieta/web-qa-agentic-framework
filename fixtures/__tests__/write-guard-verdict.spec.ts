// What a stopped write does to a case, read from the report of a run whose cases write where they
// may not (fixtures/__fixtures__/nested/write-guard.spec.ts): the case fails whatever it expected, and
// the write is the first thing its errors say.

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { randomBytes } from 'node:crypto';
import { expect, test } from '@playwright/test';
import { runNested, type NestedResult } from './nested-run';

test('a stopped write fails its case whatever the case expected, and is named first', async ({}, testInfo) => {
  test.setTimeout(120_000);
  const writes: string[] = [];
  const server = createServer((request, response) => {
    request.resume();
    if (request.method !== 'GET') writes.push(`${request.method} ${request.url}`);
    response.writeHead(200, {
      'content-type': request.url === '/worker.js' ? 'text/javascript' : 'text/html',
    });
    response.end(request.url === '/worker.js' ? '' : '<!doctype html><title>Shop</title>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const mark = `mark${randomBytes(6).toString('hex')}`;
  const { results, output } = await runNested('write-guard.spec.ts', {
    env: {
      NESTED_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      NESTED_MARK: mark,
      NESTED_OUTPUT: testInfo.outputPath('nested'),
    },
  });
  server.closeAllConnections();
  server.close();

  const of = (title: string) => results.get(title) as NestedResult;
  const report =
    /^(Error: )?Write guard: 1 write\(s\) the environment "shared" does not allow the pack "shop":\n {2}POST \/orders\n/;
  for (const [title, status] of [
    ['nothing else goes wrong', 'failed'],
    ['an assertion fails because of it', 'failed'],
    ['the case is armed as a known gap', 'failed'],
    ['the case skips after it', 'failed'],
    ['the case times out', 'timedOut'],
  ] as const) {
    expect(of(title), title).toMatchObject({ verdict: 'unexpected', status });
    expect(of(title).errors[0], title).toMatch(report);
  }
  expect(of('nothing else goes wrong').errors, 'the health guard adds nothing').toHaveLength(1);
  expect(of('an assertion fails because of it').errors[1]).toContain('toBeVisible');

  for (const attempt of ['first', 'second']) {
    const signIn = of(`an armed case cannot sign in, ${attempt} time`);
    expect(signIn.verdict, attempt).toBe('unexpected');
    expect(signIn.errors[0], attempt).toContain('  POST /undeclared-login\n');
  }
  const actor = of("an actor's page and api client");
  expect(actor.verdict).toBe('unexpected');
  expect(actor.errors[0]).toContain('  POST /from-actor\n  POST /from-api\n  POST /from-request\n');

  expect(of('is refused').errors[0]).toContain("serviceWorkers is 'allow'");
  const fine = [...results].filter(([title]) => title.startsWith('ok: '));
  expect(fine).toHaveLength(2);
  for (const [title, result] of fine) expect(result, title).toMatchObject({ verdict: 'expected' });

  expect([...new Set(writes)], 'only the declared login reached the server').toEqual([
    'POST /login',
  ]);
  expect(output, 'no report repeats a query').not.toContain(mark);
});
