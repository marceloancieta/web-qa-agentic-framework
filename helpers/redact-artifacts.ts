// Removing what a run must hide from what Playwright and the reporters write. Evidence the framework
// attaches is redacted as it is made (helpers/evidence.ts), but Playwright writes some on its own:
// the failure context prints the value of a password field, a trace keeps the saved state its
// context opened with, every typed text and the DOM of each step, and the HTML report and the
// Allure results copy both. This hides three things in them, and leaves every other byte as it was:
//
//   secrets   values the run knows, wherever they appear
//   keyed     values that are ordinary text on their own, beside the key they were stored under
//             (helpers/storage-secrets.ts says which)
//   patterns  the formats the packs declare (`evidence_patterns`), in what the page or the case
//             wrote; code, the report's own pages, identifiers and numbers of the evidence format
//             (a time, a file's hash) are left alone, so a trace still opens
//
// It reads text files, zip archives (traces, blob reports), the report data the HTML report embeds
// as base64 and the attachments a JSON report holds as base64. A text is compared as it reads: JSON
// is decoded however many times it was escaped, the colour codes of an assertion's diff and the
// inline elements of a page do not split a value. Pictures and videos cannot be read:
// QA_PAGE_EVIDENCE=off keeps them from being taken (helpers/page-evidence.ts).

