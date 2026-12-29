// How an evidence pattern of an app pack is written (`evidence_patterns` in app.json): the formats
// of personal data the pack's evidence must hide, applied by helpers/redact.ts. The core has none of
// its own. helpers/app-pack.ts applies these checks whenever Playwright loads its configuration;
// `npm run config:check` adds the ones that run the pattern (evidence-pattern-check.mjs).

const NAME = /^[a-z][a-z0-9-]*$/;
const FLAGS = /^[imsu]*$/;
const KEYS = new Set(['name', 'pattern', 'flags']);

/** What is wrong with the way the patterns are written, one sentence each. */
export function patternShapeProblems(patterns) {
  if (patterns === undefined) return [];
  if (!Array.isArray(patterns)) return ['evidence_patterns must be a list of { name, pattern }'];
  const problems = [];
  const names = new Set();
  for (const [index, entry] of patterns.entries()) {
    const at = `evidence_patterns[${index}]`;
    if (entry === null || typeof entry !== 'object') {
      problems.push(`${at} must be { name, pattern }`);
      continue;
    }
    const { name, pattern, flags = '' } = entry;
    const unknown = Object.keys(entry).filter((key) => !KEYS.has(key));
    if (unknown.length > 0) problems.push(`${at} has an unknown key: ${unknown.join(', ')}`);
    if (typeof name !== 'string' || !NAME.test(name))
      problems.push(`${at}.name must match ${NAME.source}: the mask shows it`);
    else if (names.has(name)) problems.push(`${at}.name "${name}" is used twice`);
    names.add(name);
    if (typeof flags !== 'string' || !FLAGS.test(flags)) {
      problems.push(`${at}.flags may only hold i, m, s and u`);
      continue;
    }
    if (typeof pattern !== 'string' || pattern === '') {
      problems.push(`${at}.pattern must be a regular expression`);
      continue;
    }
    try {
      if (new RegExp(pattern, flags).test(''))
        problems.push(`${at} (${name}) matches the empty text, so it would mask between letters`);
    } catch (error) {
      problems.push(`${at}.pattern is not a regular expression: ${error.message}`);
    }
  }
  return problems;
}
