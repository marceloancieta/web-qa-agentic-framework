#!/usr/bin/env node
/**
 * `npm run framework:update -- --to v<x.y.z>`: takes a later release of the framework into a
 * project that adopted it, either a copy made with GitHub's "Use this template" or a project made
 * by `npm create web-qa`. Such a project shares no history with the framework, so the update is a
 * patch: the difference between the release the project holds and the one asked for, over the
 * product files only (scripts/lib/product.mjs), applied with a three-way merge so the project's own
 * changes stay. The framework's development records, the source of the package that makes a project
 * and the app packs are never touched.
 *
 * What the project was given is not the release byte for byte: its package.json and lockfile carry
 * its own name and version, and in a project of `npm create web-qa` the documents link to the
 * framework's records and leave out what serves only its repository. A project without the example
 * packs has no trace of them: those that .web-qa.json records as `removed`, and any example of the
 * later release whose folder the project does not hold. Both releases are read as the project would
 * have received them (scripts/lib/project-files.mjs), so none of that is taken for a change of the
 * project's own, and an update brings none of it back (FUT-21, FUT-23).
 *
 *   node scripts/framework-update.mjs --to <tag> [--from <tag>] [--repository <url>] [--write]
 *
 * Without --write it fetches both releases and prints what would change. With --write it applies
 * the patch to the working tree and the index and records the new release in `.web-qa.json`;
 * conflicts are left with markers for a person to resolve. The release the project holds is read
 * from `.web-qa.json` (`release`, `repository`) unless --from or --repository say otherwise; the
 * repository defaults to the framework's (scripts/lib/product.mjs). The first update of a copy
 * names its release with --from, and the update records it.
 *
 * Exit codes: 0 planned, or applied cleanly; 1 refused (a tree with uncommitted changes, an unknown
 * release, a release that is not later) or applied with conflicts; 2 usage error.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from './lib/cli.mjs';
import { gitEnv } from './lib/git.mjs';
import { examplePacks } from './lib/pack-removal.mjs';
import {
  DEVELOPMENT_RECORDS,
  FRAMEWORK_REPOSITORY,
  isAdopterOwned,
  isProduct,
  isUnder,
  linkRecords,
  ownManifest,
  readRecord,
  RECORD_FILE,
} from './lib/product.mjs';
import { MANIFESTS, projectFiles } from './lib/project-files.mjs';

const TAG = /^v(\d+)\.(\d+)\.(\d+)$/;
const REF_PREFIX = 'refs/web-qa/';
/** The last release whose documents had a link inside a link (FUT-22). */
const LAST_NESTED = 'v0.4.0';
/** The last release that gave a project the framework's author, description and own scripts. */
const LAST_WHOLE = 'v0.4.0';

/** `[major, minor, patch]` of a release tag, or null when it is not `v<x.y.z>`. */
export function releaseOf(tag) {
  const match = TAG.exec(String(tag ?? ''));
  return match ? match.slice(1).map(Number) : null;
}

/** True when release tag `a` comes after `b`. */
export function isLater(a, b) {
  const [x, y] = [releaseOf(a), releaseOf(b)];
  for (let index = 0; index < 3; index += 1) if (x[index] !== y[index]) return x[index] > y[index];
  return false;
}

/** True when a path changed between releases belongs to the update. */
export const isUpdated = (path) => isProduct(path) && !isAdopterOwned(path);

function git(root, args, input, env = {}) {
  const run = spawnSync('git', args, {
    cwd: root,
    env: { ...gitEnv(), ...env },
    encoding: 'utf8',
    input,
    maxBuffer: 256 * 1024 * 1024, // the patch of a release holds every file it changes
  });
  return { ok: run.status === 0, stdout: run.stdout ?? '', stderr: (run.stderr ?? '').trim() };
}

/** The output of a git command that must succeed. */
function must(root, args, input, env) {
  const run = git(root, args, input, env);
  if (!run.ok) throw new Error(`git ${args[0]} failed: ${run.stderr}`);
  return run.stdout;
}

/** A release's document as `npm create web-qa` of that release wrote it. */
const linkedAsIn = (tag) => (text, path) => {
  const linked = linkRecords(text, path, tag);
  if (isLater(tag, LAST_NESTED)) return linked;
  return linked.replace(/`([\w./-]+\.md)`/g, (whole, record) =>
    isUnder(record, DEVELOPMENT_RECORDS)
      ? `[${record}](${FRAMEWORK_REPOSITORY}/blob/${tag}/${record})`
      : whole,
  );
};

