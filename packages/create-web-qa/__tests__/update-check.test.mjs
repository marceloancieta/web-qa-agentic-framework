// The check of an update (CI-17): which release it starts from, and that it follows the guide.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { REPO_ROOT } from '../../../scripts/lib/cli.mjs';
import { checkUpdate, releasesFrom } from '../../../scripts/update-check.mjs';

const ok = { status: 0, signal: null, stdout: '' };

function check(answers = {}, has = () => true) {
  const calls = [];
  const run = (command, args) => {
    const line = [command, ...args].join(' ');
    calls.push(line);
    return Object.entries(answers).find(([start]) => line.startsWith(start))?.[1] ?? ok;
  };
  const releases = { last: 'v0.4.0', next: 'v0.5.0', examples: ['blog'] };
  return {
    calls,
    ...checkUpdate({ dir: 'work', upstream: 'copy', ...releases, run, has, write: () => {} }),
  };
}

test('it starts from the last release, by number, and passes over other tags', () => {
  assert.deepEqual(releasesFrom(['v0.9.0', 'v0.10.1', 'v0.10.0', 'v1-old', 'w9', '']), {
    last: 'v0.10.1',
    next: 'v0.11.0',
  });
  assert.throws(() => releasesFrom(['main']), /no release tag/);
});

test('it takes the updater, then the release, and runs the gates last', () => {
  const { code, calls } = check();
  assert.equal(code, 0);
  const at = (part) => calls.findIndex((line) => line.includes(part));
  assert.ok(calls[0].endsWith('create-web-qa@0.4.0'));
  assert.ok(at('checkout FETCH_HEAD') < at('framework:update'));
  assert.match(calls[at('framework:update')], /--repository copy --to v0\.5\.0 --write$/);
  assert.equal(calls.at(-1), 'npm run gates');
});

test('only a project of v0.4.0 takes the examples again and removes what it should not hold', () => {
  const later = [];
  const run = (command, args) => (later.push([command, ...args].join(' ')), ok);
  checkUpdate({ dir: 'w', upstream: 'c', last: 'v0.5.0', next: 'v0.6.0', run, has: () => true });
  assert.ok(!later.some((line) => line.startsWith('git rm') || line.includes('examples:remove')));
  assert.ok(check().calls.includes('npm run examples:remove -- --write'));
});

test('a later project updates itself: no commit comes before the update, where it would be empty', () => {
  const calls = [];
  const run = (command, args) => (calls.push([command, ...args].join(' ')), ok);
  checkUpdate({ dir: 'w', upstream: 'c', last: 'v0.5.0', next: 'v0.6.0', run, has: () => true });
  const update = calls.findIndex((line) => line.includes('framework:update'));
  assert.equal(calls.slice(0, update).filter((line) => line.includes(' commit ')).length, 1);
  assert.ok(!calls.some((line) => line.includes('FETCH_HEAD')));
});

test('a conflict, a failed step or a missing record fails it', () => {
  const failed = check({ 'npm run framework:update': { ...ok, status: 1 } });
  assert.equal(failed.code, 1);
  assert.match(failed.calls.at(-1), /framework:update/);
  assert.match(check({}, () => false).lines[0], /no record/);
});

test('the guide takes and removes the same files', () => {
  const guide = readFileSync(join(REPO_ROOT, 'docs', 'guides', 'adopting.md'), 'utf8');
  const listed = (text) =>
    [...text.matchAll(/^git (?:checkout FETCH_HEAD|rm -r(?: -q)?) -- ((?:.*\\\n)*.*)$/gm)].map(
      ([, files]) => files.replaceAll("'", '').split(/[\s\\]+/),
    );
  const [updater, leftovers, gone, examples] = listed(check().calls.join('\n'));
  assert.deepEqual(gone, ['apps/blog/', '.claude/skills/blog-ui/']);
  assert.deepEqual(gone, examples, 'each example is taken again whole');
  // The guide names no example: a project without them would find their names in it.
  assert.deepEqual(listed(guide), [updater, leftovers]);
});
