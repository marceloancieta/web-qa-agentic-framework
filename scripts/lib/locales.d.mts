// Types for scripts/lib/locales.mjs.

/** One entry of qa-config app.environments.<env>.locales. */
export interface LocaleEntry {
  locale: string;
  timezone: string;
  device?: string;
}

/** A locale project: the entry with its device resolved and the suffix of its project name. */
export interface LocaleProject {
  locale: string;
  timezone: string;
  device: string;
  suffix: string;
}

export function localeSuffix(locale: string): string;
export function localeProblems(locales: unknown, devices: readonly string[]): string[];
export function localeProjects(
  locales: LocaleEntry[] | undefined,
  devices: readonly string[],
  where?: string,
): LocaleProject[];
