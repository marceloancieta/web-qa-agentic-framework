import assert from 'node:assert/strict';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import {
  attachmentsOf,
  buildReport,
  cleanRuns,
  listRuns,
  RUN_MARK,
  runsOf,
  statusLine,
} from '../run-results.mjs';

const T0 = Date.UTC(2027, 0, 1, 12);
const MINUTE = 60_000;

const result = (name, run, minute, over = {}) => ({
  file: `${name}-result.json`,
  status: 'passed',
  labels: run ? [{ name: 'run', value: run }] : [],
  start: T0 + minute * MINUTE,
  stop: T0 + minute * MINUTE + 1000,
  ...over,
});

/** A results folder with these results and files, and where its report goes. */
function folder(results, files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'run-results-'));
  const dir = join(root, 'allure-results');
  mkdirSync(dir);
  for (const { file, ...rest } of results) writeFileSync(join(dir, file), JSON.stringify(rest));
  for (const [name, writtenAt] of Object.entries(files)) {
    writeFileSync(join(dir, name), 'x');
    utimesSync(join(dir, name), writtenAt / 1000, writtenAt / 1000);
  }
  const lines = [];
  const log = (line) => lines.push(line);
  return {
    lines,
    names: () => readdirSync(dir).sort(),
    where: { results: dir, output: join(root, 'report'), out: { log, error: log } },
    remove: () => rmSync(root, { recursive: true, force: true }),
  };
}

const ids = (results) => runsOf(results).map(({ id, results: own }) => `${id} ${own.length}`);

test('a run is its label, however close, mixed or far apart its results are', () => {
  assert.deepEqual(
    ids([
      result('a', 'one', 0),
      result('b', 'two', 1),
      result('c', 'one', 2),
      result('d', 'one', 90),
    ]),
    ['two 1', 'one 3'],
  );
});

test('results without a label are told apart by idle time and named after their start', () => {
  assert.deepEqual(ids([result('a', null, 0), result('b', null, 5), result('c', null, 30)]), [
    'at-2027-01-01T12-30-00 1',
    'at-2027-01-01T12-00-00 2',
  ]);
  assert.deepEqual(ids([]), []);
});

test('the attachments of the steps are found, and the statuses are counted', () => {
  const steps = [{ steps: [{ attachments: [{ source: 'b-attachment.png' }] }] }];
  assert.deepEqual(attachmentsOf({ attachments: [{ source: 'a-attachment.zip' }], steps }), [
    'a-attachment.zip',
    'b-attachment.png',
  ]);
  assert.equal(
    statusLine([{ status: 'passed' }, { status: 'failed' }, { status: 'passed' }, {}]),
    'failed 1, passed 2, unknown 1',
  );
});

const naming = (file) => ({ attachments: [{ source: file }] });
const THREE = [
  result('old', 'one', 0, naming('old-attachment.png')),
  result('mid', 'two', 30, naming('shared-attachment.png')),
  result('new', 'three', 60, naming('shared-attachment.png')),
];
const FILES = {
  'old-attachment.png': T0,
  'shared-attachment.png': T0,
  'lost-attachment.zip': T0,
  'categories.json': T0,
};
const LATER = T0 + 120 * MINUTE;

test('the report is of the latest run, with its attachments and the shared files only', () => {
  const at = folder(THREE, FILES);
  const calls = [];
  const run = (args) => {
    calls.push([args, readdirSync(args[1]).sort()]);
    return 0;
  };
  try {
    assert.equal(buildReport({ ...at.where, run }), 0);
    const [args, given] = calls[0];
    assert.deepEqual(args.slice(2), ['--output', at.where.output, '--clean']);
    assert.deepEqual(given, ['categories.json', 'new-result.json', 'shared-attachment.png']);
    assert.match(at.lines[0], /shows run three {2}2027-01-01 13:00 UTC {2}1 result\(s\): passed 1/);
    assert.match(at.lines[1], /2 other run\(s\) kept/);
    assert.ok(!existsSync(args[1]), 'the copy is removed');

    assert.equal(buildReport({ ...at.where, run, asked: 'one' }), 0);
    assert.deepEqual(calls[1][1], ['categories.json', 'old-attachment.png', 'old-result.json']);
    assert.equal(buildReport({ ...at.where, run, all: true }), 0);
    assert.equal(calls[2][0][1], at.where.results);
    assert.equal(buildReport({ ...at.where, run, asked: 'none' }), 1);
    assert.equal(calls.length, 3);
    assert.equal(buildReport({ ...at.where, run: () => 1 }), 1);
  } finally {
    at.remove();
  }
});

test('an empty folder is said, not reported as a run', () => {
  const at = folder([]);
  try {
    assert.equal(buildReport({ ...at.where, run: () => assert.fail('no report') }), 1);
    assert.match(at.lines[0], /holds no result/);
    assert.equal(cleanRuns({ ...at.where, write: true, now: LATER }), 0);
  } finally {
    at.remove();
  }
});

test('without --write nothing is removed, and the output says what would be', () => {
  const at = folder(THREE, FILES);
  try {
    const before = at.names();
    cleanRuns({ ...at.where, keep: 1, now: LATER });
    assert.deepEqual(at.names(), before);
    assert.match(at.lines.at(-1), /would remove 2 run\(s\), 4 file\(s\)/);
  } finally {
    at.remove();
  }
});

test('older runs go with what only they name; the latest keeps what it shares', () => {
  const at = folder(THREE, FILES);
  try {
    cleanRuns({ ...at.where, keep: 1, write: true, now: LATER });
    assert.deepEqual(at.names(), ['categories.json', 'new-result.json', 'shared-attachment.png']);
    listRuns(at.where);
    assert.match(at.lines.at(-2), /^three .*\(latest\)$/);
  } finally {
    at.remove();
  }
});

test('the latest run stays even with keep 0, and one still writing stays too', () => {
  const at = folder(THREE, { 'busy-attachment.png': T0 + 34 * MINUTE });
  try {
    // At 12:35 the second run wrote its last result five minutes ago.
    cleanRuns({ ...at.where, keep: 0, write: true, now: T0 + 35 * MINUTE });
    assert.deepEqual(at.names(), ['busy-attachment.png', 'mid-result.json', 'new-result.json']);
  } finally {
    at.remove();
  }
});

test('the built report goes only when it shows a removed run', () => {
  for (const [shown, stays] of [
    ['one', false],
    ['three', true],
    [null, true],
  ]) {
    const at = folder(THREE);
    try {
      mkdirSync(at.where.output);
      writeFileSync(join(at.where.output, RUN_MARK), JSON.stringify({ run: shown }));
      cleanRuns({ ...at.where, keep: 1, write: true, now: LATER });
      assert.equal(existsSync(at.where.output), stays, String(shown));
    } finally {
      at.remove();
    }
  }
});
