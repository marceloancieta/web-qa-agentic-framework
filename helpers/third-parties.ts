// The code and the services of other origins a page loads, against the pack's reviewed list
// (`apps/<pack>/third-parties-known.json`). The core fixtures record, for every page they open, what
// it asks of another origin:
//   script   a script, by its address without the query: it runs with everything the page can do
//   frame    a page of another origin shown inside this one, by its address without the query
//   origin   anything else (a style, a font, an image, a request, a socket), by its origin
// The accessibility sweep checks every route of the app maps, in the page it has open anyway.
// What a third-party frame loads in turn is that frame's own, so it is not listed. An address of the
// application's own origin never is, nor a read of an origin the pack declares as its own in
// app.json `app_map.read_origins`. A host in `third_party_hosts` is still listed, since the page asks
// for it, but what its answer would load is not seen.
//
// A finding is one of:
//   new-script, new-frame, new-origin   the list does not hold it
//   no-integrity                        a script without an `integrity` attribute: whoever controls
//                                       its server can change what the page runs
// An entry of the list, `{ kind, source, route, key, expires }`, excuses the first three until its
// day. `route` is the route that loads it, or `*`; in the path of `source`, `*` stands for a part
// that changes, such as a version. Only a script entry with `changes_in_place`, the reason its vendor
// changes the file at the same address, excuses a missing `integrity`.

import { existsSync, readFileSync } from 'node:fs';
import type { Frame, Page, Request } from '@playwright/test';

export const THIRD_PARTY_KINDS = ['script', 'frame', 'origin'] as const;
export type ThirdPartyKind = (typeof THIRD_PARTY_KINDS)[number];

/** Something of another origin that a page asked for. */
export interface ThirdParty {
  kind: ThirdPartyKind;
  source: string;
  /** For a script: whether the page holds it with an `integrity`. */
  integrity?: boolean;
}

export interface KnownThirdParty {
  kind: ThirdPartyKind;
  source: string;
  /** The route that loads it, or `*` for every route. */
  route: string;
  /** The tracker issue that follows it. */
  key: string;
  /** The day the entry stops excusing it, `YYYY-MM-DD`. */
  expires: string;
  /** For a script: why its vendor changes it at the same address, so it can have no `integrity`. */
  changes_in_place?: string;
}

export interface ThirdPartyFinding {
  rule: `new-${ThirdPartyKind}` | 'no-integrity';
  source: string;
  expired?: KnownThirdParty;
}

export interface ThirdPartyComparison {
  route: string;
  new: ThirdPartyFinding[];
  known: (ThirdParty & { key: string })[];
  /** Entries of this very route that it no longer loads. */
  gone: KnownThirdParty[];
}

