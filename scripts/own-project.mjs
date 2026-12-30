#!/usr/bin/env node
/**
 * Turns a copy of the framework's repository, such as one made with GitHub's "Use this template",
 * into a project like the ones `npm create web-qa` makes (FUT-23), in two steps:
 *
 *   npm run project:own -- --name <project>            prints what it removes and changes
 *   npm run project:own -- --name <project> --write    removes and changes it
 *
 * The framework's records (changelog, backlog, decisions, community files), the source of its
 * package and what publishes it go, this script included. The documents link to the framework's
 * records instead, package.json and qa-config carry the project's name, the README becomes a short
 * one of the project's own, and .web-qa.json records the release. The packs stay as they are:
 * `npm run examples:remove` takes the examples out, before or after.
 *
 * Exit codes: 0 planned or done; 1 failed; 2 usage error.
 */

import { existsSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { projectReadme } from './create-package.mjs';
import { REPO_ROOT } from './lib/cli.mjs';
import { packNames } from './lib/compose.mjs';
import {
  DEVELOPMENT_RECORDS,
  FRAMEWORK_REPOSITORY,
  isUnder,
  ownManifest,
  PACKAGE_DIR,
  readRecord,
  RECORD_FILE,
  REPOSITORY_FILES,
} from './lib/product.mjs';
import { linkedAt, MANIFESTS, projectFiles } from './lib/project-files.mjs';
import { trackedRepository } from './remove-app.mjs';

const README = 'README.md';
/** A name npm and Docker Compose both take. */
const NAME = /^[a-z0-9][a-z0-9-]*$/;

/** What leaves the copy; the README is replaced instead. */
const LEAVES = [
  ...DEVELOPMENT_RECORDS,
  ...REPOSITORY_FILES.filter((path) => path !== README),
  `${PACKAGE_DIR}/`,
];

/** Make the repository under `root` a project called `name`: `{ code, lines }`. */
export function ownProject(root, { name, write = false }) {
  if (!NAME.test(name ?? ''))
    return { code: 2, lines: ['--name must be the name of the project, such as shop-qa.'] };
  const { paths, read } = trackedRepository(root);
  const removed = paths.filter((path) => isUnder(path, LEAVES));
  const release = `v${JSON.parse(read('package.json')).version}`;
  const own = (json) => ownManifest(json, { name, version: '0.0.0' });
  const { edited } = projectFiles(
    { paths: paths.filter((path) => !removed.includes(path) && path !== README), read },
    {
      generated: true,
      link: linkedAt(release),
      own: Object.fromEntries(MANIFESTS.map((file) => [file, own])),
      projectName: name,
    },
  );
  const packs = packNames(root)
    .map((pack) => join(root, 'apps', pack, 'app.json'))
    .filter((file) => existsSync(file))
    .map((file) => JSON.parse(readFileSync(file, 'utf8')));
  edited.set(README, projectReadme(root, { name, release: `release ${release}`, packs }));
  const lines = [
    ...removed.map((path) => `remove ${path}`),
    ...[...edited.keys()].map((path) => `edit   ${path}`),
    `record ${RECORD_FILE}: ${release}`,
  ];
  if (!write)
    return { code: 0, lines: [...lines, 'Nothing changed; run again with --write to apply.'] };
  for (const path of removed) rmSync(join(root, path));
  for (const [path, text] of edited) writeFileSync(join(root, path), text);
  const record = { repository: FRAMEWORK_REPOSITORY, release, ...readRecord(root) };
  writeFileSync(join(root, RECORD_FILE), `${JSON.stringify(record, null, 2)}\n`);
  return { code: 0, lines: [...lines, `This is ${name} now. Then run npm run gates.`] };
}

function main() {
  const { values } = parseArgs({
    options: { name: { type: 'string' }, write: { type: 'boolean', default: false } },
  });
  const { code, lines } = ownProject(REPO_ROOT, values);
  for (const line of lines) (code === 0 ? console.log : console.error)(`own-project: ${line}`);
  process.exitCode = code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main();
  } catch (error) {
    console.error(`own-project: ${error.message}`);
    process.exitCode = error.code?.startsWith('ERR_PARSE_ARGS') ? 2 : 1;
  }
}
