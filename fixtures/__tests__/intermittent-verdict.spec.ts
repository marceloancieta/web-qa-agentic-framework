// What an armed intermittent defect does to a case, read from the report of a run whose cases fail in
// every way that matters (fixtures/__fixtures__/nested/intermittent.spec.ts).

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { join } from 'node:path';
import { expect, test } from '@playwright/test';
import { runNested, type NestedResult } from './nested-run';

interface AllureResult {
  testCaseId?: string;
  status: string;
  labels: { name: string; value: string }[];
  links: { type?: string; name?: string }[];
}

test('only the failure that carries the signal counts as the known defect', async ({}, testInfo) => {
  test.setTimeout(120_000);
  const server = createServer((request, response) => {
    request.resume();
    const status = /broken/.test(request.url ?? '') ? 500 : 200;
    response.writeHead(status, { 'content-type': 'text/html' });
    response.end('<!doctype html><title>Shop</title>');
  });
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));

  // Two earlier runs of TC-GAP-12 in which the defect appeared, one in which it did not, a result
  // from before the arm, and a file still being written.
  const results = testInfo.outputPath('results');
  mkdirSync(results, { recursive: true });
  const earlier = (run: string, value?: string) => ({
    testCaseId: 'shop-1-TC-GAP-12',
    labels: [
      { name: 'run', value: run },
      ...(value ? [{ name: 'intermittent_gap', value: `LOCAL-1 ${value}` }] : []),
    ],
  });
  const recorded = [
    earlier('r1', 'appeared'),
    earlier('r2', 'appeared'),
    earlier('r3', 'absent'),
    earlier('r0'),
  ];
  for (const [i, result] of recorded.entries())
    writeFileSync(join(results, `${i}-result.json`), JSON.stringify(result));
  writeFileSync(join(results, '9-result.json'), '{"testCaseId":"shop-1-TC-GAP-12","labe');

  const { results: cases } = await runNested('intermittent.spec.ts', {
    env: {
      NESTED_URL: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
      NESTED_OUTPUT: testInfo.outputPath('nested'),
      NESTED_RESULTS: results,
      QA_RUN_ID: 'r4',
    },
  });
  server.closeAllConnections();
  server.close();

  const of = (id: string) =>
    [...cases].find(([title]) => title.startsWith(`TC-GAP-${id} `))?.[1] as NestedResult;
  const note = (id: string) =>
    of(id).annotations.find(({ type }) => type === 'intermittent-gap')?.description ?? '';
  const linked = (id: string) => of(id).annotations.some(({ type }) => type === 'issue');

  expect(of('01')).toMatchObject({ verdict: 'expected', status: 'passed' });
  expect(note('01')).toContain('LOCAL-1 absent (limit 2, until 2999-12-31)');
  expect(linked('01'), 'an issue that did not appear explains nothing').toBe(false);

  for (const id of ['02', '05', '07']) {
    expect(of(id), id).toMatchObject({ verdict: 'expected', status: 'failed' });
    expect(note(id), id).toContain('LOCAL-1 appeared');
    expect(note(id), id).toContain('Seen in 1 of 1 execution(s), in 1 of 1 run(s)');
    expect(linked(id), id).toBe(true);
  }
  for (const id of ['03', '04', '06', '08', '11']) {
    expect(of(id), id).toMatchObject({ verdict: 'unexpected', status: 'failed' });
    expect(note(id), id).toContain('LOCAL-1 absent');
    expect(linked(id), id).toBe(false);
  }
  expect(of('11').errors[0]).toContain('Write guard: 1 write(s)');
  expect(of('09')).toMatchObject({ verdict: 'unexpected', status: 'timedOut' });

  expect(of('10').verdict).toBe('unexpected');
  expect(of('10').errors[0]).toContain('LOCAL-1 was accepted until 2020-01-31');
  expect(of('12')).toMatchObject({ verdict: 'unexpected', status: 'failed' });
  expect(of('12').errors[0]).toContain('LOCAL-1 appeared 3 times');
  expect(of('12').errors[1], 'the defect itself is still shown').toContain("getByText('Saved')");
  expect(note('12')).toContain('Seen in 3 of 4 execution(s), in 3 of 4 run(s)');
  expect(linked('12')).toBe(true);

  // What the next run counts, and test management reads.
  const written = readdirSync(results)
    .filter((name) => name.endsWith('-result.json') && !/^\d-/.test(name))
    .map((name) => JSON.parse(readFileSync(join(results, name), 'utf8')) as AllureResult);
  const recordOf = (id: string) => {
    const result = written.find(({ testCaseId }) => testCaseId === `shop-1-TC-GAP-${id}`);
    return {
      status: result?.status,
      label: result?.labels.find(({ name }) => name === 'intermittent_gap')?.value,
      issues: result?.links.filter(({ type }) => type === 'issue').map(({ name }) => name),
    };
  };
  expect(recordOf('01')).toEqual({ status: 'passed', label: 'LOCAL-1 absent', issues: [] });
  expect(recordOf('02')).toEqual({
    status: 'passed',
    label: 'LOCAL-1 appeared',
    issues: ['LOCAL-1'],
  });
  expect(recordOf('03')).toEqual({ status: 'failed', label: 'LOCAL-1 absent', issues: [] });

  expect(of('13').errors[0]).toContain('the signal fits every failure');
  expect(of('14').errors[0]).toContain('`until` is the last day it holds');
});
