// How the failure of one of the core's own checks is told from a fixture that broke. The checks of
// fixtures/index.ts (the page health guard, the accessibility scan, the security headers,
// the third parties, the web vitals) throw their report from that file, where an error is otherwise a broken fixture, so the
// triage reads the start of the message. The reports are written in helpers/; a unit test
// (helpers/__tests__/check-reports.spec.ts) keeps each one recognised here.

const REPORTS = {
  'page-health': /^(?:Error: )?The page health guard found \d+ problem\(s\):/,
  accessibility: /^(?:Error: )?\d+ new accessibility violation\(s\) on /,
  'security-headers': /^(?:Error: )?\d+ new security header gap\(s\):/,
  'third-parties': /^(?:Error: )?\d+ new third-party finding\(s\) on /,
  'web-vitals': /^(?:Error: )?.+ breaks its web vitals budget over \d+ visit\(s\):/,
};

/** The names of the core's checks that fail a case with a report. */
export const CHECKS = Object.keys(REPORTS);

/** The check whose report `message` is, or null for any other error. */
export function checkOf(message) {
  return CHECKS.find((name) => REPORTS[name].test(message)) ?? null;
}

/**
 * What a check's report lists, without repeats: the kinds of page health problem, the axe rules, the
 * header rules, the third-party rules or the metrics.
 */
export function reported(name, message) {
  const item = {
    'page-health': /^ {2}(console-error|uncaught-error|failed-request|broken-image): /gm,
    accessibility: /^ {2}\[[^\]]*\] (\S+) at /gm,
    'security-headers': /^ {2}(\S+) on /gm,
    'third-parties': /^ {2}(new-script|new-frame|new-origin|no-integrity) /gm,
    'web-vitals': /^ {2}([A-Z]+): /gm,
  }[name];
  return [...new Set([...message.matchAll(item)].map((match) => match[1]))];
}
