import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  allowedWrites,
  isWrite,
  writeAllowed,
  writeListProblems,
  writeMode,
} from '../lib/write-policy.mjs';

const login = { method: 'POST', path: '/api/login', reason: 'signing in changes no data' };
const theme = { method: 'PUT', path: '/api/users/*/theme', reason: 'the case puts it back' };

test('only true allows everything, and an unknown value allows nothing', () => {
  assert.equal(writeMode(true), 'all');
  assert.equal(writeMode('declared'), 'declared');
  for (const value of [false, undefined, null, 'true', 1]) assert.equal(writeMode(value), 'none');
});

test('GET, HEAD and OPTIONS read, in any case; every other method writes', () => {
  for (const method of ['GET', 'head', 'OPTIONS']) assert.equal(isWrite(method), false, method);
  for (const method of ['POST', 'put', 'PATCH', 'DELETE', 'MKCOL'])
    assert.equal(isWrite(method), true, method);
});

test('the always list holds in every mode, the declared list only in its own', () => {
  const writes = { always: [login], declared: [theme] };
  assert.equal(allowedWrites('all', writes), null);
  assert.deepEqual(allowedWrites('none', writes), [login]);
  assert.deepEqual(allowedWrites('declared', writes), [login, theme]);
  assert.deepEqual(allowedWrites('none'), []);
});

test('an entry allows its method and its path, and nothing beside them', () => {
  const allows = (method, path) => writeAllowed([login, theme], method, path);
  assert.equal(allows('POST', '/api/login'), true);
  assert.equal(allows('post', '/api/login/'), true, 'the case of the method, a trailing slash');
  assert.equal(allows('PUT', '/api/users/42/theme'), true);
  assert.equal(allows('DELETE', '/api/login'), false);
  assert.equal(allows('POST', '/api/login/reset'), false);
  assert.equal(allows('POST', '/api'), false);
  assert.equal(allows('POST', '/API/login'), false);
  assert.equal(allows('PUT', '/api/users/42/43/theme'), false, '* is one segment');
  assert.equal(allows('PUT', '/api/users//theme'), false, '* is not an empty segment');
  assert.equal(writeAllowed([{ ...login, path: '/' }], 'POST', '/'), true);
  assert.equal(writeAllowed([{ ...login, path: '/' }], 'POST', '/x'), false);
});

test('a valid list, an empty one and none have no problems', () => {
  assert.deepEqual(writeListProblems(undefined), []);
  assert.deepEqual(writeListProblems({ always: [], declared: [login, theme] }), []);
  assert.deepEqual(writeListProblems({ always: [{ ...login, path: '/' }] }), []);
});

test('each problem of a list names its entry', () => {
  const problem = (entry) => writeListProblems({ declared: [{ ...theme, ...entry }] }).join('; ');
  for (const path of ['/*', '/*/*', '/**', '/*/'])
    assert.match(problem({ path }), /declared\[0\]\.path ".*" matches every path/, path);
  assert.match(problem({ path: '/api/**' }), /uses \* inside a segment/);
  assert.match(problem({ path: '/api/user-*' }), /uses \* inside a segment/);
  assert.match(problem({ path: 'https://x.test/a' }), /path must start with \//);
  assert.match(problem({ path: '/a?b=1' }), /without a query/);
  assert.match(problem({ method: '*' }), /method must be one method in capitals/);
  assert.match(problem({ method: 'put' }), /method must be one method in capitals/);
  assert.match(problem({ method: 'GET' }), /method is GET, which reads/);
  assert.match(problem({ reason: ' ' }), /reason must say why/);
  assert.match(problem({ host: 'x' }), /has "host"/);
  assert.match(writeListProblems({ never: [] }).join(), /writes has "never"/);
  assert.match(writeListProblems({ always: {} }).join(), /writes\.always must be a list/);
  assert.match(writeListProblems({ always: [null] }).join(), /always\[0\] must have a method/);
  assert.match(writeListProblems([login]).join(), /writes must be an object/);
});
