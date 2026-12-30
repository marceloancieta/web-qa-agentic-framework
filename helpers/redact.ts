// Redaction for anything that becomes evidence: attachments, HAR files, logged values. Keys are
// matched by name at any depth, case-insensitively, and treated one of two ways:
//   secret   - credentials and session material; the value is replaced by a fixed mask.
//   identity - values that are not secret but identify a person (email, postal address, user
//              id); the value becomes a stable pseudonym, so it still correlates across one run
//              without being readable.
// A `{ name, value }` pair, the shape browser storage, cookies and headers have in a saved state,
// is treated by its name, and a string that holds JSON is redacted inside.
// Secret key names have a built-in baseline; each pack adds its own in app.json (`secret_keys`,
// `identity_fields`). Free text cannot be read by key, so it is scrubbed of the secret values the
// run knows about (the actors' passwords, tokens returned by a login) and of what the pack's
// `evidence_patterns` match.
//
// This module imports nothing of the repository: scripts/lib/summary-provider.mjs loads it alone.

import { createHmac, randomBytes } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';

export const MASK = '***';
export const SALT_VARIABLE = 'QA_ANON_SALT';

const SECRET_KEY = /pass(word)?|secret|token|authorization|cookie|session|credential|api[-_]?key/i;

/** A format the evidence must hide (`evidence_patterns` in app.json); the mask shows its name. */
export interface EvidencePattern {
  name: string;
  /** The source of a regular expression. */
  pattern: string;
  /** Flags of the expression among `i`, `m`, `s` and `u`. */
  flags?: string;
}

export interface RedactionPolicy {
  /** Extra secret key names, such as a custom session header. */
  secretKeys?: readonly string[];
  /** Keys whose values identify a person; pseudonymized rather than masked. */
  identityFields?: readonly string[];
  /** Secret values known to this run, removed from free text wherever they appear. */
  knownSecrets?: readonly string[];
  /** Formats hidden wherever they appear, whoever the value belongs to. */
  patterns?: readonly EvidencePattern[];
}

// One salt per run, shared by the workers through the environment and never printed, so the
// pseudonym of a short value (a postcode) cannot be reversed by trying every candidate.
let fallbackSalt: string | undefined;
function salt(): string {
  const fromEnv = process.env[SALT_VARIABLE];
  if (fromEnv) return fromEnv;
  fallbackSalt ??= randomBytes(16).toString('hex');
  return fallbackSalt;
}

/** A stable, non-reversible stand-in for `value` within one run. */
export function pseudonym(value: unknown): string {
  const digest = createHmac('sha256', salt()).update(String(value)).digest('hex');
  return `anon:${digest.slice(0, 12)}`;
}

export type Treatment = 'secret' | 'identity' | 'keep';

/** How a policy treats the value of each key. */
export function classifier(
  policy: Pick<RedactionPolicy, 'secretKeys' | 'identityFields'>,
): (key: string) => Treatment {
  const secrets = new Set((policy.secretKeys ?? []).map((key) => key.toLowerCase()));
  const identities = new Set((policy.identityFields ?? []).map((key) => key.toLowerCase()));
  return (key) => {
    const name = key.toLowerCase();
    if (SECRET_KEY.test(key) || secrets.has(name)) return 'secret';
    if (identities.has(name)) return 'identity';
    return 'keep';
  };
}

/** A part of a text to replace, and what replaces it. */
export interface Span {
  start: number;
  end: number;
  mask: string;
}

/** What replaces a match of the pattern: the mask with the pattern's name in it. */
export const patternMask = (name: string): string => `***${name}***`;

const compiled = new Map<string, { find: RegExp; whole: RegExp }>();
function compile({ pattern, flags = '' }: EvidencePattern) {
  const key = `${flags}/${pattern}`;
  let entry = compiled.get(key);
  if (!entry) {
    entry = {
      find: new RegExp(pattern, `g${flags}`),
      whole: new RegExp(`^(?:${pattern})$`, flags),
    };
    compiled.set(key, entry);
  }
  return entry;
}

