import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT } from '../lib/cli.mjs';
import { isSlow, manifestPatternErrors, patternProblems } from '../lib/evidence-pattern-check.mjs';
import { patternShapeProblems } from '../lib/evidence-patterns.mjs';

const problemsOf = (pattern, extra = {}) =>
  patternProblems([{ name: 'sample', pattern, ...extra }]);

/** The examples of the guide, which a pack copies: they have to pass, and to match. */
function guideExamples() {
  const guide = readFileSync(join(REPO_ROOT, 'docs', 'guides', 'adding-an-app-pack.md'), 'utf8');
  const block = /```json\s+(\{\s*"evidence_patterns"[\s\S]*?)```/.exec(guide)?.[1];
  assert.ok(block, 'the guide shows evidence_patterns in a json block');
  return JSON.parse(block).evidence_patterns;
}

test('no pattern is no problem: the core brings none of its own', () => {
  assert.deepEqual(patternProblems(undefined), []);
  assert.deepEqual(patternProblems([]), []);
});

test('the examples of the guide are accepted, and each matches what it is for', () => {
  const examples = guideExamples();
  assert.deepEqual(patternProblems(examples), []);
  const samples = {
    email: ['ana.lopez', 'mail.example'].join('@'),
    'identity-document': '12.345.678-Q',
    'account-number': 'ZZ00 1234 5678 9012 3456',
    telephone: '+00 123 456 789',
  };
  assert.deepEqual(examples.map(({ name }) => name).sort(), Object.keys(samples).sort());
  for (const { name, pattern, flags } of examples) {
    const found = new RegExp(pattern, flags).exec(`before ${samples[name]} after`);
    assert.equal(found?.[0], samples[name], name);
  }
});

test('a pattern that matches the empty text is refused', () => {
  for (const pattern of ['\\d*', 'a?', '(?:x|)', '\\b'])
    assert.match(problemsOf(pattern).join(), /matches the empty text/, pattern);
  assert.deepEqual(problemsOf('\\d{9}'), []);
});

test('a pattern that matches the ordinary words of a page is refused, and says which', () => {
  assert.match(problemsOf('\\w+').join(), /matches "Orders" on a page with no personal data/);
  assert.match(problemsOf('[A-Z][a-z]+ [a-z]+').join(), /would blank ordinary text/);
  assert.match(problemsOf('\\d{4}-\\d{2}-\\d{2}').join(), /"2026-12-29"/);
  assert.match(problemsOf('sign out', { flags: 'i' }).join(), /"Sign out"/);
  assert.deepEqual(problemsOf('sign out'), [], 'without the flag it matches nothing there');
});

test('a pattern whose time explodes is refused; long but safe ones are not', () => {
  for (const pattern of ['(\\d+-?)+x', '(a+)+$', '(?:[a-z]+\\.?)+@', '(?:\\d| \\d|\\d )+x'])
    assert.match(problemsOf(pattern).join(), /takes too long/, pattern);
  for (const pattern of ['\\b\\d{4}(?: ?\\d{4}){3}\\b', '[\\w.+-]+@[\\w-]+\\.[a-z]{2,}'])
    assert.deepEqual(problemsOf(pattern), [], pattern);
});

test('a reading a busy machine holds past the limit is tried again; one that never ends is slow', () => {
  let readings = 0;
  const heldTwice = () => (readings += 1) > 2;
  assert.equal(isSlow({ pattern: '\\d{9}' }, heldTwice), false);
  assert.equal(
    isSlow({ pattern: '\\d{9}' }, () => false),
    true,
  );
});

test('how a pattern is written is checked, every problem at once', () => {
  assert.deepEqual(patternShapeProblems('x'), [
    'evidence_patterns must be a list of { name, pattern }',
  ]);
  const problems = patternShapeProblems([
    { name: 'Phone', pattern: '\\d{9}' },
    { name: 'a', pattern: '(' },
    { name: 'a', pattern: 'x', flags: 'g' },
    { name: 'b', pattern: '' },
    { name: 'c', pattern: 'x', mask: 'y' },
    null,
  ]);
  assert.equal(problems.length, 7, problems.join('\n'));
  assert.match(problems[0], /\[0\]\.name must match/);
  assert.match(problems[1], /\[1\]\.pattern is not a regular expression/);
  assert.match(problems[2], /"a" is used twice/);
  assert.match(problems[3], /flags may only hold/);
  assert.match(problems[4], /\[3\]\.pattern must be/);
  assert.match(problems[5], /unknown key: mask/);
  assert.match(problems[6], /\[5\] must be/);
});

test('every pack is checked, and a problem names its file', () => {
  const root = mkdtempSync(join(tmpdir(), 'evidence-patterns-'));
  assert.deepEqual(manifestPatternErrors(root), []);
  const pack = (name, text) => {
    mkdirSync(join(root, 'apps', name), { recursive: true });
    if (text) writeFileSync(join(root, 'apps', name, 'app.json'), text);
  };
  pack('good', JSON.stringify({ evidence_patterns: [{ name: 'id', pattern: '\\d{9}' }] }));
  pack('none', JSON.stringify({}));
  pack('notes');
  pack('wide', JSON.stringify({ evidence_patterns: [{ name: 'id', pattern: '.+' }] }));
  pack('broken', '{');
  const errors = manifestPatternErrors(root);
  assert.equal(errors.length, 2, errors.join('\n'));
  assert.match(errors[0], /^apps\/broken\/app\.json cannot be read/);
  assert.match(errors[1], /^apps\/wide\/app\.json: evidence_patterns\[0\] \(id\) matches/);
  assert.deepEqual(manifestPatternErrors(REPO_ROOT), []);
});
