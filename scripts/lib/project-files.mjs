// The files of a release as a project receives them. `create:pack` builds a new project with it, and
// `framework:update` reads the release a project holds and the next one the same way, so nothing the
// project was given differently looks like a change of its own (FUT-21, FUT-23).
import { withoutPacks } from './pack-removal.mjs';
import { linkRecords, ownManifest, withoutFrameworkParts } from './product.mjs';

/** The files that carry the name and version of the project. */
export const MANIFESTS = ['package.json', 'package-lock.json'];
const EXAMPLE_CONFIG = 'qa-config.example.json';
/** The files that may hold a part only the framework's repository needs. */
const MARKED = /\.(?:md|ya?ml)$/;

/** The configuration's text under the project's own name, which its containers take (ADR 0020). */
export const nameConfig = (text, name) =>
  text.replace(/("project":\s*\{\s*"name":\s*)"[^"]*"/, (_, start) => start + JSON.stringify(name));

/**
 * The release `{ paths, read }` as a project holds it: `{ removed, edited }`, as `withoutPacks`
 * returns them.
 *
 *   removed    the example packs the project does not have, `[{ name, title }]`
 *   generated  whether `npm create web-qa` made it: without the parts of the framework's own
 *              repository, and with its documents linked to the framework's records
 *   link       how such a document is linked, a function of `(text, path)`
 *   own        the project's package.json by file name, for the name and version it keeps; a file
 *              left out stays as released
 *   projectName  the project's name in the example configuration, when it has one of its own
 */
export function projectFiles(
  { paths, read },
  { removed = [], generated = false, link = (text) => text, own = {}, projectName },
) {
  const plan = removed.length
    ? withoutPacks({ paths, read }, removed)
    : { removed: [], edited: new Map() };
  const gone = new Set(plan.removed);
  const { edited } = plan;
  const change = (path, become) => {
    const before = edited.get(path) ?? read(path);
    const after = become(before);
    if (after !== before) edited.set(path, after);
  };
  for (const path of paths.filter((file) => !gone.has(file))) {
    if (MANIFESTS.includes(path) && own[path])
      change(path, (text) => `${JSON.stringify(own[path](JSON.parse(text)), null, 2)}\n`);
    if (path === EXAMPLE_CONFIG && projectName)
      change(path, (text) => nameConfig(text, projectName));
    if (generated && MARKED.test(path)) change(path, withoutFrameworkParts);
    if (generated && path.endsWith('.md')) change(path, (text) => link(text, path));
  }
  return plan;
}

/** How a new project's documents link to the framework's records at `tag`. */
export const linkedAt = (tag) => (text, path) => linkRecords(text, path, tag);

/** The manifests of a new project before it has a name: the framework's own, without its author. */
export const newManifests = Object.fromEntries(
  MANIFESTS.map((file) => [file, (json) => ownManifest(json, {})]),
);
