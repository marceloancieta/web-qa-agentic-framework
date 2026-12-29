import { resolve } from 'node:path';
import { expect, test } from '@playwright/test';
import config from '../../playwright.config';
import { REPO_ROOT } from '../config';
import { evidenceRoots } from '../redact-reporter';
import { REDACT_REPORTER, reporterProblem } from '../require-redaction';

// evidence-run.spec.ts proves the same on real runs; these are the cases it is not worth one each.

type Reporters = Parameters<typeof reporterProblem>[0];
const CONFIGURED: Reporters = [['list'], ['json', { outputFile: 'a.json' }], [REDACT_REPORTER]];

test('the configuration of the repository starts with the check, and passes it', () => {
  expect(config.globalSetup).toBe('./helpers/require-redaction.ts');
  const own = (config.reporter as Reporters).map(([name, options]): Reporters[number] => [
    name.startsWith('.') ? resolve(REPO_ROOT, name) : name,
    options,
  ]);
  expect(reporterProblem(own, {})).toBeNull();
});

test('a run without the redaction is refused, with the variables to use instead', () => {
  for (const reporters of [[['json']], [['null']], [['./mine.ts']], []] as Reporters[]) {
    const problem = reporterProblem(reporters, {});
    for (const variable of ['QA_JSON_REPORT', 'QA_JUNIT_REPORT', 'QA_BLOB_REPORT'])
      expect(problem, JSON.stringify(reporters)).toContain(variable);
  }
});

test('a reporter added after the redaction is refused when it may write', () => {
  expect(reporterProblem([...CONFIGURED, ['junit']], {})).toContain('junit');
  expect(reporterProblem([...CONFIGURED, ['./mine.ts']], {})).toContain('./mine.ts');
  expect(reporterProblem(CONFIGURED, { PW_TEST_REPORTER: 'html' })).toContain('html');
});

test('a console reporter on top and the reporter of the editor are let through', () => {
  expect(reporterProblem([...CONFIGURED, ['line']], {})).toBeNull();
  expect(reporterProblem(CONFIGURED, { PW_TEST_REPORTER: 'dot' })).toBeNull();
  expect(
    reporterProblem(CONFIGURED, { PW_TEST_REPORTER: '/extensions/playwright/reporter.js' }),
  ).toBeNull();
});

test('the redaction looks wherever the reporters write, by option, by default or by variable', () => {
  const root = resolve('/work');
  const roots = evidenceRoots(
    {
      configFile: resolve(root, 'playwright.config.ts'),
      rootDir: resolve(root, 'specs'),
      projects: [{ outputDir: resolve(root, 'test-results') }],
      reporter: [
        ['list'],
        ['html', { open: 'never' }],
        ['json', { outputFile: 'reports/a.json' }],
        ['junit', { outputFile: 'reports/a.xml' }],
        ['blob'],
        ['allure-playwright', { resultsDir: 'allure' }],
      ],
    } as unknown as Parameters<typeof evidenceRoots>[0],
    {
      PLAYWRIGHT_HTML_REPORT: 'elsewhere/html',
      PLAYWRIGHT_JUNIT_OUTPUT_FILE: 'elsewhere/a.xml',
      PLAYWRIGHT_BLOB_OUTPUT_DIR: 'elsewhere/blob',
    },
  );
  for (const path of [
    'test-results',
    'playwright-report',
    'reports/a.json',
    'reports/a.xml',
    'blob-report',
    'allure',
  ])
    expect(roots).toContain(resolve(root, path));
  for (const path of ['elsewhere/html', 'elsewhere/a.xml', 'elsewhere/blob'])
    expect(roots).toContain(resolve(path));
});