/** The project's own name and version for its manifests, and what a release up to 0.4.0 left in. */
function ownManifests(root, tag) {
  const manifests = MANIFESTS.filter((file) => existsSync(join(root, file)));
  return Object.fromEntries(
    manifests.map((file) => {
      const own = JSON.parse(readFileSync(join(root, file), 'utf8'));
      return [file, (json) => (isLater(tag, LAST_WHOLE) ? ownManifest : renamed)(json, own)];
    }),
  );
}

/** True when the project's documents link to the records at `tag`: `npm create web-qa` made it. */
function isGenerated(root, tag) {
  const link = `${FRAMEWORK_REPOSITORY}/blob/${tag}/`;
  return git(root, ['grep', '-q', '-F', '-e', link, '--', '*.md']).ok;
}

/** A manifest under the project's name and version, with everything else as released. */
function renamed(json, own) {
  const { name, version } = ownManifest(json, own);
  const mine = { ...(name ? { name } : {}), ...(version ? { version } : {}) };
  const packages = json.packages?.['']
    ? { packages: { ...json.packages, '': { ...json.packages[''], ...mine } } }
    : {};
  return { ...json, ...mine, ...packages };
}

/** The name the project gives itself in its example configuration, or undefined. */
function configuredName(root) {
  const file = join(root, 'qa-config.example.json');
  return existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')).project?.name : undefined;
}

/**
 * The example packs the project does not hold: the ones on record, and those of the fetched release
 * `tag` that have no folder in it, since an update never brings a pack (`[{ name, title }]`).
 */
function absentExamples(root, tag, record) {
  const known = record.removed ?? [];
  const ref = `${REF_PREFIX}${tag}`;
  const paths = must(root, ['ls-tree', '-r', '-z', '--name-only', ref, '--', 'apps/']).split('\0');
  const read = (path) => must(root, ['cat-file', 'blob', `${ref}:${path}`]);
  const absent = examplePacks({ paths, read }).filter(
    ({ name }) =>
      !known.some((pack) => pack.name === name) && !existsSync(join(root, 'apps', name)),
  );
  return [...known, ...absent];
}

