import { expect, test } from '@playwright/test';
import { caseIdentity, caseIdFromTitle, deviceLabel, gapExists, issueUrl } from '../case-meta';

test('a result is reported under its device, and in a locale project under device and locale', () => {
  expect(deviceLabel({ pack: 'shop', device: 'mobile-chrome' })).toBe('mobile-chrome');
  expect(deviceLabel({ device: 'desktop-chromium', locale: 'es-ES' })).toBe(
    'desktop-chromium es-ES',
  );
  expect(deviceLabel({ pack: 'shop' })).toBeUndefined();
  expect(deviceLabel(undefined)).toBeUndefined();
});

const app = { name: 'corner-shop', version: '20.3.0' };

test('the identity is pack, version and case id; a title without an id has none', () => {
  expect(caseIdFromTitle('TC-LOGIN-03 Back after logout shows no data @regression')).toBe(
    'TC-LOGIN-03',
  );
  expect(caseIdentity(app, 'TC-LOGIN-03 Back after logout')).toBe('corner-shop-20.3.0-TC-LOGIN-03');
  expect(caseIdentity(app, 'the home page opens @smoke')).toBeNull();
  expect(caseIdFromTitle('see TC-LOGIN-03 for details')).toBeNull();
});

test('a gap limited to some devices exists on the projects its list names, and nowhere else', () => {
  const exists = (on: string[], device: string) => gapExists('LOCAL-12', on, { device });
  expect(exists(['webkit'], 'mobile-safari')).toBe(true);
  expect(exists(['webkit'], 'mobile-chrome')).toBe(false);
  expect(exists(['mobile', 'desktop-firefox'], 'mobile-chrome')).toBe(true);
  expect(exists(['mobile', 'desktop-firefox'], 'desktop-chromium')).toBe(false);
  expect(() => exists(['safari'], 'mobile-safari')).toThrow(
    /knownGap\('LOCAL-12'\): "safari" is not/,
  );
  expect(() => exists([], 'mobile-safari')).toThrow(/must name at least one/);
  expect(() => gapExists('LOCAL-12', ['webkit'], {})).toThrow(/the project has no device/);
});

test('a known gap links to its issue, and a key that is not one is refused', () => {
  const tracker = { keyPattern: 'LOCAL-\\d+', issueUrl: 'docs/tracker/local/issues.json#{key}' };
  expect(issueUrl(tracker, 'LOCAL-12')).toBe('docs/tracker/local/issues.json#LOCAL-12');
  expect(() => issueUrl(tracker, 'LOCAL-12a')).toThrow(/not a key matching tracker.key_pattern/);
  expect(() => issueUrl({ keyPattern: null, issueUrl: null }, 'LOCAL-1')).toThrow(
    /is a note, not a known gap/,
  );
  expect(
    issueUrl({ keyPattern: '#\\d+', issueUrl: 'https://github.com/o/r/issues/{key}' }, '#7'),
  ).toBe('https://github.com/o/r/issues/7');
});
