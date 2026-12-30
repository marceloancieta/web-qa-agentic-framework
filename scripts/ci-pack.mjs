#!/usr/bin/env node
/**
 * One pack's run on a CI agent, or one lane of it (ADR 0020):
 *
 *   npm run ci:pack -- --pack <pack> [playwright options]
 *   npm run ci:pack -- --pack <pack> --lane <lane> [playwright options]
 *
 * It starts the application the pack brings, when it brings one, and runs the pack's projects. A CI
 * agent starts it empty, so an account the environment does not name is made up for the run
 * (`runEnv` of apps/<pack>/service/service.mjs) and held in memory only: nothing is stored as a
 * secret, written to disk or printed, and the run's redaction knows it because the actor's account
 * carries it. A value the environment already has is kept. A second call on a running application
 * keeps its data.
 *
 * A lane is one of `scripts/lanes.mjs`, or `visual`, which runs in the pinned container and reaches
 * the application by its service name, since a Linux agent publishes its port on 127.0.0.1 only. Its
 * JSON report is reports/lanes/<lane>-<pack>.json, so the packs of one job keep a report each;
 * QA_JSON_REPORT, when set, decides.
 *
 * `lighthouse` is taken too; it runs no Playwright test and writes to reports/lighthouse.
 * QA_CI_WORKERS sets the Playwright workers of an agent, except in a lane that fixes its own.
 *
 * Exit codes: 2 the configuration or the arguments are wrong; otherwise the code of the start when
 * it failed, then the code of the Playwright run or the lane.
 */

import { spawnSync } from 'node:child_process';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { LANES } from './lanes.mjs';
import { appService, runEnvironment } from './lib/app-service.mjs';
import { REPO_ROOT } from './lib/cli.mjs';
import { hasService, laneContainerArgs, serviceUrl } from './lib/compose.mjs';
import { loadLocalEnv } from './lib/env.mjs';
import { packEntry, packVariable } from './lib/qa-config.mjs';
import { exitCodeOf, spawnFailure } from './lib/spawn.mjs';

const NAME = /^[a-z][a-z0-9-]*$/;

/**
 * What the arguments run: `{ pack, lane, args, report }`, with `lane` and `report` null for the
 * pack's specs, or `{ refusal }`. `--pack` and `--lane` come first, in either order; `args` are those
 * of Playwright or of the lane.
 */
export function runPlan(args) {
  const named = { pack: null, lane: null };
  const rest = [...args];
  for (;;) {
    const match = /^--(pack|lane)(?:=(.*))?$/.exec(rest[0] ?? '');
    if (!match) break;
    rest.shift();
    const value = match[2] ?? rest.shift() ?? '';
    if (!NAME.test(value)) return { refusal: `--${match[1]} needs a name, got "${value}".` };
    named[match[1]] = value;
  }
  if (rest.some((arg) => /^--(?:pack|lane)(?:=|$)/.test(arg)))
    return { refusal: '--pack and --lane must come first.' };
  const { pack, lane } = named;
  if (!pack) return { refusal: 'name the pack with --pack <pack>.' };
  const projects = `--project=${pack}-*`;
  if (!lane) return { pack, lane, args: ['test', projects, ...rest], report: null };
  if (lane === 'lighthouse') return { pack, lane, args: ['--pack', pack, ...rest], report: null };
  // Forward slashes on every host: the visual lane reads the path inside a Linux container.
  return { pack, lane, args: [projects, ...rest], report: `reports/lanes/${lane}-${pack}.json` };
}

/**
 * The command of a plan: `{ command, args, env }`. `packs` are those of the active environment, for
 * the variables the visual lane's container gets by name.
 */
export function runCommand(root, plan, { env, packs }) {
  const { pack, lane } = plan;
  if (lane === 'lighthouse')
    return {
      command: process.execPath,
      args: [join(root, 'scripts', 'lighthouse-lane.mjs'), ...plan.args],
      env,
    };
  const own = (LANES[lane]?.args ?? []).some((arg) => arg.startsWith('--workers'));
  const workers = own ? '' : (env.QA_CI_WORKERS ?? '').trim();
  const args = workers ? [...plan.args, `--workers=${workers}`] : plan.args;
  if (!lane)
    return {
      command: process.execPath,
      args: [join(root, 'node_modules', '@playwright', 'test', 'cli.js'), ...args],
      env,
    };
  const reported = { ...env, QA_JSON_REPORT: env.QA_JSON_REPORT || plan.report };
  if (lane !== 'visual')
    return {
      command: process.execPath,
      args: [join(root, 'scripts', 'lanes.mjs'), lane, ...args],
      env: reported,
    };
  const inside = hasService(root, pack)
    ? { ...reported, [packVariable(pack, 'BASE_URL')]: serviceUrl(root, pack) }
    : reported;
  return {
    command: 'docker',
    args: laneContainerArgs(root, ['scripts/visual-lane.mjs', ...args], { packs, env: inside }),
    env: inside,
  };
}

async function main() {
  const plan = runPlan(process.argv.slice(2));
  if (plan.refusal) {
    console.error(`ci-pack: refused: ${plan.refusal}`);
    return 2;
  }
  loadLocalEnv();
  const { pack } = plan;
  const { entry } = packEntry(pack, REPO_ROOT);
  const { env, filled } = await runEnvironment(REPO_ROOT, pack, entry);
  if (filled.length > 0) console.log(`ci-pack: set for this run only: ${filled.join(', ')}`);
  if (hasService(REPO_ROOT, pack)) {
    const { code, lines } = await appService(REPO_ROOT, 'up', { pack, entry, env });
    for (const line of lines) (code === 0 ? console.log : console.error)(`ci-pack: ${line}`);
    if (code !== 0) return code;
  }
  const {
    command,
    args,
    env: runs,
  } = runCommand(REPO_ROOT, plan, { env, packs: { [pack]: entry } });
  const result = spawnSync(command, args, { cwd: REPO_ROOT, env: runs, stdio: 'inherit' });
  const failure = spawnFailure(result);
  if (failure)
    console.error(`ci-pack: ${plan.lane ? `lane ${plan.lane}` : 'playwright'} ${failure}`);
  return exitCodeOf(result);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href)
  main().then(
    (code) => {
      process.exitCode = code;
    },
    (error) => {
      console.error(`ci-pack: ${error.message}`);
      process.exitCode = 2;
    },
  );
