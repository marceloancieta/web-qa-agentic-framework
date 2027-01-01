import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  UNTRUSTED_HEADERS,
  untrustedHeaderProblems,
  untrustedHeaders,
} from '../lib/untrusted-headers.mjs';

test('every header of the core has a name, a value and a source', () => {
  for (const header of untrustedHeaders())
    for (const key of ['group', 'name', 'value', 'source'])
      assert.ok(header[key], `${header.name}.${key}`);
  assert.ok(untrustedHeaders().some(({ source }) => source.includes('CVE-2025-29927')));
});

test('a pack turns groups off and adds its own', () => {
  const own = { name: 'X-Shop-Role', value: 'admin', source: 'the support console' };
  const sent = untrustedHeaders({ off: ['framework'], add: [own] });
  assert.ok(!sent.some(({ group }) => group === 'framework'));
  assert.deepEqual(sent.at(-1), { group: 'pack', rewrites: false, ...own });
  const none = untrustedHeaders({ off: Object.keys(UNTRUSTED_HEADERS) });
  assert.deepEqual(none, []);
});

test('a mistake in the pack is named with its place', () => {
  assert.deepEqual(untrustedHeaderProblems(undefined), []);
  const problems = (settings) => untrustedHeaderProblems(settings).join('\n');
  assert.match(problems([]), /must be an object/);
  assert.match(problems({ of: [] }), /has "of"/);
  assert.match(problems({ off: 'framework' }), /must be lists/);
  assert.match(problems({ off: ['proxy'] }), /"proxy", which is not one of forwarded-address/);
  assert.match(problems({ add: [{ name: 'a b', value: '1', source: 's' }] }), /not a header/);
  assert.match(
    problems({ add: [{ name: 'X-A', value: '', source: '' }] }),
    /no value\n.*no source/,
  );
});
