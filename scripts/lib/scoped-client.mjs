// The one client of the active security checks (ADR 0022). `openScope` refuses a check its pack's
// security_scope does not allow, before anything is sent. What it returns sends only to the hosts of
// the scope, follows redirects one at a time so that none leaves it, keeps the rate across every
// process of a run, and holds writes to `allow_writes` (ADR 0019): a scope allows none by itself.
//
// An answer is an answer: a 401 or a 500 is returned, never retried. `lint-layers`
// (unscoped-request) reports an active check that sends by other means.

import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, rmdirSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { packWrites } from './pack-writes.mjs';
import { activeEnvironment, packEntry } from './qa-config.mjs';
import { originOf, scopeProblem } from './security-scope.mjs';
import { allowedWrites, isWrite, writeAllowed, writeMode } from './write-policy.mjs';

/** A check, or one of its requests, that the scope does not allow. Nothing was sent. */
export class ScopeRefusal extends Error {
  name = 'ScopeRefusal';
}

export const MAX_REDIRECTS = 5;
const REDIRECTS = new Set([301, 302, 303, 307, 308]);
/** Headers that carry a session; they never follow a redirect to another origin. */
const CREDENTIALS = new Set(['authorization', 'cookie', 'proxy-authorization']);
const STALE_LOCK_MS = 10_000;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Where the processes of a run agree on when the next request may leave. */
export function rateFile(root, environment, pack) {
  const key = createHash('sha256').update(`${environment}\n${pack}`).digest('hex').slice(0, 12);
  return join(root, 'reports', 'security', `.rate-${key}`);
}

// A folder is made by one process only, on every system; one left by a killed process goes stale.
async function withLock(file, work) {
  const lock = `${file}.lock`;
  mkdirSync(dirname(file), { recursive: true });
  for (;;) {
    try {
      mkdirSync(lock);
      break;
    } catch (error) {
      // Windows answers EPERM while another process is removing the folder.
      if (!['EEXIST', 'EPERM', 'EBUSY'].includes(error.code)) throw error;
      try {
        if (Date.now() - statSync(lock).mtimeMs > STALE_LOCK_MS) rmdirSync(lock);
      } catch {
        // Somebody else removed it first.
      }
      await sleep(5);
    }
  }
  try {
    return work();
  } finally {
    rmdirSync(lock);
  }
}

/** Wait for this request's turn: turns are spread evenly over the minute, among all processes. */
export async function takeTurn(file, perMinute, { now = Date.now, wait = sleep } = {}) {
  const at = await withLock(file, () => {
    let next = 0;
    try {
      next = Number(readFileSync(file, 'utf8')) || 0;
    } catch {
      // The first request of all.
    }
    const turn = Math.max(now(), next);
    writeFileSync(file, String(turn + 60_000 / perMinute));
    return turn;
  });
  const delay = at - now();
  if (delay > 0) await wait(delay);
}

const withoutCredentials = (headers) =>
  Object.fromEntries(
    Object.entries(headers).filter(([name]) => !CREDENTIALS.has(name.toLowerCase())),
  );

/**
 * Open the scope of `pack` in the active environment for a check of kind `check`, or throw a
 * ScopeRefusal. Returns `{ environment, pack, check, scope, baseUrl, sent, send }`; `sent` counts
 * the requests that left, per host.
 *
 * `send(method, address, { headers, body, redirect, timeoutMs })` takes an address, or a path of the
 * base URL, and answers `{ status, url, headers, text }`. With `redirect: false` it returns the
 * redirect itself.
 */
export function openScope({
  root,
  pack,
  check,
  env = process.env,
  today,
  fetchImpl = fetch,
  turn = takeTurn,
}) {
  const { production } = activeEnvironment(root, env);
  const { source, environment, entry, baseUrl } = packEntry(pack, root, env);
  const scope = entry.security_scope;
  const problem = scopeProblem({ production, scope, check, baseUrl }, today);
  if (problem)
    throw new ScopeRefusal(
      `${source}: pack "${pack}" in "${environment}": ${problem} (app.environments.${environment}.packs.${pack}.security_scope).`,
    );
  const writes = allowedWrites(writeMode(entry.allow_writes), packWrites(root, pack));
  const sent = {};
  const file = rateFile(root, environment, pack);

  // The path only: a query may hold a value the evidence must not keep.
  const allow = (method, url) => {
    const origin = originOf(url.href);
    if (!scope.hosts.includes(origin))
      throw new ScopeRefusal(
        `${method} ${url.origin}${url.pathname} is outside the security_scope of "${pack}": ${scope.hosts.join(', ')}. It was not sent.`,
      );
    if (isWrite(method) && writes && !writeAllowed(writes, method, url.pathname))
      throw new ScopeRefusal(
        `${method} ${url.pathname} is a write that allow_writes does not let "${pack}" send in "${environment}". It was not sent.`,
      );
    return origin;
  };

  async function send(method, address, options = {}) {
    const { redirect = true, timeoutMs = 30_000 } = options;
    let { headers = {}, body } = options;
    let verb = method.toUpperCase();
    let url = new URL(address, `${baseUrl}/`);
    for (let hops = 0; ; hops += 1) {
      const origin = allow(verb, url);
      await turn(file, scope.max_requests_per_minute);
      sent[origin] = (sent[origin] ?? 0) + 1;
      const response = await fetchImpl(url.href, {
        method: verb,
        headers,
        body,
        redirect: 'manual',
        signal: AbortSignal.timeout(timeoutMs),
      });
      const location = response.headers.get('location');
      if (!redirect || !REDIRECTS.has(response.status) || !location)
        return {
          status: response.status,
          url: url.href,
          headers: response.headers,
          text: await response.text(),
        };
      await response.body?.cancel();
      if (hops === MAX_REDIRECTS)
        throw new Error(`${verb} ${url.pathname} was redirected more than ${MAX_REDIRECTS} times.`);
      const next = new URL(location, url);
      if (next.origin !== url.origin) headers = withoutCredentials(headers);
      // As a browser does: 303 always reads, and 301 and 302 turn a POST into a GET.
      const reads =
        (response.status === 303 && verb !== 'HEAD') ||
        ([301, 302].includes(response.status) && verb === 'POST');
      if (reads) {
        verb = 'GET';
        body = undefined;
      }
      url = next;
    }
  }

  return { environment, pack, check, scope, baseUrl, sent, send };
}
