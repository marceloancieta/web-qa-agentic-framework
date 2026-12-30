#!/usr/bin/env node
/**
 * `npm run create:pack`: builds the `create-web-qa` package (packages/create-web-qa) with the
 * framework's product as its template, and packs it with `npm pack`. Nothing is published here:
 * `.github/workflows/publish.yml` publishes the folder this builds, from a release tag (FUT-12).
 *
 *   node scripts/create-package.mjs [--out <dir>] [--tag vX.Y.Z]   (default out: reports/create-web-qa)
 *
 * The template is every tracked file that is product (scripts/lib/product.mjs) without the example
 * packs: the framework's development records stay out, and so do the package's own source and what
 * serves only the framework's repository. Markdown links into a record become links to that file in
 * the framework's repository at the release tag, so the generated project's documents still lead to
 * them; a document left with a link inside a link stops the build. The README is the project's own
 * (packages/create-web-qa/project-readme.md). `examples/` holds what `--with-examples` puts over the
 * template: the packs, and each shared file as it is with them. `.gitignore` travels as `gitignore`,
 * since npm leaves `.gitignore` out of a package, and the generator puts it back.
 *
 * `--tag` builds a release: it refuses a checkout that is not that tag, clean and on `main`, with
 * the package at the tag's version, and records the tag in `release.json` beside the package. The
 * package's `prepublishOnly` (prepublish.mjs) refuses a folder built without it, since a published
 * version can never be replaced.
 *
 * Exit codes: 0 packed; 1 the release checks, the build or `npm pack` failed.
 */

import { spawnSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from './lib/cli.mjs';
import { gitEnv } from './lib/git.mjs';
import { examplePacks } from './lib/pack-removal.mjs';
import { isProduct, nestedLinks, PACKAGE_DIR } from './lib/product.mjs';
import { linkedAt, newManifests, projectFiles } from './lib/project-files.mjs';
import { spawnFailure } from './lib/spawn.mjs';

/** The files of the package's source folder that the build copies; `files` decides what ships. */
const SOURCE_FILES = ['package.json', 'index.mjs', 'README.md', 'prepublish.mjs'];
const PROJECT_README = 'project-readme.md';
const RELEASE_TAG = /^v\d+\.\d+\.\d+$/;

/** The tracked files the package ships as its template, in `git ls-files` order. */
export function shippedFiles(root = REPO_ROOT) {
  const run = spawnSync('git', ['ls-files', '-z'], { cwd: root, env: gitEnv(), encoding: 'utf8' });
  if (run.status !== 0) throw new Error(`git ls-files failed: ${run.stderr}`);
  return run.stdout.split('\0').filter(Boolean).filter(isProduct);
}

/**
 * Why the checkout cannot be released as `tag`, empty when it can: the tag names the package's
 * version, and the checkout is that tag, clean, on `main`. `git` runs a git command (replaced in
 * the tests) and returns its `spawnSync` result.
 */
export function releaseProblems(tag, { version, git }) {
  if (!RELEASE_TAG.test(tag ?? '')) return [`"${tag ?? ''}" is not a release tag vX.Y.Z`];
  const problems = [];
  if (tag !== `v${version}`)
    problems.push(
      `the package is ${version}, not ${tag.slice(1)}; a release tags its release commit`,
    );
  const tagged = git(['rev-parse', '--verify', '--quiet', `${tag}^{commit}`]);
  if (tagged.status !== 0) return [...problems, `the tag ${tag} does not exist`];
  const commit = tagged.stdout.trim();
  if (git(['rev-parse', 'HEAD']).stdout.trim() !== commit)
    problems.push(`the checkout is not ${tag}; check the tag out`);
  if (git(['status', '--porcelain']).stdout.trim() !== '')
    problems.push('the working tree has changes, and the build reads it');
  if (git(['merge-base', '--is-ancestor', commit, 'origin/main']).status !== 0)
    problems.push(`${tag} is not on origin/main; a release is a tag on main`);
  return problems;
}

/**
 * Build the package folder under `out`: `{ dir, files, examples }`, the template's files and the
 * packs `examples/` adds. `tag` is the release it was built for,
 * recorded in `release.json` (not shipped) for the package's prepublish check; null outside one.
 */
export function buildPackage(
  root = REPO_ROOT,
  out = join(root, 'reports', 'create-web-qa'),
  { tag: release = null } = {},
) {
  const manifest = JSON.parse(readFileSync(join(root, PACKAGE_DIR, 'package.json'), 'utf8'));
  const tag = `v${manifest.version}`;
  const dir = join(out, 'package');
  rmSync(dir, { recursive: true, force: true });
  mkdirSync(dir, { recursive: true });
  for (const name of SOURCE_FILES) cpSync(join(root, PACKAGE_DIR, name), join(dir, name));
  writeFileSync(join(dir, 'release.json'), `${JSON.stringify({ tag: release }, null, 2)}\n`);
  const product = {
    paths: shippedFiles(root),
    read: (path) => readFileSync(join(root, path), 'utf8'),
  };
  const examples = examplePacks(product);
  writeFileSync(join(dir, 'examples.json'), `${JSON.stringify(examples, null, 2)}\n`);
  const project = (removed) =>
    projectFiles(product, {
      removed,
      generated: true,
      link: linkedAt(tag),
      own: newManifests,
    });
  const [bare, whole] = [project(examples), project([])];

  const nested = [];
  const place = (folder, file, text) => {
    const target = join(dir, folder, file === '.gitignore' ? 'gitignore' : file);
    mkdirSync(dirname(target), { recursive: true });
    if (text === undefined) return cpSync(join(root, file), target);
    writeFileSync(target, text);
  };
  const write = (folder, file, edited) => {
    const text = edited.get(file);
    if (file.endsWith('.md'))
      nested.push(...nestedLinks(text ?? product.read(file)).map((link) => `${file}: ${link}`));
    place(folder, file, text);
  };
  const gone = new Set(bare.removed);
  const files = product.paths.filter((file) => !gone.has(file));
  for (const file of files) write('template', file, bare.edited);
  for (const file of product.paths)
    if (gone.has(file) || bare.edited.get(file) !== whole.edited.get(file))
      write('examples', file, whole.edited);
  if (nested.length > 0) throw new Error(`a link inside a link:\n  ${nested.join('\n  ')}`);

  const readme = projectReadme(root);
  place('template', 'README.md', readme);
  place('examples', 'README.md', projectReadme(root, { packs: examples }));
  return { dir, files: [...files, 'README.md'], examples };
}

/**
 * The README of a new project, from the one the package keeps. The generator fills `{{name}}` and
 * `{{release}}` when this does not. Its links are written from where it is kept, so lint:docs checks
 * them; a project has it at the root.
 */
export function projectReadme(
  root,
  { name = '{{name}}', release = '{{release}}', packs = [] } = {},
) {
  const kept = readFileSync(join(root, PACKAGE_DIR, PROJECT_README), 'utf8');
  const readme = kept
    .replaceAll('](../../', '](')
    .replaceAll('{{name}}', name)
    .replaceAll('{{release}}', release);
  return withPackRows(readme, packs);
}

/** The README of a project with a row for each pack in its table of applications. */
export function withPackRows(readme, packs) {
  const rows = packs.map(
    ({ name, title }) => `| [\`${name}\`](apps/${name}/README.md) | ${title} |\n`,
  );
  return readme.replace(/(\| Pack \| Application \|\n\|---\|---\|\n)/, `$1${rows.join('')}`);
}

/** Pack the folder `buildPackage` made with `npm pack`, beside it: the tarball's file name. */
export function packPackage(dir) {
  // A fixed command through the shell, as lanes.mjs does, so `npm` resolves to npm.cmd on Windows;
  // the destination is the folder above the package, so no path goes into the command.
  const pack = spawnSync('npm pack --pack-destination ..', {
    cwd: dir,
    encoding: 'utf8',
    shell: true,
  });
  if (pack.status !== 0)
    throw new Error(`npm pack failed: ${spawnFailure(pack) ?? pack.stderr.trim()}`);
  return pack.stdout.trim().split('\n').at(-1);
}

function main() {
  const { values } = parseArgs({ options: { out: { type: 'string' }, tag: { type: 'string' } } });
  const out = resolve(values.out ?? join(REPO_ROOT, 'reports', 'create-web-qa'));
  if (values.tag !== undefined) {
    const { version } = JSON.parse(
      readFileSync(join(REPO_ROOT, PACKAGE_DIR, 'package.json'), 'utf8'),
    );
    const git = (args) =>
      spawnSync('git', args, { cwd: REPO_ROOT, env: gitEnv(), encoding: 'utf8' });
    const problems = releaseProblems(values.tag, { version, git });
    if (problems.length > 0) throw new Error(`not a release: ${problems.join('; ')}`);
  }
  const { dir, files } = buildPackage(REPO_ROOT, out, { tag: values.tag ?? null });
  console.log(`create-package: ${files.length} template files; ${join(out, packPackage(dir))}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main();
  } catch (error) {
    console.error(`create-package: ${error.message}`);
    process.exitCode = 1;
  }
}
