// The check of a new project (FUT-21): what it runs, in which folder, and that any step that fails,
// or a project that did not stay as committed, fails it.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { join } from 'node:path';
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { checkProject, reportProblem } from '../../../scripts/create-check.mjs';

const ok = { status: 0, signal: null, stdout: '' };

/** Check a project with fake commands; `answers` maps the start of a command to its result. */
function check(answers = {}) {
  const calls = [];
  const run = (command, args, cwd) => {
    const line = [command, ...args].join(' ');
    calls.push({ line, cwd });
    return Object.entries(answers).find(([start]) => line.startsWith(start))?.[1] ?? ok;
  };
  const configure = (project) => calls.push({ line: 'configure', cwd: project });
  const readBack = () => answers.readBack ?? null;
  const options = { dir: 'work', tarball: 'create-web-qa-1.2.3.tgz', run, configure, readBack };
  return { calls, ...checkProject(options) };
}

test('the project comes from the packed file, is committed, installed without scripts and gated', () => {
  const { code, calls } = check();
  assert.equal(code, 0);
  const project = join('work', 'project');
  assert.match(calls[0].line, /^npm install --ignore-scripts .*\.\/create-web-qa-1\.2\.3\.tgz$/);
  assert.equal(calls[0].cwd, 'work');
  const at = (start) => calls.findIndex(({ line }) => line.startsWith(start));
  assert.match(calls[at('git -c')].line, / commit /);
  assert.ok(at('git -c') < at('npm ci --ignore-scripts'));
  assert.ok(at('npm ci --ignore-scripts') < at('npm run gates'));
  for (const start of ['git init', 'npm ci', 'npm run gates', 'git status'])
    assert.equal(calls[at(start)].cwd, project, start);
});

test('a step that fails stops the check and is named', () => {
  for (const start of ['npm install', 'node', 'git init', 'npm ci', 'npm run gates']) {
    const { code, lines, calls } = check({ [start]: { ...ok, status: 1 } });
    assert.equal(code, 1, start);
    assert.ok(lines[0].startsWith(start), lines[0]);
    assert.match(lines[0], /\(exit 1\)\.$/);
    assert.ok(calls.at(-1).line.startsWith(start), 'nothing runs after it');
  }
  assert.equal(check({ 'npm run gates': { status: null, signal: 'SIGKILL' } }).code, 1);
});

test('a project the install or the gates changed fails the check', () => {
  const { code, lines } = check({ 'git status': { ...ok, stdout: ' M package-lock.json\n' } });
  assert.equal(code, 1);
  assert.match(lines[0], /changed the project: M package-lock\.json$/);
});

test('a pack of its own is added after the first gates, and gated in turn', () => {
  const { code, calls } = check();
  assert.equal(code, 0);
  const lines = calls.map(({ line }) => line);
  const scaffold = lines.findIndex((line) => line.startsWith('npm run scaffold:app'));
  assert.ok(lines.indexOf('npm run gates') < scaffold);
  assert.ok(scaffold < lines.indexOf('configure'));
  assert.ok(lines.indexOf('configure') < lines.lastIndexOf('npm run gates'));
  const failed = check({ 'npm run scaffold:app': { ...ok, status: 1 } });
  assert.equal(failed.code, 1);
  assert.ok(failed.calls.at(-1).line.startsWith('npm run scaffold:app'));
});

test('the pack runs, publishes and reports on its application, which is always stopped', () => {
  const { code, calls } = check();
  assert.equal(code, 0);
  const lines = calls.map(({ line }) => line);
  const own = lines.slice(lines.indexOf('configure') + 1).filter((line) => line.startsWith('npm'));
  assert.deepEqual(own, [
    'npm run app:up -- --pack our-shop',
    'npm run app:map -- --pack our-shop --write',
    'npm run gates',
    'npm run ci:pack -- --pack our-shop --lane a11y',
    'npm run ci:pack -- --pack our-shop',
    'npm run tm:publish',
    'npm run tm:report',
    'npm run app:down -- --pack our-shop',
  ]);
  for (const answers of [
    { 'npm run ci:pack': { ...ok, status: 1 } },
    { 'npm run tm:report': { ...ok, status: 3 } },
    { readBack: 'the reported run was left open.' },
  ]) {
    const failed = check(answers);
    assert.equal(failed.code, 1);
    assert.match(failed.lines[0], /^with a pack of its own: /);
    assert.equal(failed.calls.at(-1).line, 'npm run app:down -- --pack our-shop');
  }
});

test('the store is read back: every case defined, one closed run, every case passed', () => {
  const ids = ['TC-PRODUCTS-01', 'TC-PRODUCTS-02', 'TC-PRODUCTS-03'];
  const under = (list, value) =>
    Object.fromEntries(list.map((id) => [`our-shop-0.0.0-${id}`, value]));
  const passed = { closedAt: 'now', results: under(ids, { status: 'passed' }) };
  const problem = (defined, runs) => {
    const project = mkdtempSync(join(tmpdir(), 'store-'));
    const store = join(project, 'reports', 'tm', 'local');
    mkdirSync(join(store, 'runs'), { recursive: true });
    writeFileSync(join(store, 'cases.json'), JSON.stringify(under(defined, {})));
    runs.forEach((run, index) =>
      writeFileSync(join(store, 'runs', `run-${index}.json`), JSON.stringify(run)),
    );
    return reportProblem(project);
  };
  assert.equal(problem(ids, [passed]), null);
  assert.match(problem(ids.slice(1), [passed]), /no definition of TC-PRODUCTS-01/);
  assert.match(problem(ids, []), /0 runs/);
  assert.match(problem(ids, [{ ...passed, closedAt: null }]), /left open/);
  const failed = { ...passed.results, 'our-shop-0.0.0-TC-PRODUCTS-02': { status: 'failed' } };
  assert.match(problem(ids, [{ ...passed, results: failed }]), /no pass of TC-PRODUCTS-02/);
});
