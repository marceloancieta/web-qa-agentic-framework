// What a pack's code relies on among the changes of its app map: for each difference that
// `mapDrift` found, the locators that name the changed route, role, accessible name or field, and
// the tests that reach them, with their registry rows. It is information for the reviewer of a
// drift. It never decides what drifted (scripts/lib/app-map-drift.mjs does), and a failure here
// changes no exit code (scripts/app-map-drift.mjs).
//
// How a change is matched, by the way Playwright would match it:
//   - an element, landmark or heading: `getByRole` with that role and a name that matches (a
//     substring in any case, the whole name with `exact`, or a regular expression) and, for a
//     heading, its level; `getByLabel` for an interactive element. A landmark, a heading or an
//     element without a name is also matched by its role alone, while `getByRole('button')` does not
//     name one button among many: it is listed under `by_role`, without its tests
//   - a form field: the same, by its label and the roles its tag and type can have
//   - a route: `goto`, `waitForURL`, `toHaveURL` and the `href` of `toHaveAttribute`, without query
//   - a title: `toHaveTitle`, with the title before or after the change
//
// A page object says where its locators apply: when its class opens only other routes, a match is
// listed under `elsewhere`, without its tests. A class that opens none (a component, or a page only
// a click leads to) and a class whose routes are not known until it runs apply to every route.
//
// Not covered: `getByText`, `getByTestId`, `getByPlaceholder` and CSS locators, since the map holds
// none of what they name, and names an assertion checks (`toHaveAccessibleName`, aria snapshots). A
// role, name or route only a run knows is never guessed: a call that could name the change that
// way is listed under `unresolved`.

import { packReferences, HOLE, reach } from './pack-references.mjs';
import { loadRegistries } from './registry.mjs';
import { escapeRegExp } from './text.mjs';

const QUOTED = '("(?:[^"\\\\]|\\\\.)*"|\\(none\\))';
const TITLE = new RegExp(`^title ${QUOTED} -> ${QUOTED}$`);
const NAMED = /^(landmark|element) (?:removed|added): (\w+)(?: "(.*)")?$/s;
const HEADING = /^heading (?:removed|added): h(\d|\?) ?(.*)$/s;
const FIELD = /^field (?:removed|added): (\w+) "(.*?)" (\{"type":.*\})$/s;
const FIELD_CHANGED = /^field (\w+) "(.*?)": \S/s;

const unquoted = (text) => (text === '(none)' ? null : JSON.parse(text));

/** What a line of `mapDrift` is about, or null for one this file does not know. */
export function parseChange(change) {
  if (/^route (removed|added)$/.test(change)) return { kind: 'route' };
  const title = TITLE.exec(change);
  if (title) return { kind: 'title', titles: title.slice(1).map(unquoted).filter(Boolean) };
  const named = NAMED.exec(change);
  if (named) {
    // An aria snapshot writes a quote inside a name as \".
    const name = (named[3] ?? '').replace(/\\(.)/g, '$1');
    return { kind: named[1], roles: [named[2]], name };
  }
  const heading = HEADING.exec(change);
  if (heading) {
    const name = heading[2].replace(/\\(.)/g, '$1');
    return { kind: 'heading', roles: ['heading'], level: heading[1], name };
  }
  const field = FIELD.exec(change);
  if (field) {
    const { type } = JSON.parse(field[3]);
    return { kind: 'field', tag: field[1], name: field[2], types: [type] };
  }
  const changed = FIELD_CHANGED.exec(change);
  return changed ? { kind: 'field', tag: changed[1], name: changed[2], types: [] } : null;
}

const INPUT_ROLES = {
  button: ['button'],
  checkbox: ['checkbox', 'switch'],
  file: ['button'],
  image: ['button'],
  number: ['spinbutton'],
  radio: ['radio'],
  range: ['slider'],
  reset: ['button'],
  search: ['searchbox', 'combobox'],
  submit: ['button'],
};

/** The roles a field can have: by its tag and type, and those an attribute commonly gives it. */
export function fieldRoles(tag, types) {
  if (tag === 'select') return ['combobox', 'listbox'];
  if (tag === 'textarea') return ['textbox', 'combobox'];
  const known = types.length > 0 ? types : [''];
  return [
    ...new Set(known.flatMap((type) => INPUT_ROLES[type] ?? ['textbox', 'combobox', 'searchbox'])),
  ];
}

