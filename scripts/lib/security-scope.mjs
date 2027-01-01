// The declared scope of the active security checks (ADR 0022): what a pack's entry in an environment
// of qa-config lets them do, and why one may not start. An active check sends requests the
// application's own pages would not send for that user. scripts/lib/scoped-client.mjs applies it.
//
//   "security_scope": {
//     "hosts": ["https://qa.shop.example", "https://api.qa.shop.example"],
//     "checks": ["authorization", "session", "exposure"],
//     "max_requests_per_minute": 60,
//     "authorization": "SEC-142, approved by the product owner",
//     "expires": "2027-03-31"
//   }
//
// Nothing is assumed: a local application declares its scope too, since a tunnel can make a shared
// one answer on localhost. Production is refused whatever the scope says.

import { isDate } from './production.mjs';

/** The kinds of active check, a closed list: a new one amends ADR 0022. */
export const SCOPE_CHECKS = ['authorization', 'untrusted-headers', 'session', 'exposure'];

const FIELDS = ['hosts', 'checks', 'max_requests_per_minute', 'authorization', 'expires'];

/** The origin of an http or https address, or null. */
export function originOf(address) {
  try {
    const url = new URL(address);
    return ['http:', 'https:'].includes(url.protocol) ? url.origin : null;
  } catch {
    return null;
  }
}

function isMissing(value) {
  if (Array.isArray(value)) return value.length === 0;
  return value === undefined || value === null || String(value).trim() === '';
}

/** What is wrong with a scope as written, whatever the day; empty when it is complete. */
export function scopeShapeProblems(scope) {
  const missing = FIELDS.filter((field) => isMissing(scope?.[field]));
  if (missing.length > 0) return [`security_scope has no ${missing.join(', ')}`];
  const problems = [];
  if (!Array.isArray(scope.hosts)) problems.push('security_scope.hosts is not a list');
  else
    for (const host of scope.hosts)
      if (originOf(host) !== host || host.includes('*'))
        problems.push(
          `security_scope.hosts has "${host}", which is not an exact origin such as https://qa.shop.example`,
        );
  if (!Array.isArray(scope.checks)) problems.push('security_scope.checks is not a list');
  else
    for (const check of scope.checks)
      if (!SCOPE_CHECKS.includes(check))
        problems.push(
          `security_scope.checks has "${check}", which is not one of ${SCOPE_CHECKS.join(', ')}`,
        );
  const rate = scope.max_requests_per_minute;
  if (!Number.isInteger(rate) || rate < 1)
    problems.push('security_scope.max_requests_per_minute is not a whole number of 1 or more');
  if (!isDate(scope.expires))
    problems.push('security_scope.expires is not a date written YYYY-MM-DD');
  return problems;
}

/**
 * Why a check of kind `check` may not start, or null. `baseUrl` is the address the run uses, after
 * the override of its variable, so a run pointed elsewhere is refused before its first request.
 */
export function scopeProblem(
  { production, scope, check, baseUrl },
  today = new Date().toISOString().slice(0, 10),
) {
  if (!SCOPE_CHECKS.includes(check))
    return `"${check}" is not a kind of active check: ${SCOPE_CHECKS.join(', ')}`;
  if (production)
    return 'the environment is production; active security checks never run there, whatever its security_scope says';
  if (!scope)
    return 'it has no security_scope, which says what an active security check may send there and who allowed it';
  const [problem] = scopeShapeProblems(scope);
  if (problem) return problem;
  if (scope.expires < today)
    return `its security_scope expired on ${scope.expires}: renew it with whoever gave ${scope.authorization}`;
  if (!scope.checks.includes(check))
    return `its security_scope does not allow "${check}"; it allows ${scope.checks.join(', ')}`;
  if (!scope.hosts.includes(originOf(baseUrl)))
    return `its base URL ${baseUrl} is outside security_scope.hosts: ${scope.hosts.join(', ')}`;
  return null;
}

/** The lines a report gives of the scope a check ran under. `sent` counts the requests per host. */
export function scopeLines({ environment, pack, check, scope, sent = {} }) {
  const hosts = scope.hosts.map((host) => `${host} (${sent[host] ?? 0} requests)`);
  return [
    `scope: ${check} on ${pack} in ${environment}, allowed by ${scope.authorization} until ${scope.expires}`,
    `  hosts: ${hosts.join(', ')}`,
    `  kinds allowed: ${scope.checks.join(', ')}; at most ${scope.max_requests_per_minute} requests per minute`,
  ];
}