// A pattern that retries from every position (`\w+@`) takes time with the square of an unbroken
// text, and evidence holds files of megabytes. Long texts are read in overlapping windows, which
// bounds that cost; a value longer than the overlap can be missed where two windows meet. A run
// this long without a break is encoded data (base64, a hash), not a value anyone reads.
const WINDOW = 4096;
const OVERLAP = 256;
const ENCODED = /[A-Za-z0-9+/_=-]{1000,}/g;
const BREAK = /[\s"'<>,;&(){}[\]]/;

function* windows(text: string, from: number, to: number): Generator<[number, number]> {
  let start = from;
  while (to - start > WINDOW) {
    const end = start + WINDOW;
    yield [start, end];
    start = end - OVERLAP;
    // Start after a break, so a window does not begin in the middle of a value.
    for (let at = start; at < end; at += 1) {
      if (BREAK.test(text[at] as string)) {
        start = at + 1;
        break;
      }
    }
  }
  yield [start, to];
}

function* readable(text: string): Generator<[number, number]> {
  let from = 0;
  if (text.length > WINDOW) {
    for (const run of text.matchAll(ENCODED)) {
      yield* windows(text, from, run.index);
      from = run.index + run[0].length;
    }
  }
  yield* windows(text, from, text.length);
}

/** Every match of the patterns in `text`. */
export function patternSpans(text: string, patterns: readonly EvidencePattern[]): Span[] {
  if (patterns.length === 0 || text.length === 0) return [];
  const spans: Span[] = [];
  for (const [from, to] of readable(text)) {
    const part = from === 0 && to === text.length ? text : text.slice(from, to);
    for (const pattern of patterns) {
      for (const match of part.matchAll(compile(pattern).find)) {
        if (match[0].length === 0) continue;
        const start = from + match.index;
        spans.push({ start, end: start + match[0].length, mask: patternMask(pattern.name) });
      }
    }
  }
  return spans;
}

/** The mask of the first pattern that `value` is an instance of as a whole, or null. */
export function wholePattern(value: string, patterns: readonly EvidencePattern[]): string | null {
  const found = patterns.find((pattern) => compile(pattern).whole.test(value));
  return found ? patternMask(found.name) : null;
}

/** Spans in order, those that overlap joined under the mask of the first. */
export function joinSpans(spans: readonly Span[]): Span[] {
  const ordered = [...spans].sort((a, b) => a.start - b.start || b.end - a.end);
  const joined: Span[] = [];
  for (const span of ordered) {
    const last = joined.at(-1);
    if (last && span.start < last.end) last.end = Math.max(last.end, span.end);
    else joined.push({ ...span });
  }
  return joined;
}

function maskPatterns(text: string, patterns: readonly EvidencePattern[]): string {
  let out = '';
  let at = 0;
  for (const span of joinSpans(patternSpans(text, patterns))) {
    out += text.slice(at, span.start) + span.mask;
    at = span.end;
  }
  return out + text.slice(at);
}

/**
 * `text` with every known secret value replaced by the mask and every match of a pattern by the
 * pattern's mask. Known values shorter than 4 are ignored.
 */
export function redactText(text: string, policy: RedactionPolicy = {}): string {
  const secrets = [...new Set(policy.knownSecrets ?? [])]
    .filter((secret) => secret.length >= 4)
    .sort((a, b) => b.length - a.length);
  const scrubbed = secrets.reduce((current, secret) => current.split(secret).join(MASK), text);
  return maskPatterns(scrubbed, policy.patterns ?? []);
}

/** The object or array a string holds as JSON, or undefined when it holds none. */
export function jsonIn(text: string): object | undefined {
  if (!/^\s*[[{]/.test(text)) return undefined;
  try {
    return JSON.parse(text) as object;
  } catch {
    return undefined;
  }
}

/**
 * A deep copy of `value`: secrets masked, identity values pseudonymized, known secrets and pattern
 * matches scrubbed.
 */
export function redact(value: unknown, policy: RedactionPolicy = {}): unknown {
  const classify = classifier(policy);
  const patterns = policy.patterns ?? [];
  const treatmentOf = (key: string, inherited: Treatment): Treatment => {
    const own = classify(key);
    return own === 'keep' ? inherited : own;
  };
  const text = (node: string): string => {
    const inner = jsonIn(node);
    if (inner) {
      const before = JSON.stringify(inner);
      const after = JSON.stringify(walk(inner, 'keep'));
      // Written again only when something in it was hidden, so other JSON keeps its layout.
      if (after !== before) return after;
    }
    return redactText(node, policy);
  };
  const walk = (node: unknown, treatment: Treatment): unknown => {
    if (treatment === 'secret') return MASK;
    if (Array.isArray(node)) return node.map((item) => walk(item, treatment));
    if (node !== null && typeof node === 'object') {
      // The value of a pair is known by the pair's name, not by the word "value".
      const pair = 'value' in node && 'name' in node && typeof node.name === 'string';
      const named = pair ? classify(node.name as string) : 'keep';
      return Object.fromEntries(
        Object.entries(node).map(([key, child]) => {
          const own = key === 'value' && named !== 'keep' ? named : treatmentOf(key, treatment);
          return [key, walk(child, own)];
        }),
      );
    }
    if (treatment === 'identity' && node !== null) return pseudonym(node);
    if (typeof node === 'string') return text(node);
    if (typeof node === 'number') return wholePattern(String(node), patterns) ?? node;
    return node;
  };
  return walk(value, 'keep');
}

/** `url` with sensitive query values treated the same way. Unparseable input comes back as is. */
export function redactUrl(url: string, policy: RedactionPolicy = {}): string {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return redactText(url, policy);
  }
  const classify = classifier(policy);
  for (const key of [...parsed.searchParams.keys()]) {
    const treatment = classify(key);
    if (treatment === 'secret') parsed.searchParams.set(key, MASK);
    if (treatment === 'identity') {
      parsed.searchParams.set(key, pseudonym(parsed.searchParams.get(key)));
    }
  }
  return redactText(parsed.toString(), policy);
}

interface HarHeader {
  name: string;
  value: string;
}
interface HarBody {
  text?: string;
}
interface HarEntry {
  request: { url: string; headers: HarHeader[]; cookies?: unknown[]; postData?: HarBody };
  response: { headers: HarHeader[]; cookies?: unknown[]; content?: HarBody };
}

function redactHeaders(headers: HarHeader[], policy: RedactionPolicy): HarHeader[] {
  const classify = classifier(policy);
  return headers.map((header) =>
    classify(header.name) === 'secret'
      ? { ...header, value: MASK }
      : { ...header, value: redactText(header.value, policy) },
  );
}

/** A body's text: JSON is redacted by key, anything else is scrubbed of known secrets. */
function redactBody(body: HarBody | undefined, policy: RedactionPolicy): HarBody | undefined {
  if (!body?.text) return body;
  try {
    return { ...body, text: JSON.stringify(redact(JSON.parse(body.text), policy)) };
  } catch {
    return { ...body, text: redactText(body.text, policy) };
  }
}

/**
 * A HAR archive with headers, cookies, query values and bodies redacted, so a recording can be
 * kept as a mock source without carrying a session.
 */
export function redactHar<T extends { log: { entries: HarEntry[] } }>(
  har: T,
  policy: RedactionPolicy = {},
): T {
  const entries = har.log.entries.map((entry) => ({
    ...entry,
    request: {
      ...entry.request,
      url: redactUrl(entry.request.url, policy),
      headers: redactHeaders(entry.request.headers, policy),
      cookies: [],
      postData: redactBody(entry.request.postData, policy),
    },
    response: {
      ...entry.response,
      headers: redactHeaders(entry.response.headers, policy),
      cookies: [],
      content: redactBody(entry.response.content, policy),
    },
  }));
  return { ...har, log: { ...har.log, entries } };
}

/** Redact a HAR file in place. */
export function redactHarFile(path: string, policy: RedactionPolicy = {}): void {
  const har = JSON.parse(readFileSync(path, 'utf8')) as { log: { entries: HarEntry[] } };
  writeFileSync(path, JSON.stringify(redactHar(har, policy), null, 2));
}