/** The types a field has in the maps, for a change whose line does not name the type. */
const typesOf = (maps, route, { tag, name }) =>
  maps.flatMap((map) =>
    (map.routes ?? [])
      .filter((entry) => entry.route === route)
      .flatMap((entry) => entry.fields ?? [])
      .filter((field) => field.tag === tag && (field.label ?? '') === name)
      .map((field) => field.type ?? ''),
  );

const spaced = (text) => text.replace(/\s+/g, ' ').trim();
const holed = (value) => (value.text ?? value.source).includes(HOLE);

/** The answers of several alternatives as one: a hit wins, then a value nobody can tell. */
const either = (answers) =>
  answers.includes('yes') ? 'yes' : answers.includes('unknown') ? 'unknown' : 'no';

/** Whether a name given to a locator matches an accessible name, as Playwright compares them. */
function nameMatches(value, exact, actual) {
  if (holed(value)) return 'unknown';
  if (value.source !== undefined)
    return new RegExp(value.source, value.flags).test(actual) ? 'yes' : 'no';
  const wanted = spaced(value.text);
  const shown = spaced(actual);
  if (exact === true) return wanted === shown ? 'yes' : 'no';
  if (wanted === shown) return 'yes';
  if (!shown.toLowerCase().includes(wanted.toLowerCase())) return 'no';
  return exact === null ? 'unknown' : 'yes';
}

function elementMatches(reference, about) {
  if (reference.roles === null && ['landmark', 'heading'].includes(about.kind)) return 'no';
  const role =
    reference.roles === null
      ? 'yes'
      : either(
          reference.roles.map((value) =>
            holed(value) ? 'unknown' : about.roles.includes(value.text) ? 'yes' : 'no',
          ),
        );
  const level =
    about.level === undefined || about.level === '?' || reference.level === undefined
      ? 'yes'
      : either(
          reference.level.map((value) =>
            holed(value) ? 'unknown' : value.text === about.level ? 'yes' : 'no',
          ),
        );
  const name =
    reference.names === undefined
      ? 'yes'
      : either(reference.names.map((value) => nameMatches(value, reference.exact, about.name)));
  const all = [role, level, name];
  return all.includes('no') ? 'no' : all.includes('unknown') ? 'unknown' : 'yes';
}

const TOKEN = 'xholex';

