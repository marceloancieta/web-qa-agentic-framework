// The runner of the gates (GATE-35): every step runs whatever failed before it, the failures are
// listed at the end, and the push is still refused.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { copyFileSync, cpSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { REPO_ROOT } from '../lib/cli.mjs';
import { gitEnv, plainHooks } from '../lib/git.mjs';
import { expandSteps, NEEDS, runSteps, scriptOf, stepsOf, summary } from '../run-steps.mjs';

const quiet = { log: () => {} };
const exit = (status) => ({ status, signal: null });

/** Run `steps` with the results of `outcomes` (exit 0 when unnamed): what ran, and the results. */
function rehearse(steps, outcomes, needs = {}) {
  const ran = [];
  const run = (step) => {
    ran.push(step);
    return outcomes[step] ?? exit(0);
  };
  return { ran, results: runSteps(steps, { run, needs, out: quiet }) };
}

test('a failure in the first, a middle or the last step hides no other step', () => {
  const steps = ['a', 'b', 'c'];
  for (const failing of steps) {
    const { ran, results } = rehearse(steps, { [failing]: exit(1) });
    assert.deepEqual(ran, steps, `${failing} failed`);
    assert.deepEqual(
      results.filter(({ outcome }) => outcome === 'failed').map(({ step }) => step),
      [failing],
    );
    assert.deepEqual(summary(results), [
      'run-steps: 2 of 3 steps passed, 1 failed.',
      `  FAILED   ${failing} (exit 1)`,
    ]);
  }
  assert.deepEqual(summary(rehearse(steps, {}).results), ['run-steps: 3 of 3 steps passed.']);
});

test('a step that was killed or could not start is a failure', () => {
  const { results } = rehearse(['a', 'b', 'c'], {
    a: { status: null, signal: 'SIGTERM' },
    b: { status: null, signal: null, error: new Error('ENOENT') },
  });
  assert.deepEqual(
    results.map(({ outcome }) => outcome),
    ['failed', 'failed', 'passed'],
  );
});

test('a step whose earlier one failed or was skipped is skipped, never passed', () => {
  const needs = { b: 'a', c: 'b' };
  const { ran, results } = rehearse(['a', 'b', 'c', 'd'], { a: exit(1) }, needs);
  assert.deepEqual(ran, ['a', 'd']);
  assert.deepEqual(summary(results), [
    'run-steps: 1 of 4 steps passed, 1 failed, 2 skipped.',
    '  FAILED   a (exit 1)',
    '  SKIPPED  b (needs a)',
    '  SKIPPED  c (needs b)',
  ]);
  // Look-alikes: the earlier step passed, or is not in the list at all.
  assert.deepEqual(rehearse(['a', 'b'], {}, needs).ran, ['a', 'b']);
  assert.deepEqual(rehearse(['b'], {}, needs).ran, ['b']);
});

test('the gates run each needed step before the one that needs it', () => {
  const { scripts } = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
  const gates = expandSteps(stepsOf(scripts.gates), scripts).map(scriptOf);
  for (const [step, needed] of Object.entries(NEEDS)) {
    assert.ok(gates.includes(needed), needed);
    assert.ok(gates.indexOf(needed) < gates.indexOf(step), `${needed} before ${step}`);
  }
});

test('a list is read with its quoted steps, and a list inside it is replaced by its steps', () => {
  assert.equal(stepsOf('eslint .'), null);
  const scripts = {
    all: 'node scripts/run-steps.mjs lint inner "check -- --offline"',
    inner: 'node scripts/run-steps.mjs x y',
    lint: 'eslint .',
    check: 'c',
    x: 'x',
    y: 'y',
  };
  assert.deepEqual(stepsOf(scripts.all), ['lint', 'inner', 'check -- --offline']);
  assert.deepEqual(expandSteps(['all'], scripts), ['lint', 'x', 'y', 'check -- --offline']);
  assert.throws(() => expandSteps(['lint', 'nope'], scripts), /no npm script named nope/);
  assert.throws(() => expandSteps(['lint; rm x'], scripts), /not an npm script/);
  assert.throws(() => expandSteps([], scripts), /no step/);
});

