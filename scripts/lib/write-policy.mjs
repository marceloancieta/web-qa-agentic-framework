// What an environment lets a run write (ADR 0019): the values of qa-config `allow_writes`, the two
// lists a pack declares in app.json `writes`, and whether one request passes. The guard that applies
// it is helpers/write-guard.ts; `config:check` and `loadAppPack` check the lists.
//
//   "writes": {
//     "always":   [{ "method": "POST", "path": "/api/login", "reason": "signing in changes no data" }],
//     "declared": [{ "method": "PUT", "path": "/api/users/*/theme", "reason": "the case puts it back" }]
//   }
//
// `always` holds in every environment, `declared` only where `allow_writes` is "declared". A path is
// the address's own, from the host on and without the query; `*` stands for one whole segment.

/** The methods that read; every other one is a write. */
export const READ_METHODS = new Set(['GET', 'HEAD', 'OPTIONS']);

export const isWrite = (method) => !READ_METHODS.has(method.toUpperCase());

export const WRITE_LISTS = ['always', 'declared'];
const METHOD = /^[A-Z]+$/;
const ENTRY_KEYS = ['method', 'path', 'reason'];

/** `allow_writes` as a mode: only `true` allows everything, and an unknown value allows nothing. */
export function writeMode(allowWrites) {
  if (allowWrites === true) return 'all';
  return allowWrites === 'declared' ? 'declared' : 'none';
}

/** The entries that hold in a mode; null when there is nothing to check (`all`). */
export function allowedWrites(mode, writes = {}) {
  if (mode === 'all') return null;
  return [...(writes.always ?? []), ...(mode === 'declared' ? (writes.declared ?? []) : [])];
}

// `/api/orders/` and `/api/orders` are one address to nearly every server.
const segmentsOf = (path) => path.replace(/\/+$/, '').split('/').slice(1);

/** An entry's path as the source of a regular expression, for code that runs in the page. */
export function pathPattern(path) {
  const segments = segmentsOf(path).map((segment) =>
    segment === '*' ? '[^/]+' : segment.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'),
  );
  return `^${segments.map((segment) => `/${segment}`).join('')}/*$`;
}

/** Whether one of the entries allows a write; `path` is a URL's pathname. */
export function writeAllowed(entries, method, path) {
  return entries.some(
    (entry) =>
      entry.method === method.toUpperCase() && new RegExp(pathPattern(entry.path)).test(path),
  );
}

function pathProblem(path) {
  if (typeof path !== 'string' || !path.startsWith('/')) return 'path must start with /';
  if (/[\s?#]/.test(path)) return 'path must be a path alone, without a query or a fragment';
  const segments = segmentsOf(path);
  if (segments.length > 0 && segments.every((segment) => /^\**$/.test(segment)))
    return `path "${path}" matches every path of its length; name at least one segment`;
  if (segments.some((segment) => segment !== '*' && segment.includes('*')))
    return `path "${path}" uses * inside a segment; it stands for one whole segment`;
  return null;
}

/** What is wrong with a pack's `writes`, one sentence each; empty when it is valid or absent. */
export function writeListProblems(writes) {
  if (writes === undefined) return [];
  if (writes === null || typeof writes !== 'object' || Array.isArray(writes))
    return ['writes must be an object with the lists always and declared'];
  const problems = Object.keys(writes)
    .filter((key) => !WRITE_LISTS.includes(key))
    .map((key) => `writes has "${key}", which is not one of ${WRITE_LISTS.join(', ')}`);
  for (const list of WRITE_LISTS) {
    const entries = writes[list] ?? [];
    if (!Array.isArray(entries)) {
      problems.push(`writes.${list} must be a list`);
      continue;
    }
    entries.forEach((entry, index) => {
      const at = `writes.${list}[${index}]`;
      if (entry === null || typeof entry !== 'object') {
        problems.push(`${at} must have a method, a path and a reason`);
        return;
      }
      for (const key of Object.keys(entry).filter((k) => !ENTRY_KEYS.includes(k)))
        problems.push(`${at} has "${key}", which is not one of ${ENTRY_KEYS.join(', ')}`);
      if (typeof entry.method !== 'string' || !METHOD.test(entry.method))
        problems.push(`${at}.method must be one method in capitals, such as POST`);
      else if (!isWrite(entry.method))
        problems.push(`${at}.method is ${entry.method}, which reads; reads need no entry`);
      const path = pathProblem(entry.path);
      if (path) problems.push(`${at}.${path}`);
      if (typeof entry.reason !== 'string' || !entry.reason.trim())
        problems.push(`${at}.reason must say why the write is allowed`);
    });
  }
  return problems;
}
