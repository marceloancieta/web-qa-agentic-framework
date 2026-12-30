// What a read-only browser may ask for (CORE-23): the walk of the app map, a look at a page and the
// browser of an exploratory session decide each request here.
//
//   the application's origin   reads pass; so does a session renewal the pack declares in app.json
//                              `app_map.session_writes`, which changes no data, and, in a session on
//                              a disposable copy (`writes: 'allowed'`), every write
//   a declared origin          app.json `app_map.read_origins`, such as the API on another host:
//                              reads pass (its styles, fonts and icons included), a write never does
//   any other origin           nothing passes
//
// A request the browser makes to follow a redirect is not routed, so nothing here sees it.

import { READ_METHODS } from './write-policy.mjs';

const ID = /^(?:\d+|[0-9a-f]{8}-[0-9a-f-]{27,})$/i;

/** A path with numeric and uuid-like segments replaced by `:id`. */
export function normalizePath(path) {
  return path
    .split('/')
    .map((part) => (ID.test(part) ? ':id' : part))
    .join('/');
}

/** `/path` in the application, `https://host/path` on a declared origin; ids become `:id`. */
function placeOf(url, origin) {
  const path = normalizePath(url.pathname);
  return url.origin === origin ? path : `${url.origin}${path}`;
}

/**
 * What to do with one request: `{ allow: true }`, or `{ allow: false, reason }` with the `write`
 * (`POST /orders/:id`) or the `origin` that was refused. An origin is given without the path or the
 * query, which may hold anything.
 * @param {{ method: string, url: string }} request
 * @param {{ origin: string, writes?: 'none'|'allowed', sessionWrites?: string[], readOrigins?: string[] }} scope
 */
export function requestDecision(
  { method, url },
  { origin, writes = 'none', sessionWrites = [], readOrigins = [] },
) {
  const parsed = new URL(url);
  if (parsed.protocol === 'data:' || parsed.protocol === 'blob:') return { allow: true };
  const own = parsed.origin === origin;
  if (!own && !readOrigins.includes(parsed.origin))
    return { allow: false, reason: 'origin', origin: parsed.origin };
  if (READ_METHODS.has(method.toUpperCase()) || (own && writes === 'allowed'))
    return { allow: true };
  const write = `${method.toUpperCase()} ${placeOf(parsed, origin)}`;
  const renewals = sessionWrites.map((entry) => {
    const [verb, path] = entry.split(' ');
    return `${verb.toUpperCase()} ${normalizePath(path)}`;
  });
  if (own && renewals.includes(write)) return { allow: true };
  return { allow: false, reason: 'write', write };
}

/** A request as the records name it: `GET /orders/:id`, or `GET https://api.test/orders/:id`. */
export function requestName({ method, url }, origin) {
  return `${method} ${placeOf(new URL(url), origin)}`;
}

/** The origin a socket's address belongs to: `wss://a.test/live` is of `https://a.test`. */
export const socketOrigin = (url) => new URL(String(url).replace(/^ws/i, 'http')).origin;

/** What is wrong with app.json `app_map.read_origins`, one sentence each. */
export function readOriginProblems(origins) {
  if (origins === undefined) return [];
  if (!Array.isArray(origins)) return ['app_map.read_origins must be a list of origins'];
  const isOrigin = (text) => {
    try {
      return /^https?:/.test(text) && new URL(text).origin === text;
    } catch {
      return false;
    }
  };
  return origins
    .filter((text) => typeof text !== 'string' || !isOrigin(text))
    .map(
      (text) =>
        `app_map.read_origins has ${JSON.stringify(text)}, which is not an origin alone, such as https://api.shop.test`,
    );
}

/** What to tell a person about origins that were refused, or null when there was none. */
export function blockedOriginsNote(origins, pack) {
  if (origins.length === 0) return null;
  return (
    `blocked ${origins.length} other origin(s): ${origins.join(', ')}. If the page needs one for its ` +
    `data or its looks, add it to app_map.read_origins in apps/${pack}/app.json; only reads pass.`
  );
}