/** A project whose gates are `a`, `b` and `c`, each ending with the exit code given for it. */
function project(codes) {
  const dir = mkdtempSync(join(tmpdir(), 'run-steps-'));
  mkdirSync(join(dir, 'scripts', 'lib'), { recursive: true });
  copyFileSync(join(REPO_ROOT, 'scripts', 'run-steps.mjs'), join(dir, 'scripts', 'run-steps.mjs'));
  copyFileSync(
    join(REPO_ROOT, 'scripts', 'lib', 'spawn.mjs'),
    join(dir, 'scripts', 'lib', 'spawn.mjs'),
  );
  const steps = Object.fromEntries(
    Object.entries(codes).map(([name, code]) => [name, `node -e "process.exit(${code})"`]),
  );
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ scripts: { ...steps, gates: 'node scripts/run-steps.mjs a b c' } }),
  );
  return dir;
}

test('npm run gates: every step runs, and the exit code is 1 when any failed', () => {
  const gates = (codes) =>
    spawnSync('npm run gates', { cwd: project(codes), encoding: 'utf8', shell: true });
  const red = gates({ a: 3, b: 0, c: 1 });
  assert.equal(red.status, 1);
  assert.match(red.stdout, /run-steps: b\n/);
  assert.match(red.stderr, /1 of 3 steps passed, 2 failed\.\n {2}FAILED {3}a .*\n {2}FAILED {3}c /);
  const green = gates({ a: 0, b: 0, c: 0 });
  assert.equal(green.status, 0);
  assert.match(green.stdout, /3 of 3 steps passed/);
});

test('the pre-push hook refuses the push when a step failed, and lets a green one through', () => {
  const git = (dir, ...args) =>
    spawnSync('git', ['-c', 'user.name=T', '-c', 'user.email=t@example.invalid', ...args], {
      cwd: dir,
      env: { ...gitEnv(), QA_NO_GATES: '' },
      encoding: 'utf8',
    });
  const push = (codes) => {
    const dir = project(codes);
    const remote = mkdtempSync(join(tmpdir(), 'run-steps-remote-'));
    git(remote, 'init', '-q', '--bare');
    git(dir, 'init', '-q', '--initial-branch=main');
    git(dir, 'add', '-A');
    git(dir, 'commit', '-qm', 'initial');
    cpSync(join(REPO_ROOT, '.githooks', 'pre-push'), join(dir, '.git', 'hooks', 'pre-push'));
    const run = git(dir, 'push', remote, 'main');
    return { status: run.status, refs: git(remote, 'for-each-ref').stdout };
  };
  const refused = push({ a: 0, b: 1, c: 0 });
  assert.notEqual(refused.status, 0);
  assert.equal(refused.refs, '');
  const sent = push({ a: 0, b: 0, c: 0 });
  assert.equal(sent.status, 0);
  assert.match(sent.refs, /refs\/heads\/main/);
});

test('the git hooks are committed as executable, or git passes over them on Linux and macOS', () => {
  assert.deepEqual(
    plainHooks(REPO_ROOT),
    [],
    'run `git add --chmod=+x .githooks` and commit it, or a clone on Linux or macOS runs no hook',
  );
});

test('a hook recorded without the executable bit is named; an executable one and another file are not', () => {
  const dir = mkdtempSync(join(tmpdir(), 'plain-hooks-'));
  const git = (...args) => spawnSync('git', args, { cwd: dir, env: gitEnv(), encoding: 'utf8' });
  mkdirSync(join(dir, '.githooks'));
  for (const file of ['.githooks/pre-commit', '.githooks/pre-push', 'notes.txt'])
    writeFileSync(join(dir, file), '#!/bin/sh\n');
  git('init', '-q');
  git('add', '-A');
  git('add', '--chmod=-x', '.githooks', 'notes.txt');
  git('add', '--chmod=+x', '.githooks/pre-commit');
  assert.deepEqual(plainHooks(dir), ['.githooks/pre-push']);
  git('add', '--chmod=+x', '.githooks');
  assert.deepEqual(plainHooks(dir), []);
});