import { isUtf8 } from 'node:buffer';
import { existsSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { basename, extname, join, relative } from 'node:path';
import AdmZip from 'adm-zip';
import { escapeRegExp } from '../scripts/lib/text.mjs';
import {
  jsonIn,
  joinSpans,
  MASK,
  patternSpans,
  wholePattern,
  type EvidencePattern,
  type Span,
} from './redact';
import { MINIMUM_LENGTH, type KeyedValue } from './run-secrets';

export interface Hidden {
  secrets?: readonly string[];
  keyed?: readonly KeyedValue[];
  patterns?: readonly EvidencePattern[];
}

export interface RedactionReport {
  /** Files (and archive entries) that held something to hide. */
  redacted: string[];
  /**
   * Files that could not be redacted, with the reason and whether they were removed: one left in
   * place may still hold it.
   */
  failed: string[];
}

/** One file, or one entry of an archive. */
interface Evidence {
  /** Its path from the folder or the archive that holds it. */
  name: string;
  /** How the report names it. */
  where: string;
  archived?: boolean;
}

/** How one text is read. */
interface Reading {
  /** Whether the patterns apply to it. */
  patterns: boolean;
  /** The evidence format's own JSON, whose identifiers and numbers are not page data. */
  own: boolean;
  /** A page's HTML, where inline elements may split a value. */
  html?: boolean;
}

const TEXT_EXTENSIONS = new Set([
  '.md',
  '.txt',
  '.json',
  '.jsonl',
  '.html',
  '.xml',
  '.log',
  '.trace',
  '.network',
  '.har',
  '.yml',
]);
const LINES = new Set(['.trace', '.network', '.jsonl']);
const CODE = new Set(['.js', '.mjs', '.cjs', '.ts', '.tsx', '.jsx', '.css', '.map', '.stacks']);
/** The pages of the HTML report and of the trace viewer it carries. */
const REPORT_PAGES = new Set(['index.html', 'uiMode.html', 'snapshot.html']);
/** Where the evidence keeps what the page sent and what a case attached. */
const PAGE_FOLDER = /(?:^|[\\/])(?:resources|attachments|data)[\\/]/;
const ATTACHMENT_NAME = /-attachment(?:\.\w+)?$/;
const isPageData = (path: string) => PAGE_FOLDER.test(path) || ATTACHMENT_NAME.test(path);
const EMBEDDED_ZIP = /data:application\/zip;base64,([A-Za-z0-9+/=]+)/g;
const BASE64 = /^[A-Za-z0-9+/]{8,}={0,2}$/;
const BASE64_KEYS = new Set(['body', 'base64']);
const NUMBER = /-?\d+(?:\.\d+)?(?:[eE][+-]?\d+)?/g;
/** `call@12`, `page@<hash>`, `resources/<hash>.json`, a uuid: names the evidence refers to. */
const IDENTIFIER =
  /^(?:[\w-]+@\d+|(?:[\w-]+[/@])*(?:(?=\d*[a-f])[0-9a-f]{20,}|[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12})(?:[-:.][\w.:-]*)?)$/;
const COLOUR = new RegExp(`(${String.fromCharCode(27)}\\[[0-9;]*m)`);
const INLINE_TAGS =
  'a|abbr|b|bdi|bdo|cite|code|data|em|font|i|mark|q|s|small|span|strong|sub|sup|time|u|wbr';
const INLINE = new RegExp(`(</?(?:${INLINE_TAGS})\\b[^<>]*>)`, 'i');
const INLINE_ELEMENTS = new Set(INLINE_TAGS.toUpperCase().split('|'));

const jsonEscaped = (text: string): string => JSON.stringify(text).slice(1, -1);
const htmlEscaped = (text: string): string =>
  text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** The forms a secret takes in text: as typed, and as a URL, a form body, JSON or HTML writes it. */
function forms(secret: string): string[] {
  const escaped = jsonEscaped(secret);
  return [
    secret,
    encodeURIComponent(secret),
    encodeURIComponent(secret).replace(/%20/g, '+'),
    escaped,
    jsonEscaped(escaped),
    htmlEscaped(secret),
    htmlEscaped(secret).replace(/'/g, '&#39;'),
  ];
}

/**
 * Finds every form of every secret in a text, the longest where several begin; null without any. A
 * suite signs in hundreds of times, so its secrets have thousands of forms: they are looked up by how
 * they begin, since one expression that names them all tries each at every character.
 */
function secretFinder(secrets: readonly string[]): ((text: string) => Span[]) | null {
  const all = [...new Set(secrets.flatMap(forms))]
    .filter((form) => form.length >= MINIMUM_LENGTH)
    .sort((a, b) => b.length - a.length);
  if (all.length === 0) return null;
  const byStart = new Map<string, string[]>();
  const first = new Set<number>();
  for (const form of all) {
    const start = form.slice(0, MINIMUM_LENGTH);
    byStart.set(start, [...(byStart.get(start) ?? []), form]);
    first.add(form.charCodeAt(0));
  }
  const isDigit = (char: string | undefined) => char !== undefined && char >= '0' && char <= '9';
  // Digits alone are looked for as a whole number, never inside a longer one such as a time.
  const isWhole = (text: string, form: string, at: number) =>
    !/^\d+$/.test(form) || (!isDigit(text[at - 1]) && !isDigit(text[at + form.length]));
  return (text) => {
    const spans: Span[] = [];
    for (let at = 0; at <= text.length - MINIMUM_LENGTH; at += 1) {
      if (!first.has(text.charCodeAt(at))) continue;
      const form = byStart
        .get(text.slice(at, at + MINIMUM_LENGTH))
        ?.find((candidate) => text.startsWith(candidate, at) && isWhole(text, candidate, at));
      if (!form) continue;
      spans.push({ start: at, end: at + form.length, mask: MASK });
      at += form.length - 1;
    }
    return spans;
  };
}

/**
 * The replacements that hide a key's values beside it, at any depth of JSON escaping: a
 * `{ name, value }` pair, an object member or a `["key","value"]` entry, and `key=value`.
 */
function keyedReplacements(key: string, values: readonly string[]): [RegExp, string][] {
  const q = '\\\\*"';
  const k = escapeRegExp(key);
  const anyOf = (texts: readonly string[]) =>
    `(?:${[...new Set(texts)].map(escapeRegExp).join('|')})`;
  const v = anyOf(
    values.flatMap((value) => [value, jsonEscaped(value), jsonEscaped(jsonEscaped(value))]),
  );
  // White space, also as an escaped line break of JSON inside JSON.
  const s = '(?:\\s|\\\\+[nrt])*';
  const pair = `name${q}${s}:${s}${q}${k}${q}${s},${s}${q}value${q}${s}:${s}`;
  const member = `(?<=")${k}${q}${s}[:,]${s}`;
  const cookie = `(?<![\\w-])${escapeRegExp(encodeURIComponent(key))}=`;
  return [
    [new RegExp(`(${pair}${q})${v}(?=${q})`, 'g'), `$1${MASK}`],
    [new RegExp(`(${member}${q})${v}(?=${q})`, 'g'), `$1${MASK}`],
    // A bare value (a number, a flag) becomes null, which is JSON at any depth of escaping.
    [new RegExp(`(${pair})${v}(?=\\s*[,}\\]\\\\])`, 'g'), '$1null'],
    [new RegExp(`(${member})${v}(?=\\s*[,}\\]\\\\])`, 'g'), '$1null'],
    [
      new RegExp(`(${cookie})${anyOf(values.map(encodeURIComponent))}(?![\\w%-])`, 'g'),
      `$1${MASK}`,
    ],
  ];
}

/** The position of the quote that closes the string opened at `open`, or -1. */
function closingQuote(text: string, open: number): number {
  let at = open;
  for (;;) {
    at = text.indexOf('"', at + 1);
    if (at === -1) return -1;
    let before = at - 1;
    while (text[before] === '\\') before -= 1;
    if ((at - before) % 2 === 1) return at;
  }
}

/** A text node of a DOM snapshot: where it is held. */
interface Slot {
  holder: unknown[];
  index: number;
}

/** The runs of text nodes that read as one text: those with only inline elements between them. */
function textRuns(html: unknown): Slot[][] {
  const runs: Slot[][] = [[]];
  const cut = () => runs.push([]);
  const visit = (node: unknown): void => {
    // `[[n, m]]` stands for a node of an earlier snapshot, which was redacted in its own.
    if (!Array.isArray(node) || typeof node[0] !== 'string') return void cut();
    const tag = node[0].toUpperCase();
    if (tag === 'SCRIPT' || tag === 'STYLE') return void cut();
    const inline = INLINE_ELEMENTS.has(tag);
    if (!inline) cut();
    const first = typeof node[1] === 'object' && !Array.isArray(node[1]) ? 2 : 1;
    for (let index = first; index < node.length; index += 1) {
      if (typeof node[index] === 'string') runs.at(-1)?.push({ holder: node, index });
      else visit(node[index]);
    }
    if (!inline) cut();
  };
  visit(html);
  return runs.filter((run) => run.length > 1);
}

/** What hides `hidden` in one text or archive. */
function scrubber(hidden: Hidden) {
  const secrets = hidden.secrets ?? [];
  const patterns = hidden.patterns ?? [];
  const known = secretFinder(secrets);
  const digits = new Set(secrets.filter((secret) => /^\d{6,}$/.test(secret)));
  const valuesOf = new Map<string, string[]>();
  for (const { key, value } of hidden.keyed ?? [])
    valuesOf.set(key, [...(valuesOf.get(key) ?? []), value]);
  const keyed = [...valuesOf].flatMap(([key, values]) => keyedReplacements(key, values));

  const spansOf = (text: string, withPatterns: boolean): Span[] => {
    const spans = withPatterns ? patternSpans(text, patterns) : [];
    if (known) spans.push(...known(text));
    return joinSpans(spans);
  };

  /** Parts that read as one text, with what they hide masked where it begins; null if nothing. */
  const parts = (texts: readonly string[], withPatterns: boolean): string[] | null => {
    const spans = spansOf(texts.join(''), withPatterns);
    if (spans.length === 0) return null;
    let offset = 0;
    return texts.map((text) => {
      const [from, to] = [offset, offset + text.length];
      offset = to;
      let out = '';
      let at = from;
      for (const { start, end, mask } of spans) {
        if (end <= from || start >= to) continue;
        out += text.slice(at - from, Math.max(start, from) - from);
        if (start >= from) out += mask;
        at = Math.min(end, to);
      }
      return out + text.slice(at - from);
    });
  };

  const plain = (text: string, reading: Reading): string => {
    const split = (separator: RegExp): string => {
      // The odd pieces are the separators, which the rest is read without.
      const pieces = text.split(separator);
      const texts = pieces.filter((_, index) => index % 2 === 0);
      const scrubbed = parts(texts, reading.patterns) ?? texts;
      return pieces
        .map((piece, index) =>
          index % 2 === 0 ? scrubbed[index / 2] : (parts([piece], reading.patterns)?.[0] ?? piece),
        )
        .join('');
    };
    return split(reading.html ? INLINE : COLOUR);
  };

  /** Base64 of a text (an attachment inside a report), scrubbed; null when it holds none. */
  const embedded = (value: string): string | null => {
    if (value.length % 4 !== 0 || !BASE64.test(value)) return null;
    const bytes = Buffer.from(value, 'base64');
    if (bytes.includes(0) || !isUtf8(bytes)) return null;
    const text = bytes.toString('utf8');
    const scrubbed = content(text, { patterns: true, own: false });
    return scrubbed === text ? value : Buffer.from(scrubbed, 'utf8').toString('base64');
  };

  const jsonValue = (value: string, key: string, reading: Reading): string => {
    if (BASE64_KEYS.has(key)) {
      const scrubbed = embedded(value);
      if (scrubbed !== null) return scrubbed;
    }
    if (jsonIn(value)) return json(value, { ...reading, own: false });
    const identifier = reading.own && IDENTIFIER.test(value);
    return plain(value, { ...reading, patterns: reading.patterns && !identifier });
  };

  const numbers = (text: string, reading: Reading): string => {
    const page = reading.patterns && !reading.own && patterns.length > 0;
    if (!page && digits.size === 0) return text;
    return text.replace(NUMBER, (number) =>
      digits.has(number) || (page && wholePattern(number, patterns)) ? '0' : number,
    );
  };

  /** JSON with its strings and numbers scrubbed one by one, so its layout stays as it was. */
  const json = (text: string, reading: Reading): string => {
    let out = '';
    let at = 0;
    let key = '';
    for (;;) {
      const open = text.indexOf('"', at);
      const close = open === -1 ? -1 : closingQuote(text, open);
      if (close === -1) return out + numbers(text.slice(at), reading);
      out += numbers(text.slice(at, open), reading);
      const raw = text.slice(open + 1, close);
      const value = raw.includes('\\') ? (JSON.parse(`"${raw}"`) as string) : raw;
      let next = close + 1;
      while (next < text.length && /\s/.test(text[next] as string)) next += 1;
      const isKey = text[next] === ':';
      if (isKey) key = value;
      const scrubbed = isKey ? plain(value, reading) : jsonValue(value, key, reading);
      out += scrubbed === value ? `"${raw}"` : JSON.stringify(scrubbed);
      at = close + 1;
    }
  };

  /** A DOM snapshot's line, with the values that only its text nodes together spell masked. */
  const snapshot = (line: string, reading: Reading): string => {
    const event = JSON.parse(line) as { type?: string; snapshot?: { html?: unknown } };
    if (event.type !== 'frame-snapshot') return line;
    let changed = false;
    for (const run of textRuns(event.snapshot?.html)) {
      const scrubbed = parts(
        run.map(({ holder, index }) => holder[index] as string),
        reading.patterns,
      );
      if (!scrubbed) continue;
      changed = true;
      run.forEach(({ holder, index }, at) => (holder[index] = scrubbed[at]));
    }
    return changed ? JSON.stringify(event) : line;
  };

  const beside = (text: string): string =>
    keyed.reduce((current, [find, mask]) => current.replace(find, mask), text);

  const content = (text: string, reading: Reading): string => {
    const start = beside(text);
    return jsonIn(start) ? json(start, reading) : plain(start, reading);
  };

  const lines = (text: string, reading: Reading): string =>
    text
      .split('\n')
      .map((line) => {
        const start = beside(line);
        return jsonIn(start) ? snapshot(json(start, reading), reading) : plain(start, reading);
      })
      .join('\n');

  /** A zip with its entries scrubbed, or null when none held anything. */
  const archive = (data: Buffer, where: string, report: RedactionReport): Buffer | null => {
    const zip = new AdmZip(data);
    let changed = false;
    for (const entry of zip.getEntries()) {
      if (entry.isDirectory) continue;
      const file = { name: entry.entryName, where: `${where}!${entry.entryName}`, archived: true };
      const result = bytes(entry.getData(), file, report);
      if (result) {
        zip.updateFile(entry, result);
        changed = true;
      }
    }
    return changed ? zip.toBuffer() : null;
  };

  /** The content scrubbed, or null when it held nothing to hide, or is not text or a zip. */
  const bytes = (
    data: Buffer,
    { name, where, archived = false }: Evidence,
    report: RedactionReport,
  ): Buffer | null => {
    // By its first bytes: a report may keep a trace under an extension of its own.
    if (data.subarray(0, 4).toString('latin1') === 'PK\u0003\u0004')
      return archive(data, where, report);
    const extension = extname(name).toLowerCase();
    // Trace resources are named by their hash, some with no extension: read as text when they are.
    if (!TEXT_EXTENSIONS.has(extension) && (data.includes(0) || !isUtf8(data))) return null;
    const text = data.toString('utf8');
    const reportPage = !archived && REPORT_PAGES.has(basename(name));
    const reading: Reading = {
      patterns: !CODE.has(extension) && !reportPage,
      own: !isPageData(name),
      html: extension === '.html' && !reportPage,
    };
    let scrubbed = LINES.has(extension) ? lines(text, reading) : content(text, reading);
    if (reportPage) {
      scrubbed = scrubbed.replace(EMBEDDED_ZIP, (whole, base64: string) => {
        const inner = archive(Buffer.from(base64, 'base64'), `${where}#embedded`, report);
        return inner ? `data:application/zip;base64,${inner.toString('base64')}` : whole;
      });
    }
    if (scrubbed === text) return null;
    report.redacted.push(where);
    return Buffer.from(scrubbed, 'utf8');
  };

  return { bytes, isIdle: !known && keyed.length === 0 && patterns.length === 0 };
}

function* filesUnder(path: string): Generator<string> {
  if (!existsSync(path)) return;
  if (statSync(path).isFile()) {
    yield path;
    return;
  }
  for (const name of readdirSync(path)) yield* filesUnder(join(path, name));
}

/** Remove a file that may still hold what the run hides; how the report ends its line. */
function removed(file: string): string {
  try {
    rmSync(file, { force: true, maxRetries: 3, retryDelay: 100 });
    return 'removed';
  } catch {
    return 'NOT removed: delete it before the evidence leaves this machine';
  }
}

/**
 * Hide everything `hidden` names in the files under `roots` (directories or files). A file that
 * cannot be redacted is removed, since a CI job uploads the evidence of a failed run too.
 */
export function redactArtifacts(roots: readonly string[], hidden: Hidden): RedactionReport {
  const report: RedactionReport = { redacted: [], failed: [] };
  const { bytes, isIdle } = scrubber(hidden);
  if (isIdle) return report;
  const seen = new Set<string>();
  for (const root of roots) {
    for (const file of filesUnder(root)) {
      if (seen.has(file)) continue;
      seen.add(file);
      try {
        const name = relative(root, file) || basename(file);
        const result = bytes(readFileSync(file), { name, where: file }, report);
        if (result) writeFileSync(file, result);
      } catch (error) {
        // One file that cannot be read must not leave the others as they are.
        const reason = error instanceof Error ? error.message : String(error);
        report.failed.push(`${file}: ${reason} (${removed(file)})`);
      }
    }
  }
  return report;
}
