// What counts as a production environment, and when a run may write in one (GATE-31). One function
// answers for everything that asks: `config:check`, the preflight and the fixtures of the suite,
// exploratory sessions and the Lighthouse lane.
//
// An environment is production when its name starts with "prod" or qa-config says `production: true`,
// whatever its name; nothing says the opposite, so a name like production is never argued away.
// The suite may read there. It writes only with a recorded exception on the pack's entry:
//
//   "allow_writes": "declared",
//   "production_exception": {
//     "reason": "the account exists only for these cases",
//     "allowed_by": "the product owner",
//     "expires": "2027-03-31"
//   }

/** The annotation of every case that ran under an exception; the quality gate reads it. */
export const PRODUCTION_ANNOTATION = 'production-writes';

/** Whether an environment is production, from its name and its qa-config entry when there is one. */
export function isProduction(name, entry = {}) {
  return /^prod/i.test(String(name)) || entry?.production === true;
}

/** Whether a text is a real day written YYYY-MM-DD. */
export function isDate(text) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(text)) return false;
  const date = new Date(`${text}T00:00:00Z`);
  return !Number.isNaN(date.getTime()) && date.toISOString().startsWith(text);
}

/**
 * Why a pack may not write in an environment as its entry asks, or null. `writes` is the mode
 * (`writeMode`), and the exception's `expires` is the last day it holds.
 */
export function productionWriteProblem(
  { production, writes, exception },
  today = new Date().toISOString().slice(0, 10),
) {
  if (!production || writes === 'none') return null;
  const needs =
    'writing there needs allow_writes "declared", which lets through only the writes the pack ' +
    'lists, and a production_exception with its reason, allowed_by and expires';
  if (!exception) return `the environment is production and has no production_exception: ${needs}`;
  const missing = ['reason', 'allowed_by', 'expires'].filter(
    (key) => !String(exception[key] ?? '').trim(),
  );
  if (missing.length > 0) return `its production_exception has no ${missing.join(', ')}: ${needs}`;
  if (writes !== 'declared')
    return `the environment is production and allow_writes is true, which no exception covers: ${needs}`;
  // A date that is not one would compare as text and might never expire.
  if (!isDate(exception.expires))
    return 'its production_exception.expires is not a date written YYYY-MM-DD';
  if (exception.expires < today)
    return `its production_exception expired on ${exception.expires}: renew it with whoever allowed it, or set allow_writes to false`;
  return null;
}

/** What the report of a run says of the exception it ran under; null when there was none. */
export function productionWriteNote({ environment, pack, production, writes, exception }) {
  if (!production || !exception || writes !== 'declared') return null;
  return (
    `${pack} ran in ${environment}, a production environment, with its declared writes allowed ` +
    `by ${exception.allowed_by} until ${exception.expires}: ${exception.reason}`
  );
}
