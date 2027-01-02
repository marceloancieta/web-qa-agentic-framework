import assert from 'node:assert/strict';
import test from 'node:test';
import {
  countAppearances,
  gapsOfRun,
  INTERMITTENT_ANNOTATION,
  INTERMITTENT_LABEL,
  INTERMITTENT_OVER,
  intermittentNote,
  isExpired,
  readNote,
  termProblems,
} from '../lib/intermittent-gaps.mjs';
import { evaluate } from '../quality-gate.mjs';
import { classify } from '../triage.mjs';

test('the terms need a real last day and a limit of at least one', () => {
  assert.deepEqual(termProblems({ until: '2027-03-31', limit: 1 }), []);
  assert.equal(termProblems({ until: '2027-02-30', limit: 1 }).length, 1);
  for (const limit of [0, -1, 1.5, '3', undefined])
    assert.equal(termProblems({ until: '2027-03-31', limit }).length, 1, String(limit));
  assert.equal(termProblems().length, 2);
});

test('the last day still holds, and the next one does not', () => {
  assert.equal(isExpired('2027-03-31', '2027-03-31'), false);
  assert.equal(isExpired('2027-03-31', '2027-04-01'), true);
});

const execution = (run, value, testCaseId = 'shop-1-TC-A-01') => ({
  testCaseId,
  labels: [
    ...(run ? [{ name: 'run', value: run }] : []),
    ...(value ? [{ name: INTERMITTENT_LABEL, value }] : []),
  ],
});

test('appearances are counted per execution and per run, of this case and this key alone', () => {
  const results = [
    execution('r1', 'BUG-1 appeared'),
    execution('r1', 'BUG-1 appeared'),
    execution('r2', 'BUG-1 absent'),
    execution('r2', 'BUG-12 appeared'),
    execution('r3'),
    execution('r3', 'BUG-1 appeared', 'shop-1-TC-A-011'),
  ];
  const of = { identity: 'shop-1-TC-A-01', key: 'BUG-1' };
  assert.deepEqual(countAppearances(results, of), {
    appearances: 2,
    executions: 3,
    runsWith: 1,
    runs: 2,
  });
  const current = { run: 'r4', appeared: true };
  assert.deepEqual(countAppearances(results, { ...of, current }), {
    appearances: 3,
    executions: 4,
    runsWith: 2,
    runs: 3,
  });
});

const note = (appeared, limit = 1) => ({
  type: INTERMITTENT_ANNOTATION,
  description: intermittentNote({
    key: '#7',
    why: 'the list (of rows) comes late',
    appeared,
    until: '2027-03-31',
    limit,
    count: { appearances: 1, executions: 2, runsWith: 1, runs: 1 },
  }),
});

test('a note is read back as it was written, and other text is not one', () => {
  assert.deepEqual(readNote(note(true).description), {
    key: '#7',
    appeared: true,
    limit: 1,
    until: '2027-03-31',
  });
  assert.equal(readNote('#7 appeared'), null);
  assert.equal(readNote(undefined), null);
});

test('a run is over the limit when its executions together are', () => {
  const entries = [note(true), note(true), note(false)].map((annotation) => ({
    id: 'TC-A-01',
    annotations: [annotation, { type: 'issue', description: '#7' }],
  }));
  const [gap, ...rest] = gapsOfRun(entries);
  assert.equal(rest.length, 0);
  assert.deepEqual([gap.appearances, gap.executions, gap.over], [2, 3, true]);
  assert.equal(gapsOfRun(entries.slice(1))[0].over, false, 'at the limit it is accepted');
});

const reportOf = (...annotations) => ({
  suites: [
    {
      title: 'menu.spec.ts',
      specs: annotations.map((annotation) => ({
        title: 'TC-A-01 opens',
        tests: [
          { projectName: 'shop', status: 'expected', annotations: [annotation], results: [{}] },
        ],
      })),
    },
  ],
});

test('the quality gate says how often the defect appeared, and fails past the limit', () => {
  const gate = { pass_rate: { fail_below_pct: 100 } };
  const of = (report) =>
    evaluate(report, gate).checks.find(({ name }) => name === 'intermittent_gaps');
  const fine = of(reportOf(note(true), note(false)));
  assert.equal(fine.verdict, 'PASS');
  assert.match(fine.detail, /^TC-A-01 #7: appeared in 1 of 2 execution\(s\), limit 1, until 2027/);
  assert.equal(of(reportOf(note(true), note(true))).verdict, 'FAIL');
  assert.equal(of(reportOf({ type: 'issue', description: '#7' })), undefined, 'none armed');
});

test('a defect past its terms is a candidate for a new decision, whatever else the case says', () => {
  const messages = [
    `Error: ${INTERMITTENT_OVER}#7 appeared 4 times`,
    'locator.click: Timeout 5000ms exceeded',
  ];
  const { category, rule } = classify({
    project: 'shop-desktop-chromium',
    status: 'unexpected',
    expectedStatus: 'passed',
    annotations: [],
    results: [{ status: 'failed', errors: messages.map((message) => ({ message })) }],
  });
  assert.deepEqual([category, rule], ['defect-candidate', 'intermittent-gap-over']);
});
