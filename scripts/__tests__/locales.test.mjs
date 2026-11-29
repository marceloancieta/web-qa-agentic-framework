import { test } from 'node:test';
import assert from 'node:assert/strict';
import { localeProblems, localeProjects, localeSuffix } from '../lib/locales.mjs';

const DEVICES = ['desktop-chromium', 'mobile-chrome'];

test('no locales is no locale project', () => {
  assert.deepEqual(localeProblems(undefined, DEVICES), []);
  assert.deepEqual(localeProjects(undefined, DEVICES), []);
});

test('a locale project takes the first device unless it names one, and its suffix in lower case', () => {
  assert.deepEqual(
    localeProjects(
      [
        { locale: 'es-ES', timezone: 'Europe/Madrid' },
        { locale: 'ar-SA', timezone: 'Asia/Riyadh', device: 'mobile-chrome' },
      ],
      DEVICES,
    ),
    [
      { locale: 'es-ES', timezone: 'Europe/Madrid', device: 'desktop-chromium', suffix: 'es-es' },
      { locale: 'ar-SA', timezone: 'Asia/Riyadh', device: 'mobile-chrome', suffix: 'ar-sa' },
    ],
  );
  assert.equal(localeSuffix('zh-Hant-TW'), 'zh-hant-tw');
});

test('the same locale on two devices is allowed; twice on one device is not', () => {
  const both = [
    { locale: 'es-ES', timezone: 'Europe/Madrid' },
    { locale: 'es-ES', timezone: 'Europe/Madrid', device: 'mobile-chrome' },
  ];
  assert.deepEqual(localeProblems(both, DEVICES), []);
  assert.deepEqual(localeProblems([both[0], both[0]], DEVICES), [
    'locales[1] repeats es-ES on desktop-chromium',
  ]);
});

test('every problem is reported at once, and localeProjects throws them naming the environment', () => {
  const locales = [
    { locale: 'not a tag', timezone: 'Nowhere/Town', device: 'tablet' },
    { locale: 'en-us', timezone: 'America/New_York' },
  ];
  assert.deepEqual(localeProblems(locales, DEVICES), [
    'locales[0].locale "not a tag" is not a BCP 47 language tag',
    'locales[0].timezone "Nowhere/Town" is not an IANA time zone',
    `locales[0].device "tablet" is not one of the environment's projects: desktop-chromium, mobile-chrome`,
    'locales[1].locale "en-us" is not in its canonical form "en-US"',
  ]);
  assert.throws(
    () => localeProjects(locales, DEVICES, 'qa-config.json: app.environments.local'),
    /^Error: qa-config\.json: app\.environments\.local: locales\[0\]\.locale "not a tag"/,
  );
  assert.deepEqual(localeProblems({ locale: 'es-ES' }, DEVICES), ['locales must be a list']);
});
