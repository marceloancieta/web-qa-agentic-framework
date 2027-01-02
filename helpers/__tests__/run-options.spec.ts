import { expect, test } from '@playwright/test';
import {
  faultRunMetadata,
  productResultsReporters,
  SLOWED_ACTIONS,
  slowMoMs,
  testTimeoutMs,
} from '../run-options';

test('QA_SLOWMO: unset is full speed, a whole number is milliseconds, anything else is refused', () => {
  expect(slowMoMs({})).toBe(0);
  expect(slowMoMs({ QA_SLOWMO: '0' })).toBe(0);
  expect(slowMoMs({ QA_SLOWMO: '800' })).toBe(800);
  for (const bad of ['', ' ', '-1', '1.5', 'slow', '800ms'])
    expect(() => slowMoMs({ QA_SLOWMO: bad }), bad).toThrow(/QA_SLOWMO must be a whole number/);
});

test('the test timeout grows with the slow motion, and stays as it is without it', () => {
  expect(testTimeoutMs(30_000, 0)).toBe(30_000);
  expect(testTimeoutMs(30_000, 800)).toBe(30_000 + 800 * SLOWED_ACTIONS);
});

test('a fault run writes no results for test management, and its report says what it is', () => {
  const fault = { QA_FAULT_STAND_INS: 'customer=broken' };
  expect(productResultsReporters(fault)).toEqual([]);
  expect(faultRunMetadata(fault)).toEqual({ standIns: 'customer=broken' });
  expect(productResultsReporters({}).map(([name]) => name)).toEqual(['allure-playwright']);
  expect(faultRunMetadata({})).toEqual({});
});

test('every result carries the id of its run, when the run has one', () => {
  const options = (env: NodeJS.ProcessEnv) => productResultsReporters(env)[0]?.[1];
  expect(options({ QA_RUN_ID: 'ci-7' })).toEqual({
    resultsDir: 'allure-results',
    globalLabels: { run: 'ci-7' },
  });
  expect(options({})).toEqual({ resultsDir: 'allure-results' });
});
