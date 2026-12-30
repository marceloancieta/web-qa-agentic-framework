// Which packs a lane or a publication takes: those of the repository that the active environment
// configures (`app.environments.<env>.packs` in qa-config). The others are left out and named in one
// line, so an environment that serves two packs of three runs those two. A pack asked for by name is
// never left out in silence: without an entry it is refused, and so is an environment that
// configures none of the repository's packs.
//
// `npx playwright test` keeps the projects of every pack, and a pack without an entry fails in its
// preflight. A lane passes its selection to playwright.config.ts in LANE_PACKS_ENV instead, so the
// projects of the packs left out do not exist in its run.
//
// No I/O here: playwright.config.ts loads this module too.

/** Set by a lane to the packs of its run, separated by commas; no other run sets it. */
export const LANE_PACKS_ENV = 'QA_LANE_PACKS';

const escaped = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The longest name of `packs` that `matches` accepts: `shop-admin-desktop` is not of `shop`. */
const longest = (packs, matches) =>
  [...packs].sort((a, b) => b.length - a.length).find((pack) => matches(pack));

/** The pack a `--project` value names (`shop-*`, `shop-mobile-chrome`), or undefined (`*-tablet`). */
function packOfPattern(pattern, packs) {
  return longest(packs, (pack) =>
    new RegExp(`^(?:preflight-)?${escaped(pack)}(?:-|\\*|$)`, 'i').test(pattern),
  );
}

/** The pack whose folder a file filter names (`apps/shop/specs/cart`, `shop/specs`), or undefined. */
function packOfFile(filter, packs) {
  const parts = filter.split(/[\\/]+/).filter((part) => part && part !== '.');
  const name = parts.includes('apps') ? parts[parts.indexOf('apps') + 1] : parts[0];
  return packs.find((pack) => pack === name);
}

/** The packs that Playwright arguments ask for by name, in `--project` or as a file filter. */
export function namedPacks(args, packs) {
  const found = new Set();
  const add = (pack) => pack && found.add(pack);
  for (let i = 0; i < args.length; i += 1) {
    const arg = args[i];
    if (arg.startsWith('--project=')) add(packOfPattern(arg.slice('--project='.length), packs));
    else if (arg === '--project') {
      // Playwright reads every value up to the next option as one more project.
      while (i + 1 < args.length && !args[i + 1].startsWith('-'))
        add(packOfPattern(args[++i], packs));
    } else if (!arg.startsWith('-')) add(packOfFile(arg, packs));
  }
  return [...found].sort();
}

/**
 * The packs to take, `{ packs, leftOut }`, or `{ refusal }`. `repository` are the repository's packs,
 * `environment` is `activeEnvironment`'s result and `asked` the packs asked for by name. `leftOut`
 * is the line that names the packs without an entry, or null.
 */
export function selectPacks({ repository, environment, asked = [] }) {
  const { source, name, packs: entries } = environment;
  const at = `app.environments.${name}.packs`;
  const configured = repository.filter((pack) => Object.hasOwn(entries, pack));
  const unknown = asked.filter((pack) => !repository.includes(pack));
  if (unknown.length > 0) {
    return {
      refusal: `no pack ${unknown.map((pack) => `"${pack}"`).join(', ')} in this repository: ${repository.join(', ') || '(none)'}.`,
    };
  }
  const missing = asked.filter((pack) => !configured.includes(pack));
  if (missing.length > 0) {
    return {
      refusal:
        `${source} has no ${missing.map((pack) => `${at}.${pack}`).join(', no ')}. ` +
        `Configured packs: ${configured.join(', ') || '(none)'}.`,
    };
  }
  if (repository.length > 0 && configured.length === 0) {
    return {
      refusal: `${source} configures none of the repository's packs in ${at}: ${repository.join(', ')}.`,
    };
  }
  if (asked.length > 0) return { packs: [...new Set(asked)], leftOut: null };
  const without = repository.filter((pack) => !configured.includes(pack));
  return {
    packs: configured,
    leftOut: without.length
      ? `left out, with no entry in ${at} of ${source}: ${without.join(', ')}`
      : null,
  };
}

/** The packs of `packs` whose projects a run has: a lane's selection, or all of them. */
export function runPacks(packs, env = process.env) {
  const value = env[LANE_PACKS_ENV];
  if (value === undefined) return packs;
  const selected = value.split(',');
  return packs.filter((pack) => selected.includes(pack));
}
