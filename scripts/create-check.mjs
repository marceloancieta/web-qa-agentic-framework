#!/usr/bin/env node
/**
 * `npm run create:check`: a project made from the package passes its gates before anything in it
 * changes (FUT-21). It builds and packs `create-web-qa` from this checkout, installs the tarball in
 * a folder outside the repository, makes a project with it as a person would (git, a first commit,
 * `npm ci --ignore-scripts`) and runs the project's own `npm run gates`. The project must come out
 * with the files it was committed with. Then it adds a pack of the project's own with
 * `npm run scaffold:app`, configures it as the guide says and runs the gates again (FUT-23): a
 * project has to pass with no pack and with only its own.
 *
 *   node scripts/create-check.mjs [--keep]      (--keep leaves the folder and prints where it is)
 *
 * The CI runs it on every change, and publish.yml before anything is staged. It needs what the gates
 * need: gitleaks and the browsers. It takes as long as the gates, so they do not run it.
 *
 * Exit codes: 0 the gates of the project pass and nothing in it changed; 1 a step failed.
 */

import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { buildPackage, packPackage, withPackRows } from './create-package.mjs';
import { REPO_ROOT } from './lib/cli.mjs';
import { gitEnv } from './lib/git.mjs';
import { describeExit, exitCodeOf } from './lib/spawn.mjs';
import { configEntry } from './scaffold-app.mjs';

export const TOOL = 'create-check';
const OWN_PACK = 'our-shop';
const GENERATOR = join('node_modules', 'create-web-qa', 'index.mjs');
const AUTHOR = ['-c', 'user.name=Create check', '-c', 'user.email=create-check@example.invalid'];

/**
 * Make a project in `dir` from the package file `tarball` that lies there and run its gates:
 * `{ code, lines }`. `run(command, args, cwd)` runs one command and returns its `spawnSync` result
 * (replaced in the tests).
 */
export function checkProject({ dir, tarball, run, configure = configurePack }) {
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
  /** Run the steps in order; the line that says which one failed, or null. */
  const failureOf = (list) => {
    for (const [command, args, cwd] of list) {
      const result = run(command, args, cwd);
      if (exitCodeOf(result) !== 0)
        return `${[command, ...args].join(' ')} failed in the new project (${describeExit(result)}).`;
    }
    return null;
  };
  const failed = failureOf(steps);
  if (failed) return { code: 1, lines: [failed] };
  const status = run('git', ['status', '--porcelain'], project);
  const changed = (status.stdout ?? '').trim();
  if (exitCodeOf(status) !== 0 || changed)
    return {
      code: 1,
      lines: [`installing and running the gates changed the project: ${changed || 'git failed'}`],
    };
  const scaffold = ['--name', OWN_PACK, '--base-url', 'http://localhost:4000', '--write'];
  const added = failureOf([['npm', ['run', 'scaffold:app', '--', ...scaffold], project]]);
  if (added) return { code: 1, lines: [added] };
  configure(project);
  const own = failureOf([
    ['git', ['add', '-A'], project],
    ['git', [...AUTHOR, 'commit', '-q', '-m', 'test: add our pack'], project],
    ['npm', ['run', 'gates'], project],
  ]);
  if (own) return { code: 1, lines: [`with a pack of its own: ${own}`] };
  return {
    code: 0,
    lines: ['a new project passes its gates with no pack, and with one of its own.'],
  };
}

/** What a person adds after scaffold:app: the pack's entry in each environment, its README row. */
export function configurePack(project) {
  const file = join(project, 'qa-config.example.json');
  const config = JSON.parse(readFileSync(file, 'utf8'));
  const entry = configEntry({ name: OWN_PACK, baseUrl: 'http://localhost:4000' });
  for (const environment of Object.values(config.app.environments))
    Object.assign(environment.packs, entry);
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  const readme = join(project, 'README.md');
  const text = readFileSync(readme, 'utf8');
  writeFileSync(readme, withPackRows(text, [{ name: OWN_PACK, title: 'Our Shop' }]));
  const format = spawnSync(
    process.execPath,
    [join('node_modules', 'prettier', 'bin', 'prettier.cjs'), '--write', file, readme],
    { cwd: project, encoding: 'utf8' },
  );
  if (exitCodeOf(format) !== 0) throw new Error(`prettier failed: ${format.stderr}`);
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
