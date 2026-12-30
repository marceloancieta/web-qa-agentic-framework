#!/usr/bin/env node
/**
 * What a pipeline runs, from the active environment of qa-config (`ci` of each pack, ADR 0020):
 *
 *   npm run ci:plan                    every job and what it runs
 *   npm run ci:plan -- --list <job>    the entries of one job, one per line (Jenkinsfile)
 *   npm run ci:plan -- --github        every job as an output of a workflow step (GITHUB_OUTPUT)
 *
 * Exit codes: 0 printed; 2 usage, or a configuration that cannot be read.
 */

import { appendFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { ciPlan, planLine } from './lib/ci-plan.mjs';
import { REPO_ROOT } from './lib/cli.mjs';
import { activeEnvironment } from './lib/qa-config.mjs';

/** The plan as the lines of a GITHUB_OUTPUT file: one output per job, as JSON. */
export const githubOutputs = (plan) =>
  Object.entries(plan)
    .map(([job, entries]) => `${job}=${JSON.stringify(entries)}\n`)
    .join('');

/** The lines of one job, or of all of them. */
export function planText(plan, job = null) {
  if (job === null)
    return Object.entries(plan)
      .map(([name, entries]) => `${name}: ${entries.map(planLine).join(', ') || '(nothing)'}`)
      .join('\n');
  if (!Object.hasOwn(plan, job))
    throw new Error(`no job "${job}"; the plan has ${Object.keys(plan).join(', ')}`);
  return plan[job].map(planLine).join('\n');
}

function main() {
  const { values } = parseArgs({
    options: { list: { type: 'string' }, github: { type: 'boolean', default: false } },
  });
  const { name, packs } = activeEnvironment(REPO_ROOT);
  const plan = ciPlan(packs);
  if (values.list !== undefined) {
    const text = planText(plan, values.list);
    if (text) console.log(text);
    return;
  }
  if (values.github) {
    const file = process.env.GITHUB_OUTPUT;
    if (!file) throw new Error('--github needs GITHUB_OUTPUT, which a workflow step sets');
    appendFileSync(file, githubOutputs(plan));
  }
  console.log(`environment ${name}\n${planText(plan)}`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main();
  } catch (error) {
    console.error(`ci-plan: ${error.message}`);
    process.exitCode = 2;
  }
}
