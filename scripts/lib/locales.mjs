// The locale projects of an environment (FUT-04): qa-config app.environments.<env>.locales. Each
// entry gives a language and region (`locale`, a BCP 47 tag in its canonical form) and a time zone
// (`timezone`, an IANA name), and runs on one of the environment's device projects (`device`, the
// first project when left out). Playwright gets one project per pack and entry,
// `<pack>-<device>-<locale in lower case>`, and only the `@i18n` cases run there.
//
// Dependency-free, so the Playwright configuration and config:check share it.

/** The suffix a locale gives its project name: `es-ES` gives `es-es`. */
export function localeSuffix(locale) {
  return locale.toLowerCase();
}

function canonicalLocale(locale) {
  try {
    return Intl.getCanonicalLocales(locale)[0] ?? null;
  } catch {
    return null;
  }
}

function knownTimeZone(timezone) {
  try {
    new Intl.DateTimeFormat('en', { timeZone: timezone });
    return true;
  } catch {
    return false;
  }
}

/**
 * What is wrong with an environment's locales, one message per problem; empty when they can run.
 * `devices` are the environment's device projects.
 */
export function localeProblems(locales, devices) {
  if (locales === undefined) return [];
  if (!Array.isArray(locales)) return ['locales must be a list'];
  const problems = [];
  const seen = new Set();
  locales.forEach((entry, i) => {
    const at = `locales[${i}]`;
    const locale = entry?.locale;
    const canonical = typeof locale === 'string' ? canonicalLocale(locale) : null;
    if (!canonical) problems.push(`${at}.locale "${locale}" is not a BCP 47 language tag`);
    else if (canonical !== locale)
      problems.push(`${at}.locale "${locale}" is not in its canonical form "${canonical}"`);
    const timezone = entry?.timezone;
    if (typeof timezone !== 'string' || !knownTimeZone(timezone))
      problems.push(`${at}.timezone "${timezone}" is not an IANA time zone`);
    const device = entry?.device ?? devices[0];
    if (!devices.includes(device))
      problems.push(
        `${at}.device "${device}" is not one of the environment's projects: ${devices.join(', ')}`,
      );
    const key = `${device} ${typeof locale === 'string' ? localeSuffix(locale) : locale}`;
    if (seen.has(key)) problems.push(`${at} repeats ${locale} on ${device}`);
    seen.add(key);
  });
  return problems;
}

/**
 * The locale projects of an environment, each with its device and the suffix of its project name.
 * Throws with every problem when the locales cannot run, naming the environment.
 */
export function localeProjects(locales, devices, where = 'the environment') {
  const problems = localeProblems(locales, devices);
  if (problems.length > 0) throw new Error(`${where}: ${problems.join('; ')}.`);
  return (locales ?? []).map((entry) => ({
    locale: entry.locale,
    timezone: entry.timezone,
    device: entry.device ?? devices[0],
    suffix: localeSuffix(entry.locale),
  }));
}
