// The access a pack's reviewed table expects, `apps/<pack>/access.json` (GATE-20): who may reach each
// route and API call of its app maps. This file reads the table, finds what has no row and judges an
// answer; helpers/access-sweep.ts asks the application.
//
//   {
//     "roles": ["customer", "admin"],
//     "calls": [
//       { "call": "GET /api/products", "access": "public" },
//       { "call": "GET /api/orders/*", "access": ["customer", "admin"], "others": "refused" },
//       { "call": "GET /api/users", "access": ["admin"],
//         "known": { "key": "SHOP-12", "roles": ["customer"], "expires": "2027-06-30" } }
//     ],
//     "routes": [{ "route": "/account", "access": ["customer", "admin"] }]
//   }
//
// `access` lists the roles that get in; every other one, and a visitor without a session
// (`anonymous`), is refused. `public` is everybody. A `*` stands for one whole segment of the path.
// `others` says what an account gets from an object of another account of its role. `known` excuses,
// until its day, the roles that get in and should not. `example` is the address to ask for when the
// maps hold none, and `why` keeps a row that no map mentions. `allowed_with` and `refused_with` list
// statuses that mean so for this call alone, when somebody checked that its 400 or 500 does. `lands`
// is where a route leads those who get in, when that is another route. A call that writes is asked
// for only with a `body`, and only by those the row refuses.

import { isDate } from './production.mjs';
import { pathPattern } from './write-policy.mjs';

