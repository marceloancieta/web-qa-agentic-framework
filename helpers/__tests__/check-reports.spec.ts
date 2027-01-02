// The triage recognises the report of each check of the core by its first line (GATE-38). The reports
// are written here, in helpers/, so a change of wording that the triage would miss fails this spec.

import { expect, test } from '@playwright/test';
import { CHECKS, checkOf, reported, type CheckName } from '../../scripts/lib/check-reports.mjs';
import { violationReport } from '../accessibility';
import { healthReport } from '../page-health';
import { headerReport } from '../security-headers';
import { thirdPartyReport } from '../third-parties';
import { vitalsReport } from '../web-vitals';

const violation = { rule: 'button-name', target: 'button', route: '/#/basket', impact: 'critical' };
const REPORTS: Record<CheckName, [string | null, string[]]> = {
  'page-health': [
    healthReport([
      { kind: 'console-error', detail: 'boom\n  LCP: not a finding of this check' },
      { kind: 'failed-request', detail: 'GET http://shop.test/theme.css: 404' },
      { kind: 'failed-request', detail: 'GET http://shop.test/logo.css: 404' },
    ]),
    ['console-error', 'failed-request'],
  ],
  accessibility: [
    violationReport(
      { new: [{ ...violation, help: 'Buttons must have a name' }], known: [], gone: [] },
      'a11y-known.json',
    ),
    ['button-name'],
  ],
  'security-headers': [
    headerReport(
      {
        new: [
          {
            rule: 'frame-ancestors',
            route: '/',
            url: 'http://shop.test/',
            detail: 'any site can frame the page',
          },
        ],
        known: [],
        gone: [],
      },
      'headers-known.json',
    ),
    ['frame-ancestors'],
  ],
  'third-parties': [
    thirdPartyReport(
      {
        route: '/#/basket',
        new: [
          { rule: 'new-script', source: 'https://cdn.test/a.js' },
          { rule: 'no-integrity', source: 'https://cdn.test/a.js' },
        ],
        known: [],
        gone: [],
      },
      'third-parties-known.json',
    ),
    ['new-script', 'no-integrity'],
  ],
  'web-vitals': [
    vitalsReport('/basket on desktop', [{ lcpMs: 900, cls: 0, inpMs: null, interactions: 0 }], {
      lcp_ms: 100,
    }),
    ['LCP'],
  ],
};

test('the report of every check is recognised, with and without the name of the error', () => {
  expect(Object.keys(REPORTS).sort()).toEqual([...CHECKS].sort());
  for (const [name, [report, items]] of Object.entries(REPORTS)) {
    expect(report, name).not.toBeNull();
    for (const message of [report ?? '', `Error: ${report}`]) {
      expect(checkOf(message)).toBe(name);
      expect(reported(name as CheckName, message)).toEqual(items);
    }
  }
});

test('an error that only quotes a report, or another error of a fixture, is no check', () => {
  for (const message of [
    'Error: the API refused the account',
    'Error: pageHealth.off needs a reason: say why this test cannot keep the guard on.',
    'Error: securityHeaders: this page is not recorded; use the page of the fixtures or an actor.',
    'Error: retry gave up after: The page health guard found 2 problem(s):',
    'Error: could not read 3 new accessibility violation(s) on /',
    '',
  ])
    expect(checkOf(message), message).toBeNull();
});
