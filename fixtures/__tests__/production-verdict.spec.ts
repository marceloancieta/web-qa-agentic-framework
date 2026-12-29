// What a production environment does to a run that skips the preflight, read from the report of one
// (fixtures/__fixtures__/nested/production.spec.ts): only a declared write under an exception that
// holds reaches the server, and the report names that exception.

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { expect, test } from '@playwright/test';
import { runNested, type NestedResult } from './nested-run';

test('production is written to only under an exception, which the report names', async ({}, testInfo) => {
  test.setTimeout(120_000);
  const writes: string[] = [];
  const server = createServer((request, response) => {
    request.resume();
    if (request.method !== 'GET') writes.push(`${request.method} ${request.url}`);
    response.writeHead(200, { 'content-type': 'text/html' });
    response.end('<!doctype html><title>Shop</title>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { results } = await runNested('production.spec.ts', {
    env: {
      NESTED_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      NESTED_OUTPUT: testInfo.outputPath('nested'),
    },
  });
  server.closeAllConnections();
  server.close();

  const of = (title: string) => results.get(title) as NestedResult;
  const used = of('ok: the declared write passes @declared');
  expect(used.verdict).toBe('expected');
  expect(used.annotations).toContainEqual(
    expect.objectContaining({
      type: 'production-writes',
      description:
        'shop ran in shared, a production environment, with its declared writes allowed by the ' +
        'product owner until 2999-12-31: the account exists for these cases',
    }),
  );
  const read = of('ok: production is read @read');
  expect(read.verdict).toBe('expected');
  expect(read.annotations.map((annotation) => annotation.type)).not.toContain('production-writes');

  for (const [title, reason] of [
    ['refused @no-exception', 'has no production_exception'],
    ['refused @expired', 'expired on 2020-01-31'],
    ['refused @everything', 'allow_writes is true, which no exception covers'],
  ] as const) {
    expect(of(title).verdict, title).toBe('unexpected');
    expect(of(title).errors[0], title).toContain(reason);
  }
  expect(writes, 'one write, the declared one').toEqual(['PUT /setting']);
});