export const ACCESS_FILE = 'access.json';
export const ANONYMOUS = 'anonymous';
const LISTS = { calls: 'call', routes: 'route' };
const CALL = /^[A-Z]+ \/[^\s?#]*$/;
const ROW_KEYS = {
  calls: ['access', 'others', 'known', 'example', 'why', 'allowed_with', 'refused_with', 'body'],
  routes: ['access', 'known', 'why', 'lands'],
};
const isStatuses = (value) =>
  Array.isArray(value) && value.every((n) => Number.isInteger(n) && n >= 200 && n <= 599);
const isList = (value) => Array.isArray(value) && value.every((item) => typeof item === 'string');

function knownProblems(at, row) {
  const { known } = row;
  if (known === undefined) return [];
  const problems = [];
  if (typeof known?.key !== 'string' || !known.key.trim())
    problems.push(`${at}.known has no tracker key`);
  if (!isDate(String(known?.expires ?? '')))
    problems.push(`${at}.known.expires is not a date written YYYY-MM-DD`);
  if (!isList(known?.roles) || known.roles.length === 0)
    problems.push(`${at}.known.roles must name who gets in and should not`);
  else
    for (const role of known.roles)
      if (role !== 'others' && expected(row, role) !== 'refused')
        problems.push(`${at}.known names "${role}", which the row does not refuse`);
  return problems;
}

/** What is wrong with a table as written, one sentence each. `actors` are the pack's roles. */
export function tableProblems(table, actors) {
  const roles = table?.roles;
  if (!isList(roles)) return ['roles must list the roles the table speaks of'];
  const problems = roles
    .filter((role) => !actors.includes(role))
    .map((role) => `roles has "${role}", which is not an actor of the pack: ${actors.join(', ')}`);
  for (const [list, key] of Object.entries(LISTS)) {
    const rows = table[list] ?? [];
    if (!Array.isArray(rows)) {
      problems.push(`${list} must be a list`);
      continue;
    }
    const seen = new Set();
    rows.forEach((row, index) => {
      const at = `${list}[${index}]`;
      const name = row?.[key];
      const valid =
        typeof name === 'string' && (key === 'call' ? CALL.test(name) : name.startsWith('/'));
      if (!valid) {
        problems.push(
          `${at}.${key} must be ${key === 'call' ? '"METHOD /path", without a query' : 'a route that starts with /'}`,
        );
        return;
      }
      if (seen.has(name)) problems.push(`${at} repeats ${name}`);
      seen.add(name);
      for (const extra of Object.keys(row).filter((k) => k !== key && !ROW_KEYS[list].includes(k)))
        problems.push(`${at} has "${extra}", which is not one of ${ROW_KEYS[list].join(', ')}`);
      for (const field of ['allowed_with', 'refused_with'])
        if (row[field] !== undefined && !isStatuses(row[field]))
          problems.push(`${at}.${field} must be a list of HTTP statuses`);
      for (const status of row.allowed_with ?? [])
        if (row.refused_with?.includes?.(status))
          problems.push(`${at} says that ${status} both lets in and refuses`);
      if (row.access !== 'public' && !isList(row.access)) {
        problems.push(`${at}.access must be "public" or the list of roles that get in`);
        return;
      }
      if (row.access !== 'public')
        for (const role of row.access.filter((r) => !roles.includes(r)))
          problems.push(`${at}.access has "${role}", which is not in roles`);
      if (row.others !== undefined && !['allowed', 'refused'].includes(row.others))
        problems.push(`${at}.others must be "allowed" or "refused"`);
      if (row.others !== undefined && !name.includes('*'))
        problems.push(`${at}.others needs a * in the path, where the other object's id goes`);
      problems.push(...knownProblems(at, row));
    });
  }
  return problems;
}

/** Whether a row says that a role gets in: `allowed` or `refused`. */
export function expected(row, role) {
  return row.access === 'public' || row.access.includes(role) ? 'allowed' : 'refused';
}

function rowMatches(list, row, name) {
  if (list === 'routes') return row.route === name || matchesPath(row.route, name);
  const [method, path] = row.call.split(' ');
  const [askedMethod, askedPath] = name.split(' ');
  return method === askedMethod && matchesPath(path, askedPath);
}

// A hash route is matched whole: its own path starts after the #.
const matchesPath = (pattern, path) => new RegExp(pathPattern(pattern)).test(path);

/** The row of a route or a call: the exact one first, then the one with the fewest `*`. */
export function rowOf(table, list, name) {
  const key = LISTS[list];
  const stars = (row) => row[key].split('*').length;
  return (table[list] ?? [])
    .filter((row) => rowMatches(list, row, name))
    .sort((a, b) => Number(b[key] === name) - Number(a[key] === name) || stars(a) - stars(b))[0];
}

/** Every route and call of a pack's app maps, each once: `{ routes, calls }`. */
export function mapped(maps) {
  const routes = new Set();
  const calls = new Set();
  for (const map of maps)
    for (const { route, api_calls: asked = [] } of map.routes ?? []) {
      routes.add(route);
      for (const call of asked) calls.add(call);
    }
  return { routes: [...routes].sort(), calls: [...calls].sort() };
}

/**
 * Where the table and the maps part: `missing`, the routes and calls no row covers, and `gone`, the
 * rows nothing in the maps matches and that do not say `why` they stay.
 */
export function coverage(table, maps) {
  const known = mapped(maps);
  const missing = [];
  const gone = [];
  for (const [list, key] of Object.entries(LISTS)) {
    const used = new Set();
    for (const name of known[list]) {
      const row = rowOf(table, list, name);
      if (row) used.add(row);
      else missing.push(name);
    }
    for (const row of table[list] ?? []) if (!used.has(row) && !row.why) gone.push(row[key]);
  }
  return { missing, gone };
}

/**
 * The address a sweep asks a row for: its `example`, its own path when it has no `*`, or the first
 * mapped call it covers. Null when only a made-up id would do.
 */
export function addressOf(table, row, maps) {
  if (row.example) return row.example;
  const path = row.call.split(' ')[1];
  if (!path.includes('*')) return path;
  const call = mapped(maps).calls.find(
    (name) => rowOf(table, 'calls', name) === row && !/\/:/.test(name),
  );
  return call ? call.split(' ')[1] : null;
}

/**
 * What an answer says of the access: `allowed`, `refused`, or `unclear` when it says neither, such
 * as a 500 or a 400. A redirect to the login refuses; a 404 is unclear unless the role that gets in
 * is answered something else (`hides`), since an application may hide what it refuses.
 */
export function outcomeOf({ status, location }, { loginPath, hides = false, row = {} } = {}) {
  if (row.allowed_with?.includes(status)) return 'allowed';
  if (row.refused_with?.includes(status)) return 'refused';
  if (status === 401 || status === 403) return 'refused';
  if (status >= 200 && status < 300) return 'allowed';
  if (status === 304) return 'allowed';
  if (status >= 300 && status < 400 && loginPath && location) {
    const { pathname } = new URL(location, 'http://any.invalid');
    if (pathname.replace(/\/+$/, '') === loginPath.replace(/\/+$/, '')) return 'refused';
  }
  return status === 404 && hides ? 'refused' : 'unclear';
}

/**
 * The verdict on one answer: `{ verdict, key }`. `ok` as expected; `open` somebody gets in who should
 * not; `known` the same, excused by the row; `expired` its excuse ended; `fixed` the excuse names a
 * role that is refused now; `closed` somebody who should get in does not; `unclear` the answer proves
 * nothing. `role` is `others` for another account's object.
 */
export function judge(row, role, outcome, today = new Date().toISOString().slice(0, 10)) {
  const wanted = role === 'others' ? row.others : expected(row, role);
  if (outcome === 'unclear') return { verdict: 'unclear' };
  const { known } = row;
  if (outcome === wanted)
    return known?.roles.includes(role) ? { verdict: 'fixed', key: known.key } : { verdict: 'ok' };
  if (wanted === 'allowed') return { verdict: 'closed' };
  if (!known?.roles.includes(role)) return { verdict: 'open' };
  return { verdict: known.expires < today ? 'expired' : 'known', key: known.key };
}
