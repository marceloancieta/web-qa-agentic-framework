// The rules of ZAP that attack, run by the lane `zap-active` alone (ADR 0011): injection, traversal
// and server-side requests, from those in the pinned image. Both ZAP lanes share a pack's
// zap-known.json, and this list says whose an entry is.

/** The rule of ZAP whose work the lane's witness does: the image has no rule for it. */
export const SERVER_SIDE_REQUEST = '40046';

/** The id ZAP gives every rule written as a script. */
export const SCRIPT_RULE = '50000';

/** The rules the scan turns on, by plugin id. Every other one stays off. */
export const ATTACKS = {
  6: 'Path Traversal',
  40003: 'CRLF Injection',
  40009: 'Server Side Include',
  40012: 'Cross Site Scripting (Reflected)',
  40014: 'Cross Site Scripting (Persistent)',
  40016: 'Cross Site Scripting (Persistent) - Prime',
  40017: 'Cross Site Scripting (Persistent) - Spider',
  40018: 'SQL Injection',
  40019: 'SQL Injection - MySQL (Time Based)',
  40021: 'SQL Injection - Oracle (Time Based)',
  40022: 'SQL Injection - PostgreSQL (Time Based)',
  40027: 'SQL Injection - MsSQL (Time Based)',
  90017: 'XSLT Injection',
  90019: 'Server Side Code Injection',
  90020: 'Remote OS Command Injection',
  90021: 'XPath Injection',
  90023: 'XML External Entity Attack',
  90035: 'Server Side Template Injection',
  90037: 'Remote OS Command Injection (Time Based)',
};

/** Whether an alert or an entry of `plugin` belongs to the active lane. */
export const isActiveRule = (plugin) =>
  Object.hasOwn(ATTACKS, String(plugin)) || String(plugin) === SERVER_SIDE_REQUEST;
