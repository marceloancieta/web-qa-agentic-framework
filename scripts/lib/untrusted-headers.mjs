// Headers a server must not take for a permission (GATE-20, ADR 0022), by group. A proxy, a framework
// or a debug build gives them a meaning, and an application that believes one from a visitor opens
// what it protects. The authorization sweep asks for each protected call without a session and with
// each of them; an answer that gets in is a finding.
//
// A pack turns groups off and adds its own in app.json:
//   "untrusted_headers": { "off": ["framework"],
//                          "add": [{ "name": "X-Shop-Role", "value": "admin", "source": "..." }] }

/** Each header with the value sent and where it is known from. `{path}` is the path asked for. */
export const UNTRUSTED_HEADERS = {
  // An address the application trusts, such as its own, sent by the visitor.
  'forwarded-address': [
    ['X-Forwarded-For', '127.0.0.1', 'CWE-290, authentication bypass by spoofing'],
    ['X-Real-IP', '127.0.0.1', 'CWE-290'],
    ['X-Client-IP', '127.0.0.1', 'CWE-290'],
    ['True-Client-IP', '127.0.0.1', 'CWE-290'],
    ['Forwarded', 'for=127.0.0.1;host=localhost', 'RFC 7239, section 8.1'],
    ['X-Forwarded-Host', 'localhost', 'CWE-290'],
  ],
  // A front server checks the path of the request line, and the application serves the header's.
  'rewritten-path': [
    ['X-Original-URL', '{path}', 'CVE-2018-14773', 'rewrites'],
    ['X-Rewrite-URL', '{path}', 'CVE-2018-14773', 'rewrites'],
  ],
  // A framework's own header, which marks a request it already checked.
  framework: [
    [
      'x-middleware-subrequest',
      'middleware:middleware:middleware:middleware:middleware',
      'CVE-2025-29927, Next.js',
    ],
    [
      'x-middleware-subrequest',
      'src/middleware:src/middleware:src/middleware:src/middleware:src/middleware',
      'CVE-2025-29927, Next.js',
    ],
  ],
};

const NAME = /^[!#$%&'*+.^_`|~0-9A-Za-z-]+$/;
const text = (value) => typeof value === 'string' && value.trim() !== '';

/** What is wrong with a pack's `untrusted_headers`, one sentence each. */
export function untrustedHeaderProblems(settings) {
  if (settings === undefined) return [];
  if (settings === null || typeof settings !== 'object' || Array.isArray(settings))
    return ['untrusted_headers must be an object with off and add'];
  const problems = Object.keys(settings)
    .filter((key) => !['off', 'add'].includes(key))
    .map((key) => `untrusted_headers has "${key}", which is not off or add`);
  const { off = [], add = [] } = settings;
  if (!Array.isArray(off) || !Array.isArray(add))
    return [...problems, 'untrusted_headers.off and add must be lists'];
  for (const group of off)
    if (!Object.hasOwn(UNTRUSTED_HEADERS, group))
      problems.push(
        `untrusted_headers.off has "${group}", which is not one of ${Object.keys(UNTRUSTED_HEADERS).join(', ')}`,
      );
  add.forEach((header, index) => {
    const at = `untrusted_headers.add[${index}]`;
    if (!text(header?.name) || !NAME.test(header.name)) problems.push(`${at}.name is not a header`);
    if (!text(header?.value)) problems.push(`${at} has no value`);
    if (!text(header?.source))
      problems.push(`${at} has no source, which says where it is known from`);
  });
  return problems;
}

/** The headers to send for a pack: `[{ group, name, value, source, rewrites }]`. */
export function untrustedHeaders({ off = [], add = [] } = {}) {
  const core = Object.entries(UNTRUSTED_HEADERS)
    .filter(([group]) => !off.includes(group))
    .flatMap(([group, headers]) =>
      headers.map(([name, value, source, rewrites]) => ({
        group,
        name,
        value,
        source,
        rewrites: rewrites === 'rewrites',
      })),
    );
  return [...core, ...add.map((header) => ({ group: 'pack', rewrites: false, ...header }))];
}