/** A route without its query or a trailing slash; the empty hash route is the root it opens on. */
const canonical = (path) =>
  path
    .replace(/\?.*$/s, '')
    .replace(/#\/?$/, '')
    .replace(/(?!^)\/$/, '');

/** The route a written address leads to, HOLEs kept, or null for another origin or no address. */
function routeOfText(text, baseUrl) {
  const base = new URL(`${baseUrl.replace(/\/+$/, '')}/`);
  try {
    const url = new URL(text.replaceAll(HOLE, TOKEN), base);
    if (url.origin !== base.origin) return null;
    return canonical(`${url.pathname}${url.hash}`).replaceAll(TOKEN, HOLE);
  } catch {
    return null;
  }
}

/** The part of a regular expression before the `\?` that starts the query, anchored at its end. */
function withoutQuery(source) {
  let inClass = false;
  for (let index = 0; index < source.length; index += 1) {
    if (source[index] === '\\') {
      if (!inClass && source[index + 1] === '?') return `${source.slice(0, index)}$`;
      index += 1;
    } else if (source[index] === '[') inClass = true;
    else if (source[index] === ']') inClass = false;
  }
  return source;
}

/**
 * Whether a regular expression names a route: it matches the address up to the route's end and from
 * a slash or the hash on, so /login/ does not name /login-help or /relogin.
 */
function patternNames({ source, flags }, address) {
  let match;
  try {
    match = new RegExp(source, flags.replace(/[gy]/g, '')).exec(address);
  } catch {
    return false; // a group the query cut in two
  }
  if (!match) return false;
  const start = match.index;
  const rest = address.slice(start + match[0].length);
  const atStart = start === 0 || /[/#]/.test(address[start]) || address[start - 1] === '/';
  return atStart && match[0] !== '' && (rest === '' || rest === '/');
}

function routeMatches(value, route, baseUrl) {
  if (value.source !== undefined) {
    const source = withoutQuery(value.source);
    if (source.includes(HOLE)) return 'unknown';
    const address = `${new URL(baseUrl).origin}${route}`;
    return patternNames({ source, flags: value.flags }, address) ? 'yes' : 'no';
  }
  const written = routeOfText(value.text, baseUrl);
  if (written === null) return 'no';
  if (!written.includes(HOLE)) return written === canonical(route) ? 'yes' : 'no';
  const shape = written.split(HOLE).map(escapeRegExp).join('.*');
  return new RegExp(`^${shape}$`, 's').test(canonical(route)) ? 'unknown' : 'no';
}

function matches(reference, about, route, baseUrl) {
  if (about.kind === 'route')
    return reference.kind === 'route'
      ? either(reference.routes.map((value) => routeMatches(value, route, baseUrl)))
      : 'no';
  if (about.kind === 'title') {
    if (reference.kind !== 'title') return 'no';
    // toHaveTitle takes a whole title, or a regular expression.
    return either(
      reference.titles.flatMap((value) => about.titles.map((t) => nameMatches(value, true, t))),
    );
  }
  return reference.kind === 'element' ? elementMatches(reference, about) : 'no';
}

const byPlace = (a, b) => a.file.localeCompare(b.file) || a.line - b.line;

/** A reference as the report holds it. */
const place = ({ file, line, code, unit }) => ({
  file,
  line,
  in: unit.test ? null : unit.name,
  code,
});

const isUnknown = ({ text }) => text === HOLE;

/**
 * Whether a match applies to the route. The addresses that say so are those its class opens or, for
 * a call written in a spec, those its test goes to or waits for. None at all, or one that could be
 * any address and nothing better, leaves it applying everywhere.
 */
function appliesTo(reference, route, { units, addresses, baseUrl }) {
  const { unit } = reference;
  let nearby;
  if (unit.owner) nearby = units.filter(({ owner }) => owner === unit.owner);
  else if (unit.file.endsWith('.spec.ts')) nearby = [...reach(unit, ({ uses }) => uses)];
  else return true;
  const all = nearby.flatMap((other) => addresses.get(other) ?? []);
  const known = all.filter((value) => !isUnknown(value));
  if (known.length === 0) return true;
  return known.some((value) => routeMatches(value, route, baseUrl) !== 'no');
}

/** The tests that reach any of `references`, by spec file, with the registry row of each case. */
function specsReaching(references, rows) {
  const tests = new Set(
    references.flatMap(({ unit }) =>
      [...reach(unit, ({ usedBy }) => usedBy)].filter((u) => u.test),
    ),
  );
  const files = [...new Set([...tests].map(({ file }) => file))].sort();
  return files.map((file) => {
    const own = [...tests].filter((test) => test.file === file);
    const ids = [...new Set(own.map(({ id }) => id).filter(Boolean))].sort();
    return {
      file,
      rows: ids.map((id) => rows.get(id) ?? { id, registry: null }),
      without_case: own.filter(({ id }) => !id).map(({ name }) => name),
    };
  });
}

/** What in the pack relies on one change; `about` is what `parseChange` made of it. */
function relianceOf({ route, change }, about, context) {
  const { references, maps, rows, baseUrl } = context;
  if (about.kind === 'field') {
    const types = [...about.types, ...typesOf(maps, route, about)];
    about = { ...about, roles: fieldRoles(about.tag, types) };
  }
  const found = { yes: [], no: [], unknown: [] };
  for (const reference of references)
    found[matches(reference, about, route, baseUrl)].push(reference);
  const scoped = about.kind !== 'route';
  // A role alone says which elements a locator takes, not that it relies on this one.
  const roleAlone = (reference) =>
    ['element', 'field'].includes(about.kind) && about.name !== '' && reference.names === undefined;
  const here = (reference) => !scoped || appliesTo(reference, route, context);
  const relied = found.yes.filter((reference) => here(reference) && !roleAlone(reference));
  const list = (some) => some.map(place).sort(byPlace);
  return {
    route,
    change,
    locators: list(relied),
    specs: specsReaching(relied, rows),
    by_role: list(found.yes.filter((reference) => here(reference) && roleAlone(reference))),
    elsewhere: list(found.yes.filter((reference) => !here(reference) && !roleAlone(reference))),
    unresolved: list(found.unknown.filter(here)),
  };
}

/**
 * What in `apps/<pack>` relies on each change of `mapDrift(tracked, live)`, in the same order:
 * `{ route, change, locators, specs, by_role, elsewhere, unresolved }`. It throws when the pack's code cannot
 * be read or a change is not one it knows; the caller reports that beside the drift.
 */
export function driftReliance({ root, pack, baseUrl, changes, tracked, live }) {
  const parsed = changes.map(({ change }) => {
    const about = parseChange(change);
    if (!about)
      throw new Error(`the change "${change}" is not one scripts/lib/drift-reliance.mjs knows.`);
    return about;
  });
  const { units, references } = packReferences({ root, pack, baseUrl });
  const addresses = new Map();
  for (const { kind, method, routes, unit } of references) {
    if (kind === 'route' && method !== 'toHaveAttribute')
      addresses.set(unit, [...(addresses.get(unit) ?? []), ...routes]);
  }
  const rows = new Map(
    loadRegistries(root, pack).flatMap(({ file, cases }) =>
      cases.map(({ id, title, status }) => [id, { id, registry: file, status, title }]),
    ),
  );
  const context = { units, references, addresses, rows, baseUrl, maps: [tracked, live] };
  return changes.map((entry, index) => relianceOf(entry, parsed[index], context));
}

const code = (text) => `\`${text.replace(/`/g, "'")}\``;
const escaped = (text) => text.replace(/[\\<*_[\]]/g, '\\$&').replace(/`/g, "'");
const places = (entries) => {
  const files = [...new Set(entries.map(({ file }) => file))];
  return files
    .map((file) => {
      const lines = [...new Set(entries.filter((e) => e.file === file).map(({ line }) => line))];
      return code(`${file}:${lines.join(',')}`);
    })
    .join(', ');
};

function entryLines({ locators, specs, by_role: byRole, elsewhere, unresolved }) {
  const lines = locators.map(
    (entry) =>
      `  - ${code(`${entry.file}:${entry.line}`)} ${entry.in && entry.in !== entry.file ? `${code(entry.in)}: ` : ''}${code(entry.code)}`,
  );
  if (locators.length === 0) lines.push('  - Nothing found names it on this route.');
  for (const { file, rows, without_case: others } of specs) {
    const registries = [...new Set(rows.map(({ registry }) => registry).filter(Boolean))];
    const cited = rows.map(({ id, registry }) => (registry ? id : `${id} (no registry row)`));
    const where = registries.length > 0 ? ` (rows in ${registries.map(code).join(', ')})` : '';
    const parts = [
      ...(cited.length > 0 ? [`${cited.join(', ')}${where}`] : []),
      ...(others.length > 0
        ? [`${others.length} test${others.length === 1 ? '' : 's'} without a case id`]
        : []),
    ];
    lines.push(`  - Reached by ${code(file)}: ${parts.join('; ')}`);
  }
  if (locators.length > 0 && specs.length === 0) lines.push('  - No test reaches it.');
  if (byRole.length > 0) lines.push(`  - Takes any element of its role: ${places(byRole)}`);
  if (elsewhere.length > 0)
    lines.push(`  - Also matched in code that opens other routes only: ${places(elsewhere)}`);
  if (unresolved.length > 0)
    lines.push(`  - Could name it, with a value only a run knows: ${places(unresolved)}`);
  return lines;
}

/**
 * The reliance of one pack as a section under its drift. A change several routes share, such as a
 * toolbar button, is written once when the same code relies on it everywhere.
 */
export function relianceMarkdown(reliance) {
  const lines = ['#### What relies on these changes', ''];
  const groups = new Map();
  for (const entry of reliance) {
    const body = entryLines(entry).join('\n');
    const key = `${entry.change}\n${body}`;
    const group = groups.get(key) ?? { change: entry.change, body, routes: [] };
    groups.set(key, { ...group, routes: [...group.routes, entry.route] });
  }
  lines.push(
    'Read from the code of the pack, not from a run; what it leaves out is at the top of ' +
      '`scripts/lib/drift-reliance.mjs`.',
    '',
  );
  for (const { change, body, routes } of groups.values())
    lines.push(`- ${routes.map(code).join(', ')} ${escaped(change)}`, body);
  lines.push('');
  return lines.join('\n');
}
