// GATE-17: the triage rules measured on a report a real Playwright run wrote, against answers the
// triage never reads.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join } from 'node:path';
import {
  CORPUS,
  measure,
  normalizeReport,
  NOT_LISTED,
  readJson,
  reportCaseIds,
} from '../triage-corpus.mjs';
import { CATEGORIES } from '../triage.mjs';

const report = readJson(join(CORPUS, 'report.json'));
const expected = readJson(join(CORPUS, 'expected.json'));

test('the triage classifies every case of the corpus as expected', () => {
  const result = measure(report, expected);
  const misses = result.cases.filter((c) => !c.ok).map((c) => `${c.id}: ${c.actual}`);
  assert.deepEqual(misses, [], `rules ${result.right}/${result.total}`);
  assert.equal(result.rate, 100);
});

test('the corpus report was written by the Playwright the repository runs', () => {
  const installed = createRequire(import.meta.url)('@playwright/test/package.json').version;
  assert.equal(
    report.config.version,
    installed,
    'a Playwright upgrade can change what a report says: run npm run triage:corpus -- --write',
  );
});

test('every case of the report has an expected answer, and every answer a case', () => {
  assert.deepEqual(reportCaseIds(report), Object.keys(expected).sort());
});

test('the corpus holds each category of the triage, and look-alikes it must not list', () => {
  const categories = new Set(Object.values(expected).map((answer) => answer.split('/')[0]));
  for (const category of CATEGORIES) assert.ok(categories.has(category), category);
  assert.ok(categories.has(NOT_LISTED));
});

test('the triage never reads the expected answers', () => {
  const source = readFileSync(join(import.meta.dirname, '..', 'triage.mjs'), 'utf8');
  assert.doesNotMatch(source, /expected\.json/);
});

test('a wrong classification lowers the rate and names the case', () => {
  const wrong = { ...expected, 'TC-CORPUS-13': 'undetermined/no-rule' };
  const result = measure(report, wrong);
  assert.equal(result.right, result.total - 1);
  assert.deepEqual(
    result.cases.filter((c) => !c.ok).map((c) => [c.id, c.actual]),
    [['TC-CORPUS-13', 'defect-candidate/assertion-failed']],
  );
});

test('the normalized report keeps no path of the machine that ran it', () => {
  const root = 'C:\\work\\suite';
  const out = 'C:\\Temp\\run-1';
  const raw = {
    config: { version: '1.0.0', rootDir: root },
    suites: [
      {
        title: 'a.spec.ts',
        file: 'a.spec.ts',
        specs: [
          {
            title: 'TC-X-01 a case',
            file: 'apps/demo/specs/a.spec.ts',
            tags: [],
            tests: [
              {
                projectName: 'demo',
                status: 'unexpected',
                expectedStatus: 'passed',
                annotations: [{ type: 'issue', description: 'LOCAL-1', location: { file: root } }],
                results: [
                  {
                    status: 'failed',
                    retry: 0,
                    duration: 12,
                    startTime: '2026-01-01T00:00:00Z',
                    stdout: [{ text: 'secret' }],
                    errors: [
                      {
                        message: `Error at ${root}\\apps\\demo\\specs\\a.spec.ts:3`,
                        location: {
                          file: `${root}\\apps\\demo\\specs\\a.spec.ts`,
                          line: 3,
                          column: 1,
                        },
                      },
                    ],
                    attachments: [
                      {
                        name: 'trace',
                        contentType: 'application/zip',
                        path: `${out}\\results\\t.zip`,
                      },
                      { name: 'Allure Metadata (metadata)', contentType: 'x', body: 'AA==' },
                      { name: 'axe /', contentType: 'application/json', body: 'e30=' },
                    ],
                  },
                ],
              },
            ],
          },
        ],
      },
    ],
  };
  const normalized = normalizeReport(raw, root, out);
  const text = JSON.stringify(normalized);
  assert.doesNotMatch(text, /work|Temp|secret|startTime|duration|Allure/);
  const result = normalized.suites[0].specs[0].tests[0].results[0];
  assert.deepEqual(result.errors[0].location, {
    file: 'apps/demo/specs/a.spec.ts',
    line: 3,
    column: 1,
  });
  assert.deepEqual(
    result.attachments.map((a) => [a.name, a.path ?? a.body]),
    [
      ['trace', 'results/t.zip'],
      ['axe /', 'e30='],
    ],
  );
});
