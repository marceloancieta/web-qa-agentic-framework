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
 * The pack has a small application, a contract and cases (scripts/__fixtures__/trial-pack/), so the
 * check goes past the gates (CI-17): it starts the application, writes its map, runs the
 * accessibility lane and the cases as a pipeline does, publishes the cases to the `local`
 * test-management store, reports the run, and reads both back from the store.
 *
 *   node scripts/create-check.mjs [--keep]      (--keep leaves the folder and prints where it is)
 *
 * The CI runs it on every change, and publish.yml before anything is staged. It needs what the gates
 * need, gitleaks and the browsers, and Docker. It takes longer than the gates, so they do not run it.
 *
 * Exit codes: 0 every step passed, and nothing in the project changed before its pack; 1 a step
 * failed.
 */

import { spawnSync } from 'node:child_process';
import { cpSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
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
const BASE_URL = 'http://localhost:4310';
/** What scaffold:app does not write: the application, its contract and its cases. */
const TRIAL_PACK = join(REPO_ROOT, 'scripts', '__fixtures__', 'trial-pack');
const CASES = ['TC-PRODUCTS-01', 'TC-PRODUCTS-02', 'TC-PRODUCTS-03'];
export const GENERATOR = join('node_modules', 'create-web-qa', 'index.mjs');
export const AUTHOR = [
  '-c',
  'user.name=Create check',
  '-c',
  'user.email=create-check@example.invalid',
];

/**
 * Make a project in `dir` from the package file `tarball` that lies there and run its gates:
 * `{ code, lines }`. `run(command, args, cwd)` runs one command and returns its `spawnSync` result
 * (replaced in the tests).
 */
export function checkProject({
  dir,
  tarball,
  run,
  configure = configurePack,
  readBack = reportProblem,
}) {
  const project = join(dir, 'project');
  const steps = [
    // From the tarball, not the folder it was packed from: npm leaves some files out of a package.
    ['npm', ['install', '--ignore-scripts', '--no-audit', '--no-fund', `./${tarball}`], dir],
    ['node', [GENERATOR, 'project'], dir],
    ['git', ['init', '-q', '--initial-branch=main'], project],
    ['git', ['add', '-A'], project],
    ['git', ['add', '--chmod=+x', '.githooks'], project],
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
  const script = (name, ...args) => [
    'npm',
    ['run', name, ...(args.length ? ['--', ...args] : [])],
    project,
  ];
  const added = failureOf([
    script('scaffold:app', '--name', OWN_PACK, '--base-url', BASE_URL, '--write'),
  ]);
  if (added) return { code: 1, lines: [added] };
  configure(project);
  try {
    const own = failureOf([
      script('app:up', '--pack', OWN_PACK),
      script('app:map', '--pack', OWN_PACK, '--write'),
      ['git', ['add', '-A'], project],
      ['git', [...AUTHOR, 'commit', '-q', '-m', 'test: add our pack'], project],
      script('gates'),
      script('ci:pack', '--pack', OWN_PACK, '--lane', 'a11y'),
      // Last, so the results on disk are the cases' own when they are reported.
      script('ci:pack', '--pack', OWN_PACK),
      script('tm:publish'),
      script('tm:report'),
    ]);
    const problem = own ?? readBack(project);
    if (problem) return { code: 1, lines: [`with a pack of its own: ${problem}`] };
  } finally {
    run(...script('app:down', '--pack', OWN_PACK));
  }
  return {
    code: 0,
    lines: [
      'a new project passes its gates with no pack, and with one of its own,',
      `whose ${CASES.length} cases ran, were published and reported, and read back.`,
    ],
  };
}

/** What the local test-management store lacks of the cases and their run, or null. */
export function reportProblem(project) {
  const store = join(project, 'reports', 'tm', 'local');
  const readJson = (file) => JSON.parse(readFileSync(file, 'utf8'));
  const idOf = (identity) => /TC-[A-Z]+-\d+$/.exec(identity)?.[0];
  const missingFrom = (held) => CASES.filter((id) => !held.includes(id));
  const unpublished = missingFrom(Object.keys(readJson(join(store, 'cases.json'))).map(idOf));
  if (unpublished.length > 0) return `the store has no definition of ${unpublished.join(', ')}.`;
  const runs = readdirSync(join(store, 'runs')).map((file) => readJson(join(store, 'runs', file)));
  if (runs.length !== 1) return `the store has ${runs.length} runs, not 1.`;
  const [{ closedAt, results }] = runs;
  if (!closedAt) return 'the reported run was left open.';
  const passed = Object.entries(results).filter(([, { status }]) => status === 'passed');
  const unproved = missingFrom(passed.map(([identity]) => idOf(identity)));
  return unproved.length > 0 ? `the run has no pass of ${unproved.join(', ')}.` : null;
}

/**
 * What a person adds after scaffold:app: the application, the contract and the cases, the pack's
 * entry in each environment, and its rows in the documents.
 */
export function configurePack(project) {
  const pack = join(project, 'apps', OWN_PACK);
  cpSync(TRIAL_PACK, pack, { recursive: true });
  const packReadme = join(pack, 'README.md');
  writeFileSync(
    packReadme,
    `${readFileSync(packReadme, 'utf8')}| \`specs/products/\` | the list of products and its search |\n`,
  );
  const file = join(project, 'qa-config.example.json');
  const config = JSON.parse(readFileSync(file, 'utf8'));
  // The application has no accounts, so the entry needs no actor.
  const { [OWN_PACK]: scaffolded } = configEntry({ name: OWN_PACK, baseUrl: BASE_URL });
  const entry = { ...scaffolded, actors: {} };
  for (const [name, environment] of Object.entries(config.app.environments))
    environment.packs[OWN_PACK] = name === 'ci' ? { ...entry, ci: { lanes: ['a11y'] } } : entry;
  writeFileSync(file, `${JSON.stringify(config, null, 2)}\n`);
  const readme = join(project, 'README.md');
  const text = readFileSync(readme, 'utf8');
  writeFileSync(readme, withPackRows(text, [{ name: OWN_PACK, title: 'Our Shop' }]));
  const format = spawnSync(
    process.execPath,
    [join('node_modules', 'prettier', 'bin', 'prettier.cjs'), '--write', file, readme, packReadme],
    { cwd: project, encoding: 'utf8' },
  );
  if (exitCodeOf(format) !== 0) throw new Error(`prettier failed: ${format.stderr}`);
}

/** Run a command, its output shown except for `git status`, which the caller reads. */
export function runCommand(command, args, cwd) {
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
