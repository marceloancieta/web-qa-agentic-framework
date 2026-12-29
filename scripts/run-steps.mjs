#!/usr/bin/env node
/**
 * Runs npm scripts one after another, all of them, and fails at the end when any did (GATE-35).
 * `npm run gates` and `npm run lint:qa` are lists of steps for it: one run says everything that is
 * wrong, instead of stopping at the first failure and hiding the rest.
 *
 *   node scripts/run-steps.mjs <npm script>...
 *
 * A step with arguments is quoted: `"cited-status -- --offline"`. A step that is itself a list for
 * this runner is replaced by its steps, so the summary names `lint:suite`, not `lint:qa`.
 *
 * A step that proves nothing unless an earlier one passed (NEEDS below) is not run when that one
 * failed, and the summary reports it as skipped, never as passed.
 *
 * It runs in the folder npm starts it in, the one that holds package.json.
 *
 * Exit codes: 0 every step passed; 1 a step failed, or was killed or could not start; 2 the list is
 * wrong (no step, or one package.json does not have), and nothing ran.
 */

import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { describeExit, exitCodeOf } from './lib/spawn.mjs';

export const TOOL = 'run-steps';

/** The steps that prove nothing unless an earlier one passed, and that one. */
export const NEEDS = {
  // A scanner that misses what its self-test plants would call any tree clean.
  'scan:denylist': 'scan:denylist:self-test',
  'scan:denylist:history': 'scan:denylist:self-test',
};

const RUNNER = /^node scripts\/run-steps\.mjs\s+/;
// The step goes into a shell command, so it holds only what a script name and its options need.
const STEP = /^([\w:-]+)(?: -- [\w=./ -]+)?$/;

/** The steps a package.json script gives this runner, as written; null when it does not call it. */
export function stepsOf(command) {
  if (!RUNNER.test(command)) return null;
  const list = command.replace(RUNNER, '');
  return [...list.matchAll(/"([^"]*)"|(\S+)/g)].map(([, quoted, plain]) => quoted ?? plain);
}

/** The npm script a step runs. */
export const scriptOf = (step) => STEP.exec(step)?.[1] ?? null;

/** `steps` with each list replaced by its own steps. Throws on a step package.json does not have. */
export function expandSteps(steps, scripts) {
  if (steps.length === 0) throw new Error('no step to run');
  return steps.flatMap((step) => {
    const name = scriptOf(step);
    if (!name) throw new Error(`"${step}" is not an npm script with plain options`);
    if (!Object.hasOwn(scripts, name)) throw new Error(`no npm script named ${name}`);
    const inner = stepsOf(scripts[name]);
    return inner ? expandSteps(inner, scripts) : [step];
  });
}

/**
 * Run every step: `[{ step, outcome, detail }]`, the outcome `passed`, `failed` or `skipped`.
 * `run(step)` returns a `spawnSync` result.
 */
export function runSteps(steps, { run, needs = NEEDS, out = console }) {
  const results = [];
  for (const step of steps) {
    const needed = results.find((result) => scriptOf(result.step) === needs[scriptOf(step)]);
    if (needed && needed.outcome !== 'passed') {
      results.push({ step, outcome: 'skipped', detail: `needs ${needed.step}` });
      continue;
    }
    out.log(`\n${TOOL}: ${step}`);
    const result = run(step);
    const outcome = exitCodeOf(result) === 0 ? 'passed' : 'failed';
    results.push({ step, outcome, detail: describeExit(result) });
  }
  return results;
}

/** The last lines of a run: how many steps passed, then each one that failed or was skipped. */
export function summary(results) {
  const of = (outcome) => results.filter((result) => result.outcome === outcome);
  const [failed, skipped] = [of('failed'), of('skipped')];
  return [
    `${TOOL}: ${of('passed').length} of ${results.length} steps passed` +
      `${failed.length ? `, ${failed.length} failed` : ''}` +
      `${skipped.length ? `, ${skipped.length} skipped` : ''}.`,
    ...failed.map(({ step, detail }) => `  FAILED   ${step} (${detail})`),
    ...skipped.map(({ step, detail }) => `  SKIPPED  ${step} (${detail})`),
  ];
}

function main() {
  const root = process.cwd();
  let steps;
  try {
    const { scripts = {} } = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
    steps = expandSteps(process.argv.slice(2), scripts);
  } catch (error) {
    console.error(`${TOOL}: ${error.message}`);
    return 2;
  }
  // Through the shell, as lanes.mjs does, so `npm` resolves to npm.cmd on Windows; STEP limits what
  // the command can hold.
  const run = (step) => spawnSync(`npm run ${step}`, { cwd: root, stdio: 'inherit', shell: true });
  const results = runSteps(steps, { run });
  const passed = results.every(({ outcome }) => outcome === 'passed');
  console.log('');
  for (const line of summary(results)) (passed ? console.log : console.error)(line);
  return passed ? 0 : 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main();
