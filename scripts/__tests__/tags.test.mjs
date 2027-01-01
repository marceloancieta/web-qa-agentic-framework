import { test } from 'node:test';
import assert from 'node:assert/strict';
import { projectTagFilter, TAGS } from '../lib/tags.mjs';

/** Whether a project with this filter runs a case whose grep text is `title`. */
function runs(filter, title) {
  if (filter.grep && !filter.grep.test(title)) return false;
  return !filter.grepInvert.test(title);
}

test('every tag is unique and starts with @', () => {
  assert.equal(new Set(TAGS).size, TAGS.length);
  assert.ok(TAGS.every((tag) => /^@[a-z][a-z0-9-]*$/.test(tag)));
});

test('desktop projects leave out @mobile-only, tablet and mobile ones leave out @desktop-only', () => {
  const desktop = projectTagFilter('desktop', {});
  assert.equal(runs(desktop, 'opens the cart @desktop-only'), true);
  assert.equal(runs(desktop, 'opens the cart @mobile-only'), false);
  for (const form of ['tablet', 'mobile']) {
    const touch = projectTagFilter(form, {});
    assert.equal(runs(touch, 'opens the cart @mobile-only'), true, form);
    assert.equal(runs(touch, 'opens the cart @desktop-only'), false, form);
  }
});

test('only the WebKit projects leave out @not-webkit', () => {
  for (const form of ['desktop', 'tablet', 'mobile']) {
    assert.equal(runs(projectTagFilter(form, {}, 'webkit'), 'tabs to the link @not-webkit'), false);
    assert.equal(runs(projectTagFilter(form, {}, 'webkit'), 'tabs to the field'), true);
    assert.equal(
      runs(projectTagFilter(form, {}, 'chromium'), 'tabs to the link @not-webkit'),
      true,
    );
    assert.equal(runs(projectTagFilter(form, {}, 'firefox'), 'tabs to the link @not-webkit'), true);
  }
});

test('a plain run leaves out destructive, quarantined, visual and sweep tests, and keeps the rest', () => {
  const filter = projectTagFilter('desktop', {});
  assert.equal(filter.grep, undefined);
  for (const tag of [
    '@destructive',
    '@quarantine',
    '@visual',
    '@a11y-sweep',
    '@web-vitals',
    '@access-sweep',
  ]) {
    assert.equal(runs(filter, `case ${tag}`), false, tag);
  }
  for (const title of [
    'case @smoke @a11y',
    'case @visually-hidden-label',
    'case @destructive-looking',
  ]) {
    assert.equal(runs(filter, title), true, title);
  }
});

test('the destructive lane selects only destructive cases, never quarantined ones', () => {
  const filter = projectTagFilter('mobile', { QA_DESTRUCTIVE: '1' });
  assert.equal(runs(filter, 'deletes the account @destructive'), true);
  assert.equal(runs(filter, 'deletes the account @destructive @quarantine'), false);
  assert.equal(runs(filter, 'deletes the account @destructive @desktop-only'), false);
  assert.equal(runs(filter, 'opens the cart'), false);
});

test('the visual lane selects only visual cases', () => {
  const filter = projectTagFilter('desktop', { QA_VISUAL: '1' });
  assert.equal(runs(filter, 'product card @visual'), true);
  assert.equal(runs(filter, 'product card @visual @destructive'), false);
  assert.equal(runs(filter, 'opens the cart'), false);
});

test('the a11y lane selects only the sweep, not the @a11y cases', () => {
  const filter = projectTagFilter('mobile', { QA_A11Y_SWEEP: '1' });
  assert.equal(runs(filter, 'a11y sweep customer /#/basket @regression @a11y-sweep'), true);
  assert.equal(runs(filter, 'TC-LOGIN-09 axe on the form @regression @a11y'), false);
  assert.equal(runs(filter, 'a11y sweep @a11y-sweep @quarantine'), false);
  assert.equal(runs(filter, 'a11y sweep @a11y-sweep @desktop-only'), false);
  assert.equal(runs(projectTagFilter('desktop', {}), 'axe on the form @a11y'), true);
});

test('the web vitals lane selects only the vitals measurements, not the @perf cases', () => {
  const filter = projectTagFilter('mobile', { QA_WEB_VITALS: '1' });
  assert.equal(runs(filter, 'web vitals /#/search @regression @web-vitals'), true);
  assert.equal(runs(filter, 'TC-SEARCH-07 spinner while loading @regression @perf'), false);
  assert.equal(runs(filter, 'web vitals @web-vitals @quarantine'), false);
  assert.equal(runs(filter, 'web vitals @web-vitals @desktop-only'), false);
  assert.equal(runs(filter, 'a11y sweep @a11y-sweep'), false);
});

test('a locale project runs only the @i18n cases, and every other project leaves them out', () => {
  const locale = projectTagFilter('desktop', {}, 'chromium', { locale: true });
  assert.equal(runs(locale, 'TC-I18N-01 the date reads 27/11/2026 @regression @i18n'), true);
  assert.equal(runs(locale, 'TC-LOGIN-01 signs in @smoke'), false);
  assert.equal(runs(locale, 'a date @i18n @mobile-only'), false);
  assert.equal(runs(locale, 'a date @i18n @quarantine'), false);
  assert.equal(runs(locale, 'a date @i18n-ish'), false, 'a longer word is not the tag');
  for (const form of ['desktop', 'tablet', 'mobile']) {
    const plain = projectTagFilter(form, {});
    assert.equal(runs(plain, 'TC-I18N-01 the date @regression @i18n'), false);
    assert.equal(runs(plain, 'TC-LOGIN-01 signs in @smoke'), true);
  }
});

test('in a lane, a locale project runs the @i18n cases of that lane only', () => {
  const visual = projectTagFilter('desktop', { QA_VISUAL: '1' }, 'chromium', { locale: true });
  assert.equal(runs(visual, 'TC-I18N-05 right to left @regression @i18n @visual'), true);
  assert.equal(runs(visual, 'TC-I18N-05 right to left @visual @regression @i18n'), true);
  assert.equal(runs(visual, 'TC-I18N-01 the date @regression @i18n'), false);
  assert.equal(runs(visual, 'product card @visual'), false);
  const plainVisual = projectTagFilter('desktop', { QA_VISUAL: '1' });
  assert.equal(runs(plainVisual, 'TC-I18N-05 right to left @i18n @visual'), false);
  assert.equal(runs(plainVisual, 'product card @visual'), true);
});

test('the flake lane keeps quarantined cases', () => {
  const filter = projectTagFilter('desktop', { QA_INCLUDE_QUARANTINE: '1' });
  assert.equal(runs(filter, 'search @quarantine'), true);
  assert.equal(runs(filter, 'search @quarantine @visual'), false);
});
