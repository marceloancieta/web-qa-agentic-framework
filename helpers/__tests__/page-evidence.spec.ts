import { expect, test } from '@playwright/test';
import {
  dropPageSnapshots,
  keepsPageEvidence,
  PAGE_EVIDENCE_ENV,
  pageRecording,
  recordingProblem,
  visualRefusal,
} from '../page-evidence';

const OFF = { [PAGE_EVIDENCE_ENV]: 'off' };
const NONE = { trace: 'off', screenshot: 'off', video: 'off' } as const;

test('a run keeps page evidence unless the variable says off', () => {
  expect(keepsPageEvidence({})).toBe(true);
  expect(keepsPageEvidence({ [PAGE_EVIDENCE_ENV]: '' })).toBe(true);
  expect(keepsPageEvidence({ [PAGE_EVIDENCE_ENV]: 'on' })).toBe(true);
  expect(keepsPageEvidence(OFF)).toBe(false);
  // A value that is neither stops the run instead of recording the pages.
  expect(() => keepsPageEvidence({ [PAGE_EVIDENCE_ENV]: 'false' })).toThrow(/must be on or off/);
});

test('one setting turns every recording off, whatever QA_TRACE says', () => {
  const env: NodeJS.ProcessEnv = {};
  expect(pageRecording(env)).toEqual({
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
    video: 'off',
  });
  expect(env.PLAYWRIGHT_NO_COPY_PROMPT).toBeUndefined();
  expect(pageRecording({ QA_TRACE: 'on' }).trace).toBe('on');
  expect(() => pageRecording({ QA_TRACE: 'yes' })).toThrow(/QA_TRACE/);

  const off: NodeJS.ProcessEnv = { ...OFF, QA_TRACE: 'on' };
  expect(pageRecording(off)).toEqual(NONE);
  expect(off.PLAYWRIGHT_NO_COPY_PROMPT).toBe('1');
});

test('an option that would record a page anyway is named', () => {
  expect(recordingProblem(NONE, OFF)).toBeNull();
  expect(recordingProblem({ ...NONE, trace: 'on' }, {})).toBeNull();
  expect(recordingProblem({ ...NONE, trace: { mode: 'on' } }, OFF)).toContain('trace: on');
  expect(recordingProblem({ ...NONE, video: 'retain-on-failure' }, OFF)).toContain('video: retain');
  expect(recordingProblem({ ...NONE, screenshot: 'on' }, OFF)).toContain('screenshot: on');
});

test('the page snapshot of a failed assertion is dropped, and its message stays', () => {
  const errors = () => [{ message: 'element not found', errorContext: '- heading "Account"' }];
  const kept = errors();
  dropPageSnapshots({ errors: kept }, {});
  expect(kept).toEqual(errors());
  const dropped = errors();
  dropPageSnapshots({ errors: dropped }, OFF);
  expect(dropped).toEqual([{ message: 'element not found' }]);
});

test('a visual check says why it does not run', () => {
  expect(visualRefusal({})).toBeNull();
  expect(visualRefusal(OFF)).toContain('QA_PAGE_EVIDENCE=off');
});
