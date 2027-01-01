#!/usr/bin/env node
/**
 * `npm run update:check`: a project made from the last release takes the next one and passes its
 * gates (CI-17). It installs `create-web-qa` at the last release from the npm registry, makes a
 * project with it outside the repository, and follows the guide (docs/guides/adopting.md, "Take a
 * later release") to the commit this checkout is at, published from a local copy of the repository
 * as if it were the next release. What it reads is committed: an uncommitted change is not tried.
 *
 *   node scripts/update-check.mjs [--keep]      (--keep leaves the folder and prints where it is)
 *
 * It needs the release tags, the registry, and what the gates need: gitleaks and the browsers.
 *
 * Exit codes: 0 the updated project passes its gates; 1 a step failed, or the update conflicts.
 */

import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { AUTHOR, GENERATOR, runCommand } from './create-check.mjs';
import { trackedRepository } from './remove-app.mjs';
import { REPO_ROOT } from './lib/cli.mjs';
import { gitEnv } from './lib/git.mjs';
import { packPaths } from './lib/product.mjs';
import { examplePacks } from './lib/pack-removal.mjs';
import { describeExit, exitCodeOf } from './lib/spawn.mjs';

const TOOL = 'update-check';
const TAG = /^v(\d+)\.(\d+)\.(\d+)$/;

/** The updater of the later release, which only a project of v0.4.0 takes first. */
const UPDATER = [
  'scripts/framework-update.mjs',
  'scripts/remove-app.mjs',
  'scripts/lib/product.mjs',
  'scripts/lib/project-files.mjs',
  'scripts/lib/pack-removal.mjs',
];

/** What a project of v0.4.0 holds that only the framework's repository uses; it has them no more. */
const LEFTOVERS = [
  '.github/workflows/publish.yml',
  'scripts/create-*.mjs',
  'scripts/__tests__/readme.test.mjs',
];

/** The last release among `tags`, and the name the next one goes by here: `{ last, next }`. */
export function releasesFrom(tags) {
  const releases = tags
    .map((tag) => TAG.exec(tag))
    .filter(Boolean)
    .map(([, ...numbers]) => numbers.map(Number))
    .sort((a, b) => a[0] - b[0] || a[1] - b[1] || a[2] - b[2]);
  if (releases.length === 0)
    throw new Error('no release tag; fetch them with git fetch --tags, or a full checkout.');
  const [major, minor, patch] = releases.at(-1);
  return { last: `v${major}.${minor}.${patch}`, next: `v${major}.${minor + 1}.0` };
}

/**
 * Update a project of the release `last` to `next`, which `upstream` holds, in the folder `dir`:
 * `{ code, lines }`. `run(command, args, cwd)` runs one command and returns its `spawnSync` result
 * (replaced in the tests, as `has` and `write` are); `examples` names the example packs.
 */
export function checkUpdate({
  dir,
  upstream,
  last,
  next,
  examples = [],
  run,
  has = existsSync,
  write = writeFileSync,
}) {
  const project = join(dir, 'project');
  const npm = (...args) => ['npm', args, project];
  const git = (...args) => ['git', args, project];
  const commit = (message) => git(...AUTHOR, 'commit', '-q', '-m', message);
  // Specs of v0.4.0 have errors that a later core finds, and an update never changes a pack.
  const packs = examples.flatMap(packPaths);
  const steps = [
    [
      'npm',
      ['install', '--ignore-scripts', '--no-audit', '--no-fund', `create-web-qa@${last.slice(1)}`],
      dir,
    ],
    ['node', [GENERATOR, 'project'], dir],
    git('init', '-q', '--initial-branch=main'),
    git('add', '-A'),
    commit(`chore: start from web-qa ${last}`),
    // From v0.5.0 on a project updates itself. Taking the updater first would also leave nothing to
    // commit when the two releases hold the same one, and git fails an empty commit.
    ...(last === 'v0.4.0'
      ? [
          git('fetch', '-q', '--no-tags', upstream, `refs/tags/${next}`),
          git('checkout', 'FETCH_HEAD', '--', ...UPDATER),
          git('rm', '-r', '-q', '--', ...LEFTOVERS),
          git('rm', '-r', '-q', '--', ...packs),
          git('checkout', 'FETCH_HEAD', '--', ...packs),
          commit(`chore: take the updater of web-qa ${next}`),
        ]
      : []),
    npm('ci', '--ignore-scripts', '--no-audit', '--no-fund'),
    npm('run', 'framework:update', '--', '--repository', upstream, '--to', next, '--write'),
    git('add', '-A'),
    git('add', '--chmod=+x', '.githooks'),
    commit(`chore: update to web-qa ${next}`),
    npm('ci', '--ignore-scripts', '--no-audit', '--no-fund'),
    ...(last === 'v0.4.0'
      ? [
          npm('run', 'examples:remove', '--', '--write'),
          git('add', '-A'),
          commit('chore: remove the examples'),
        ]
      : []),
    npm('run', 'gates'),
  ];
  for (const [command, args, cwd] of steps) {
    // The README v0.4.0 gave a project is the framework's: a person writes the project's own.
    if (last === 'v0.4.0' && args.includes('examples:remove'))
      write(join(project, 'README.md'), '# Project\n');
    const result = run(command, args, cwd);
    if (exitCodeOf(result) !== 0)
      return {
        code: 1,
        lines: [`${[command, ...args].join(' ')} failed (${describeExit(result)}).`],
      };
  }
  if (!has(join(project, '.web-qa.json')))
    return { code: 1, lines: ['the update left no record of the release.'] };
  return { code: 0, lines: [`a project of ${last} takes this release and passes its gates.`] };
}

/** A copy of the repository whose tag `next` is the commit this checkout is at. */
function publishLocally(dir, next) {
  const upstream = join(dir, 'upstream');
  const git = (args, cwd) => {
    const result = spawnSync('git', args, { cwd, env: gitEnv(), encoding: 'utf8' });
    if (exitCodeOf(result) !== 0) throw new Error(`git ${args[0]} failed: ${result.stderr}`);
    return result.stdout.trim();
  };
  git(['clone', '-q', '--bare', REPO_ROOT, upstream], dir);
  git(['tag', '-f', next, git(['rev-parse', 'HEAD'], REPO_ROOT)], upstream);
  return upstream;
}

function main() {
  const { values } = parseArgs({ options: { keep: { type: 'boolean', default: false } } });
  // On a release's own tag, the release before it: the new one is not in the registry yet.
  const tags = spawnSync('git', ['tag', '--no-contains', 'HEAD'], {
    cwd: REPO_ROOT,
    env: gitEnv(),
    encoding: 'utf8',
  });
  const { last, next } = releasesFrom((tags.stdout ?? '').split(/\r?\n/));
  const dir = mkdtempSync(join(tmpdir(), 'web-qa-update-check-'));
  try {
    const upstream = publishLocally(dir, next);
    const examples = examplePacks(trackedRepository(REPO_ROOT)).map(({ name }) => name);
    const { code, lines } = checkUpdate({ dir, upstream, last, next, examples, run: runCommand });
    for (const line of lines) (code === 0 ? console.log : console.error)(`${TOOL}: ${line}`);
    return code;
  } finally {
    if (values.keep) console.log(`${TOOL}: kept ${dir}`);
    else rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    process.exitCode = main();
  } catch (error) {
    console.error(`${TOOL}: ${error.message}`);
    process.exitCode = 1;
  }
}
