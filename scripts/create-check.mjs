#!/usr/bin/env node
/**
 * `npm run create:check`: a project made from the package passes its gates before anything in it
 * changes (FUT-21). It builds and packs `create-web-qa` from this checkout, installs the tarball in
 * a folder outside the repository, makes a project with it as a person would (git, a first commit,
 * `npm ci --ignore-scripts`) and runs the project's own `npm run gates`. The project must come out
 * with the files it was committed with.
 *
 *   node scripts/create-check.mjs [--keep]      (--keep leaves the folder and prints where it is)
 *
 * The CI runs it on every change, and publish.yml before anything is staged. It needs what the gates
 * need: gitleaks and the browsers. It takes as long as the gates, so they do not run it.
 *
 * Exit codes: 0 the gates of the project pass and nothing in it changed; 1 a step failed.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { buildPackage, packPackage } from './create-package.mjs';
import { REPO_ROOT } from './lib/cli.mjs';
import { gitEnv } from './lib/git.mjs';
import { describeExit, exitCodeOf } from './lib/spawn.mjs';

export const TOOL = 'create-check';
const GENERATOR = join('node_modules', 'create-web-qa', 'index.mjs');
const AUTHOR = ['-c', 'user.name=Create check', '-c', 'user.email=create-check@example.invalid'];

/**
 * Make a project in `dir` from the package file `tarball` that lies there and run its gates:
 * `{ code, lines }`. `run(command, args, cwd)` runs one command and returns its `spawnSync` result
 * (replaced in the tests).
 */
export function checkProject({ dir, tarball, run }) {
  const project = join(dir, 'project');
  const steps = [
    // From the tarball, not the folder it was packed from: npm leaves some files out of a package.
    ['npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', `./${tarball}`], dir],
    ['node', [GENERATOR, 'project'], dir],
    ['git', ['init', '-q', '--initial-branch=main'], project],
    ['git', ['add', '-A'], project],
    ['git', [...AUTHOR, 'commit', '-q', '-m', 'chore: start from web-qa'], project],
    ['npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], project],
    ['npm', ['run', 'gates'], project],
  ];
  for (const [command, args, cwd] of steps) {
    const result = run(command, args, cwd);
    if (exitCodeOf(result) !== 0)
      return {
        code: 1,
        lines: [
          `${[command, ...args].join(' ')} failed in the new project (${describeExit(result)}).`,
        ],
      };
  }
  const status = run('git', ['status', '--porcelain'], project);
  const changed = (status.stdout ?? '').trim();
  if (exitCodeOf(status) !== 0 || changed)
    return {
      code: 1,
      lines: [`installing and running the gates changed the project: ${changed || 'git failed'}`],
    };
  return { code: 0, lines: ['a new project passes its gates before anything in it changes.'] };
}

/** Run a command, its output shown except for `git status`, which the caller reads. */
function runCommand(command, args, cwd) {
  const read = args[0] === 'status';
  const options = { cwd, env: gitEnv(), encoding: 'utf8', stdio: read ? 'pipe' : 'inherit' };
  // `npm` resolves to npm.cmd on Windows only through the shell; its arguments are fixed words and
  // the name npm gave the tarball.
  return command === 'npm'
    ? spawnSync(['npm', ...args].join(' '), { ...options, shell: true })
    : spawnSync(command === 'node' ? process.execPath : command, args, options);
}

function main() {
  const { values } = parseArgs({ options: { keep: { type: 'boolean', default: false } } });
  const dir = mkdtempSync(join(tmpdir(), 'create-web-qa-check-'));
  try {
    const tarball = packPackage(buildPackage(REPO_ROOT, dir).dir);
    const { code, lines } = checkProject({ dir, tarball, run: runCommand });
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