/** The tree of a fetched release as the project received it, or would have: its object id. */
function receivedTree(root, tag, { generated, removed }) {
  const dir = mkdtempSync(join(tmpdir(), 'web-qa-update-'));
  const index = { GIT_INDEX_FILE: join(dir, 'index') };
  try {
    must(root, ['read-tree', `${REF_PREFIX}${tag}`], undefined, index);
    const entries = new Map(
      must(root, ['ls-files', '--stage', '-z'], undefined, index)
        .split('\0')
        .filter(Boolean)
        .map((entry) => {
          const [info, path] = entry.split('\t');
          const [mode, object] = info.split(' ');
          return [path, { mode, object }];
        }),
    );
    const texts = new Map();
    const read = (path) => {
      if (!texts.has(path))
        texts.set(path, must(root, ['cat-file', 'blob', entries.get(path).object]));
      return texts.get(path);
    };
    // What the update never takes needs no reading; the packs do, for the issues only they cite.
    const paths = [...entries.keys()].filter((path) => isUpdated(path) || isAdopterOwned(path));
    const { edited } = projectFiles(
      { paths, read },
      {
        removed,
        generated,
        link: linkedAsIn(tag),
        own: ownManifests(root, tag),
        projectName: configuredName(root),
      },
    );
    for (const [path, text] of edited) {
      const written = must(root, ['hash-object', '-w', '--stdin'], text).trim();
      const { mode } = entries.get(path);
      must(root, ['update-index', '--cacheinfo', `${mode},${written},${path}`], undefined, index);
    }
    return must(root, ['write-tree'], undefined, index).trim();
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * The changes between two trees that the update takes: `[{ status, path }]`, with status A (added),
 * M (modified) or D (deleted); a rename is a deletion and an addition.
 */
function plannedChanges(root, from, to) {
  return must(root, ['diff', '--no-renames', '--name-status', from, to])
    .split('\n')
    .filter(Boolean)
    .map((line) => {
      const [status, path] = line.split('\t');
      return { status: status.charAt(0), path };
    })
    .filter((change) => isUpdated(change.path));
}

/** Fetch both release tags into refs of their own, so they never mix with the project's tags. */
function fetchReleases(root, repository, tags) {
  const refspecs = tags.map((tag) => `+refs/tags/${tag}:${REF_PREFIX}${tag}`);
  const fetched = git(root, ['fetch', '--no-tags', '--quiet', repository, ...refspecs]);
  if (!fetched.ok)
    throw new Error(`cannot fetch ${tags.join(' and ')} from ${repository}: ${fetched.stderr}`);
}

/** Apply the planned changes with a three-way merge; the paths left with conflicts. */
function applyChanges(root, from, to, paths) {
  const patch = must(root, ['diff', '--no-renames', '--binary', from, to, '--', ...paths]);
  const applied = git(root, ['apply', '--3way', '--index', '--whitespace=nowarn'], patch);
  if (applied.ok) return [];
  const unmerged = git(root, ['diff', '--name-only', '--diff-filter=U']);
  const conflicts = unmerged.stdout.split('\n').filter(Boolean);
  if (conflicts.length === 0) throw new Error(`git apply failed: ${applied.stderr}`);
  return conflicts;
}

/** Run an update: `{ code, lines }`, the exit code and what to print. */
export function frameworkUpdate(root, { to, from, repository, write = false }) {
  const record = readRecord(root);
  const source = {
    from: from ?? record.release,
    repository: repository ?? record.repository ?? FRAMEWORK_REPOSITORY,
  };
  if (!releaseOf(to))
    return { code: 2, lines: [`--to must be a release tag such as v0.2.0, got "${to ?? ''}".`] };
  if (!releaseOf(source.from))
    return {
      code: 2,
      lines: [
        `no release to update from: pass --from v<x.y.z>, or record it in ${RECORD_FILE} (release).`,
      ],
    };
  if (!isLater(to, source.from))
    return {
      code: 1,
      lines: [`${to} is not later than ${source.from}, the release this project holds.`],
    };
  const status = git(root, ['status', '--porcelain']);
  if (!status.ok) return { code: 1, lines: [`not a git repository: ${status.stderr}`] };
  if (status.stdout.trim())
    return {
      code: 1,
      lines: ['the working tree has uncommitted changes; commit or stash them first.'],
    };

  fetchReleases(root, source.repository, [source.from, to]);
  const generated = isGenerated(root, source.from);
  const removed = absentExamples(root, to, record);
  const fromTree = receivedTree(root, source.from, { generated, removed });
  const toTree = receivedTree(root, to, { generated, removed });
  const changes = plannedChanges(root, fromTree, toTree);
  const lines = [
    `${source.from} -> ${to}: ${changes.length} product file(s) change`,
    ...changes.map((change) => `  ${change.status} ${change.path}`),
  ];
  if (!write)
    return { code: 0, lines: [...lines, 'Nothing written; run again with --write to apply.'] };
  if (changes.length === 0) return { code: 0, lines };

  const conflicts = applyChanges(
    root,
    fromTree,
    toTree,
    changes.map((change) => change.path),
  );
  const next = {
    ...record,
    repository: source.repository,
    release: to,
    ...(removed.length > 0 ? { removed } : {}),
  };
  writeFileSync(join(root, RECORD_FILE), `${JSON.stringify(next, null, 2)}\n`);
  const then = changes.some((change) => change.path === 'package-lock.json')
    ? 'Then run npm ci --ignore-scripts, and npm run gates.'
    : 'Then run npm run gates.';
  if (conflicts.length)
    return {
      code: 1,
      lines: [
        ...lines,
        `Applied with ${conflicts.length} conflict(s); resolve the markers and git add each file:`,
        ...conflicts.map((path) => `  ${path}`),
        then,
      ],
    };
  return { code: 0, lines: [...lines, `Applied; the changes are staged. ${then}`] };
}

function main() {
  let values;
  try {
    ({ values } = parseArgs({
      options: {
        to: { type: 'string' },
        from: { type: 'string' },
        repository: { type: 'string' },
        write: { type: 'boolean', default: false },
      },
    }));
  } catch (error) {
    console.error(`framework-update: ${error.message}`);
    process.exit(2);
  }
  const { code, lines } = frameworkUpdate(REPO_ROOT, values);
  for (const line of lines) (code === 0 ? console.log : console.error)(`framework-update: ${line}`);
  process.exitCode = code;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main();
  } catch (error) {
    console.error(`framework-update: ${error.message}`);
    process.exitCode = 1;
  }
}
