// Failing a test from a fixture's teardown for something no expectation may cover: a write the guard
// stopped, a setting that was not put back.

import type { TestInfo } from '@playwright/test';

/**
 * Fail the test with `message`, whatever it expected. A case armed with `knownGap` (`test.fail`)
 * expects to fail, so a plain error would count as the failure it waits for; and a test that already
 * failed would show this error last, below the assertion it caused. Here the test is expected to
 * pass again, and the message comes first. Call it last in the teardown: it throws when the test
 * had not failed yet.
 */
export function failRegardless(testInfo: TestInfo, message: string): void {
  testInfo.expectedStatus = 'passed';
  if (testInfo.status === 'passed' || testInfo.status === 'skipped') throw new Error(message);
  testInfo.errors.unshift({ message });
}
