// A repository without some of its packs (ADR 0020), as a function over its files: what goes and what
// each remaining file becomes. Three readers share it: `examples:remove` and `remove:app` change a
// working tree, `create:pack` builds a project that never had the examples, and `framework:update`
// reads two releases as the project that removed them would have received them.
import { packVariable } from './qa-config.mjs';
import { DEVELOPMENT_RECORDS, isUnder, packPaths } from './product.mjs';

/** The configurations that hold an entry per pack; the second is this machine's own. */
export const CONFIG_FILES = ['qa-config.example.json', 'qa-config.json'];
/** The files a removed pack may still be named in: the licences, and the record of the removal. */
export const MAY_NAME = ['LICENSE', 'NOTICE', '.web-qa.json'];

const escape = (text) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * What finds a pack in a text: its name with or without the hyphen, as in a variable or a sentence,
 * and the title its app.json gives the application. Letters around it make it another word.
 */
export function namesOf(packs) {
  const forms = packs.flatMap(({ name, title }) => [
    escape(name).replace(/-/g, '[-_ ]?'),
    ...(title ? [escape(title).replace(/[\s-]+/g, '[-_\\s]+')] : []),
  ]);
  return new RegExp(`(?<![a-z])(?:${forms.join('|')})(?![a-z])`, 'i');
}

/** The example packs among `paths`: those whose app.json says `"example": true`. */
export function examplePacks({ paths, read }) {
  return paths
    .filter((path) => /^apps\/[^/]+\/app\.json$/.test(path))
    .map((path) => JSON.parse(read(path)))
    .filter(({ example }) => example === true)
    .map(({ name, title }) => ({ name, title }));
}

/** A Markdown text without the table rows that lead into `folders`. */
export function markdownWithout(text, folders) {
  return text
    .split('\n')
    .filter(
      (line) =>
        !(line.trimStart().startsWith('|') && folders.some((folder) => line.includes(folder))),
    )
    .join('\n');
}

/** An environment template without the paragraphs whose variables are all of these packs. */
export function envWithout(text, names) {
  const prefixes = names.flatMap((name) => [
    `${name.toUpperCase().replace(/-/g, '_')}_`,
    packVariable(name, ''),
  ]);
  const paragraphs = text.split(/\n{2,}/);
  const kept = paragraphs.filter((paragraph) => {
    const variables = [...paragraph.matchAll(/^#? ?([A-Z][A-Z0-9_]*)=/gm)].map(([, name]) => name);
    return !(
      variables.length > 0 &&
      variables.every((variable) => prefixes.some((prefix) => variable.startsWith(prefix)))
    );
  });
  return kept.length === paragraphs.length ? text : `${kept.join('\n\n').replace(/\n+$/, '')}\n`;
}

/**
 * A JSON text without the object members whose path `goes` accepts, and everything else as it is
 * written: a file formatted for people changes only where a member left.
 */
export function jsonWithout(text, goes) {
  let at = 0;
  const take = (pattern) => {
    pattern.lastIndex = at;
    const [found] = pattern.exec(text) ?? [''];
    at += found.length;
    return found;
  };
  const list = (close, member) => {
    const open = text[at++];
    const kept = [];
    let space = take(/\s*/y);
    while (text[at] !== close) {
      if (at >= text.length) throw new Error('the JSON ends inside a list or an object');
      const content = member();
      if (content !== null) kept.push(space + content);
      space = take(/\s*/y);
      if (text[at] !== ',') continue;
      at += 1;
      space = take(/\s*/y);
    }
    at += 1;
    return kept.length > 0 ? open + kept.join(',') + space + close : open + close;
  };
  const value = (path) => {
    if (text[at] === '[') return list(']', () => value([...path, '[]']));
    if (text[at] !== '{') return take(/"(?:[^"\\]|\\.)*"|[^\s,\]}]+/y);
    return list('}', () => {
      const key = take(/"(?:[^"\\]|\\.)*"/y);
      const colon = take(/\s*:\s*/y);
      const inner = [...path, JSON.parse(key)];
      const content = value(inner);
      return goes(inner) ? null : key + colon + content;
    });
  };
  JSON.parse(text); // a malformed file is reported as one, before any of it is read here
  return take(/\s*/y) + value([]) + text.slice(at);
}

