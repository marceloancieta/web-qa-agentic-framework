// What a server should not hand out, and how each thing is recognised (A02 of the OWASP Top 10
// 2025, security misconfiguration). The list is short and reviewed on purpose: it asks for what is
// left behind by accident, not for everything a scanner knows.
//
// An address is a finding only when its answer holds what the file would hold, so an application
// that answers 200 with its own page to every address has none. `kind` is what the report keeps;
// the content never leaves the function that reads it.

const SQL = /^\s*(?:--\s*(?:MySQL|PostgreSQL|MariaDB)|CREATE TABLE|INSERT INTO|DROP TABLE)/im;
const SQLITE = /^SQLite format 3/;
const LISTING = /<title>\s*(?:Index of|listing directory|Directory listing)/i;

/** Whether a text is an HTML page. The comments before it are skipped one by one, in linear time. */
function isPage(text) {
  let start = 0;
  const skipSpace = () => {
    while (/\s/.test(text[start] ?? '')) start += 1;
  };
  skipSpace();
  while (text.startsWith('<!--', start)) {
    const end = text.indexOf('-->', start + 4);
    if (end === -1) return false;
    start = end + 3;
    skipSpace();
  }
  return /^(?:<!doctype html|<html)/i.test(text.slice(start, start + 20));
}

/** Settings written as `NAME=value`, and no page that happens to show one. */
const isSettings = (text) => !isPage(text) && /^\s*(?:export\s+)?[A-Z][A-Z0-9_]*\s*=/m.test(text);
const holds = (pattern) => (text) => pattern.test(text);
const notAPage = (pattern) => (text) => !isPage(text) && pattern.test(text);

/**
 * `{ path, kind, found, large }`: the address, what it would be, whether a text is that, and whether
 * the file can be so large that only its first bytes are asked for.
 */
export const EXPOSED_PATHS = [
  ...['/.env', '/.env.local', '/.env.production', '/.env.bak'].map((path) => ({
    path,
    kind: 'environment file',
    found: isSettings,
  })),
  {
    path: '/.git/HEAD',
    kind: 'git repository',
    found: notAPage(/^(?:ref: refs\/|[0-9a-f]{40}\s*$)/),
  },
  { path: '/.git/config', kind: 'git repository', found: notAPage(/^\s*\[core\]/m) },
  { path: '/.svn/wc.db', kind: 'subversion repository', found: holds(SQLITE), large: true },
  { path: '/.hg/requires', kind: 'mercurial repository', found: notAPage(/^(?:revlogv1|store)$/m) },
  { path: '/.DS_Store', kind: 'folder index', found: (text) => text.slice(0, 16).includes('Bud1') },
  { path: '/.htpasswd', kind: 'password file', found: notAPage(/^[^\s:]+:(?:\$|\{SHA\})/m) },
  ...['/backup.sql', '/dump.sql', '/database.sql'].map((path) => ({
    path,
    kind: 'database dump',
    found: notAPage(SQL),
    large: true,
  })),
  { path: '/database.sqlite', kind: 'database file', found: holds(SQLITE), large: true },
  ...['/backup.zip', '/site.zip'].map((path) => ({
    path,
    kind: 'backup',
    found: (text) => text.startsWith('PK\u0003\u0004'),
    large: true,
  })),
  ...['/backup/', '/uploads/', '/ftp/'].map((path) => ({
    path,
    kind: 'folder listing',
    found: holds(LISTING),
  })),
  {
    path: '/phpinfo.php',
    kind: 'debug page',
    found: holds(/<title>[^<]*phpinfo\(\)/i),
  },
  { path: '/server-status', kind: 'status page', found: holds(/Apache Server Status for/i) },
  {
    path: '/actuator/env',
    kind: 'debug page',
    found: notAPage(/"propertySources"\s*:/),
  },
  {
    path: '/debug/pprof/',
    kind: 'debug page',
    found: holds(/Types of profiles available/i),
  },
  { path: '/metrics', kind: 'metrics', found: notAPage(/^# (?:HELP|TYPE) \S+/m) },
  {
    path: '/rails/info/properties',
    kind: 'debug page',
    found: holds(/Rails version[\s\S]*Ruby version/i),
  },
  { path: '/trace.axd', kind: 'debug page', found: holds(/Application Trace/) },
];

/** Whether a text is the source map of a script: with it, anybody reads the original source. */
export function isSourceMap(text) {
  return (
    !isPage(text) && /"version"\s*:\s*3\b/.test(text) && /"(?:mappings|sources)"\s*:/.test(text)
  );
}

/** The scripts of a page that come from its own origin, as addresses without their query. */
export function ownScripts(html, pageUrl) {
  const found = [...html.matchAll(/<(?:script|link)\b[^>]*?\b(?:src|href)=["']?([^"'\s>]+)/gi)]
    .map(([, address]) => new URL(address, pageUrl))
    .filter((url) => url.origin === new URL(pageUrl).origin && /\.m?js$/.test(url.pathname))
    .map((url) => `${url.origin}${url.pathname}`);
  return [...new Set(found)];
}

const TRACES = [
  /^\s*at .+[:(][^()\n]*:\d+(?::\d+)?\)?\s*$/m, // JavaScript, Java, .NET
  /Traceback \(most recent call last\)/, // Python
  /\.rb:\d+:in\s/, // Ruby
  /\.php(?: on line |:|\()\d+/, // PHP
];
const PRODUCT =
  /\b(Express|nginx|Apache(?:\/|-| Tomcat)|PHP|Tomcat|Jetty|Rails|Django|Werkzeug|Microsoft-IIS|ASP\.NET|Node\.js|OpenSSL)[ /^~v-]*\d+\.\d+/i;

const NEW_LINE = /^(?:br|li|p|div|tr|pre|h\d)\b/i;

/** The text a reader of the page sees, with its line breaks. */
function readable(html) {
  const [before, ...parts] = html.split('<');
  const texts = parts.map((part) => {
    const end = part.indexOf('>');
    if (end === -1) return part;
    return (NEW_LINE.test(part) ? '\n' : '') + part.slice(end + 1);
  });
  return [before, ...texts].join('').replaceAll('&nbsp;', ' ');
}

/** What an error page tells about the server: `stack trace`, `product version`, both or none. */
export function errorPageLeaks(text, headers = new Headers()) {
  const seen = readable(text);
  const named = [headers.get('server'), headers.get('x-powered-by')].filter(Boolean).join('\n');
  return [
    ...(TRACES.some((trace) => trace.test(seen)) ? ['stack trace'] : []),
    ...(PRODUCT.test(seen) || PRODUCT.test(named) ? ['product version'] : []),
  ];
}