const DATE = /^\d{4}-\d{2}-\d{2}$/;
const FIELDS = ['kind', 'source', 'route', 'key', 'expires'] as const;
const isOrigin = (source: string) => /^(?:https?|wss?):\/\/[^/*\s]+$/.test(source);
const isAddress = (source: string) => /^https?:\/\/[^/*\s]+\/[^?#\s]*$/.test(source);

/** The list of a pack, checked entry by entry. A missing file is an empty list. */
export function loadThirdParties(file: string): KnownThirdParty[] {
  if (!existsSync(file)) return [];
  const entries = JSON.parse(readFileSync(file, 'utf8')) as Partial<KnownThirdParty>[];
  if (!Array.isArray(entries)) throw new Error(`${file} must be a list.`);
  const problems = entries.flatMap((entry, index) => {
    const at = `entry ${index}`;
    const { kind, source, expires, changes_in_place: reason } = entry;
    const isKnownKind = THIRD_PARTY_KINDS.some((known) => known === kind);
    return [
      ...FIELDS.filter((field) => typeof entry[field] !== 'string' || !entry[field]).map(
        (field) => `${at} has no ${field}`,
      ),
      ...(kind && !isKnownKind ? [`${at} has an unknown kind "${kind}"`] : []),
      ...(source && kind === 'origin' && !isOrigin(source)
        ? [`${at} source is not an exact origin such as https://fonts.example`]
        : []),
      ...(source && isKnownKind && kind !== 'origin' && !isAddress(source)
        ? [`${at} source is not an address with its exact origin and no query`]
        : []),
      ...(expires && !DATE.test(expires) ? [`${at} expires is not YYYY-MM-DD`] : []),
      ...(reason !== undefined && (kind !== 'script' || typeof reason !== 'string' || !reason)
        ? [`${at} changes_in_place is the reason of a script`]
        : []),
    ];
  });
  if (problems.length > 0) throw new Error(`${file}: ${problems.join('; ')}.`);
  return entries as KnownThirdParty[];
}

const matchesSource = (pattern: string, source: string) =>
  new RegExp(`^${pattern.replace(/[.+?^${}()|[\]\\]/g, '\\$&').replaceAll('*', '[^/]*')}$`).test(
    source,
  );

/** Compare what a route loaded with the pack's list. */
export function compareThirdParties(
  found: readonly ThirdParty[],
  list: readonly KnownThirdParty[],
  route: string,
  today = new Date().toISOString().slice(0, 10),
): ThirdPartyComparison {
  const result: ThirdPartyComparison = { route, new: [], known: [], gone: [] };
  const covers = (entry: KnownThirdParty, item: ThirdParty) =>
    entry.kind === item.kind &&
    (entry.route === '*' || entry.route === route) &&
    matchesSource(entry.source, item.source);
  for (const item of found) {
    const { kind, source } = item;
    const entries = list.filter((entry) => covers(entry, item));
    const valid = entries.filter((entry) => entry.expires >= today);
    if (valid[0]) result.known.push({ ...item, key: valid[0].key });
    else
      result.new.push({
        rule: `new-${kind}`,
        source,
        ...(entries[0] ? { expired: entries[0] } : {}),
      });
    if (kind === 'script' && !item.integrity && !valid.some((entry) => entry.changes_in_place))
      result.new.push({ rule: 'no-integrity', source });
  }
  result.gone = list.filter(
    (entry) => entry.route === route && !found.some((item) => covers(entry, item)),
  );
  return result;
}

const DETAILS: Record<ThirdPartyFinding['rule'], string> = {
  'new-script': 'a script the list does not hold, which runs with everything the page can do',
  'new-frame': 'a page of another origin the list does not hold, shown inside this one',
  'new-origin': 'an origin the list does not hold',
  'no-integrity':
    'the page holds no element that gives this script an integrity, so its server can change it',
};

/** What a check with findings fails with; null for a check without any. */
export function thirdPartyReport(comparison: ThirdPartyComparison, file: string): string | null {
  if (comparison.new.length === 0) return null;
  const lines = comparison.new.map(({ rule, source, expired }) => {
    const late = expired ? ` (the entry of ${expired.key} expired ${expired.expires})` : '';
    return `  ${rule} ${source}: ${DETAILS[rule]}${late}`;
  });
  return (
    `${comparison.new.length} new third-party finding(s) on ${comparison.route}:\n${lines.join('\n')}\n` +
    `Remove what should not be there, or file it and add it to ${file} with its tracker key and an expiry.`
  );
}

interface Recorder {
  own: string;
  /** What was asked, each once, with the addresses a script was asked by before any redirect. */
  seen: Map<string, { kind: ThirdPartyKind; source: string; asked: Set<string> }>;
}

const recorders = new WeakMap<Page, Recorder>();

/** An address's origin with a socket's scheme as the one of its page; null when it has no host. */
function webOrigin(address: string): string | null {
  const url = URL.canParse(address) ? new URL(address) : null;
  return url?.host && /^(?:https?|wss?):$/.test(url.protocol)
    ? `${url.protocol.replace('ws', 'http')}//${url.host}`
    : null;
}

/** Whether a frame is a page of `own`; one without an address of its own is part of its parent. */
function isOwnFrame(frame: Frame, own: string): boolean {
  for (let at: Frame | null = frame; at; at = at.parentFrame()) {
    const origin = webOrigin(at.url());
    if (origin) return origin === own;
  }
  return true;
}

/** The frame that holds what a request loads, or null for the page's own document. */
function holderOf(request: Request, page: Page): Frame | null {
  try {
    const frame = request.frame();
    return request.isNavigationRequest() ? frame.parentFrame() : frame;
  } catch {
    // The request of a service worker, or of a page that is still opening.
    return request.isNavigationRequest() ? null : page.mainFrame();
  }
}

/**
 * Record what this page asks of other origins than `baseUrl`'s. `readOrigins` are the pack's own too
 * for everything but scripts and frames. Call before the first navigation; the core fixtures do, for
 * every page they open.
 */
export function recordThirdParties(
  page: Page,
  baseUrl: string,
  readOrigins: readonly string[] = [],
): void {
  const own = new URL(baseUrl).origin;
  const recorder: Recorder = { own, seen: new Map() };
  recorders.set(page, recorder);
  const record = (kind: ThirdPartyKind, address: string, asked = address) => {
    const origin = webOrigin(address);
    if (!origin || origin === own || (kind === 'origin' && readOrigins.includes(origin))) return;
    const url = new URL(address);
    const host = `${url.protocol}//${url.host}`;
    const source = kind === 'origin' ? host : `${host}${url.pathname}`;
    const entry = recorder.seen.get(`${kind} ${source}`) ?? { kind, source, asked: new Set() };
    entry.asked.add(asked);
    recorder.seen.set(`${kind} ${source}`, entry);
  };
  page.on('request', (request) => {
    const holder = holderOf(request, page);
    if (!holder || !isOwnFrame(holder, own)) return;
    let first = request;
    for (let from = first.redirectedFrom(); from; from = from.redirectedFrom()) first = from;
    const isScript = request.resourceType() === 'script';
    const kind = request.isNavigationRequest() ? 'frame' : isScript ? 'script' : 'origin';
    record(kind, request.url(), first.url());
  });
  page.on('websocket', (socket) => record('origin', socket.url()));
}

/**
 * The addresses of the scripts a frame holds with an `integrity`. A frame the page replaces while it
 * is read holds none any more.
 */
async function scriptsWithIntegrity(frame: Frame): Promise<string[]> {
  try {
    return await frame
      .locator('script[src][integrity], link[href][integrity]')
      .evaluateAll((elements) =>
        elements
          .filter((element) => element.getAttribute('integrity')?.trim())
          .map((element) =>
            element instanceof HTMLScriptElement ? element.src : (element as HTMLLinkElement).href,
          ),
      );
  } catch (error) {
    if (frame.isDetached()) return [];
    throw error;
  }
}

/** What a page asked of other origins since it opened, sorted; null when nothing records it. */
export async function thirdPartiesOf(page: Page): Promise<ThirdParty[] | null> {
  const recorder = recorders.get(page);
  if (!recorder) return null;
  const seen = [...recorder.seen.values()];
  // Only a script needs the page read.
  const frames = seen.some(({ kind }) => kind === 'script')
    ? page.frames().filter((frame) => isOwnFrame(frame, recorder.own))
    : [];
  const withIntegrity = new Set((await Promise.all(frames.map(scriptsWithIntegrity))).flat());
  return seen
    .map(({ kind, source, asked }) => ({
      kind,
      source,
      ...(kind === 'script'
        ? { integrity: [...asked].every((address) => withIntegrity.has(address)) }
        : {}),
    }))
    .sort((a, b) => `${a.kind} ${a.source}`.localeCompare(`${b.kind} ${b.source}`));
}