/** The text of a configuration without the packs' entries. */
export const configWithout = (text, names) =>
  jsonWithout(
    text,
    ([app, environments, , packs, name, ...deeper]) =>
      app === 'app' &&
      environments === 'environments' &&
      packs === 'packs' &&
      names.includes(name) &&
      deeper.length === 0,
  );

/**
 * A local tracker without the issues of the packs: those that name one, and those only their files
 * cite. The project's own keep their keys; without any left, the numbering starts again.
 */
export function issuesWithout(tracker, { names, citedByRemoved, citedByKept }) {
  const kept = Object.entries(tracker.issues ?? {}).filter(([key, issue]) => {
    if (names.test(JSON.stringify(issue))) return false;
    return citedByKept.has(key) || !citedByRemoved.has(key);
  });
  if (kept.length === Object.keys(tracker.issues ?? {}).length) return tracker;
  return { ...tracker, ...(kept.length ? {} : { next: 1 }), issues: Object.fromEntries(kept) };
}

/** Where the local tracker of a configuration keeps its issues, or null for another tracker. */
const localTracker = (config) =>
  config?.tracker?.provider === 'local' && config.tracker.options?.dir
    ? `${config.tracker.options.dir}/issues.json`
    : null;

const TEXT = /\.(?:md|ts|mts|mjs|js|json|ya?ml|txt|css)$/;

/**
 * The repository of `paths` without `packs` (`[{ name, title }]`): `{ removed, edited }`, the paths
 * that go and a Map from each changed path to its new text. `read(path)` returns a file's text.
 */
export function withoutPacks({ paths, read }, packs) {
  const names = packs.map(({ name }) => name);
  const folders = names.flatMap(packPaths);
  const removed = paths.filter((path) => isUnder(path, folders));
  const kept = paths.filter((path) => !isUnder(path, folders));
  const edited = new Map();
  const change = (path, text) => {
    if (text !== read(path)) edited.set(path, text);
  };
  let tracker = null;
  for (const path of CONFIG_FILES.filter((file) => kept.includes(file))) {
    tracker ??= localTracker(JSON.parse(read(path)));
    change(path, configWithout(read(path), names));
  }
  if (kept.includes('.env.example'))
    change('.env.example', envWithout(read('.env.example'), names));
  // The framework's own records tell its history; a project replaces them with its own.
  for (const path of kept.filter(
    (file) => file.endsWith('.md') && !isUnder(file, DEVELOPMENT_RECORDS),
  ))
    change(path, markdownWithout(read(path), folders));
  if (tracker && kept.includes(tracker)) {
    const issues = JSON.parse(read(tracker));
    const keys = Object.keys(issues.issues ?? {});
    const cited = (files) => {
      const text = files
        .filter((file) => TEXT.test(file) && file !== tracker)
        .map(read)
        .join('\n');
      return new Set(keys.filter((key) => new RegExp(`${escape(key)}(?!\\d)`).test(text)));
    };
    const without = issuesWithout(issues, {
      names: namesOf(packs),
      citedByRemoved: cited(removed),
      // What a pack of the project's own cites is the project's.
      citedByKept: cited(kept.filter((file) => file.startsWith('apps/'))),
    });
    if (without !== issues) edited.set(tracker, `${JSON.stringify(without, null, 2)}\n`);
  }
  return { removed, edited };
}

/** The lines that name one of `packs`: `[{ path, line, text }]`, in the files that may not. */
export function mentions({ paths, read }, packs) {
  if (packs.length === 0) return [];
  const names = namesOf(packs);
  return paths
    .filter((path) => !MAY_NAME.includes(path))
    .flatMap((path) => {
      if (names.test(path)) return [{ path, line: 0, text: 'the path itself' }];
      const text = read(path);
      if (text.includes('\0') || !names.test(text)) return [];
      return text
        .split('\n')
        .map((content, index) => ({ path, line: index + 1, text: content.trim() }))
        .filter(({ text: content }) => names.test(content));
    });
}
