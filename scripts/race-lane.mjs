#!/usr/bin/env node
/**
 * The start-up race sweep of one route (GATE-33), on demand:
 *
 *   npm run lanes:races -- --pack <pack> --route </route> [--actor <role>] [--device <project>]
 *                          [--delay <ms>] [--limit <seconds>]
 *
 * It opens the route once as it is, then once for each file of the application's own origin that the
 * page loads, with that file held for --delay (3000 ms unless told otherwise), and lists what the
 * page health guard finds only then, under the file's name (helpers/startup-races.ts). Without
 * --actor the page is opened as a visitor; a role signs in as in a case of the pack.
 *
 * No visit starts after --limit (600 seconds unless told otherwise); the files left are named.
 * The result is kept in reports/races/<time>-<pack>.json, which git ignores.
 *
 * Exit codes: 0 no race among the files tried; 1 a race, or the sweep did not run to its end;
 * 2 refused (usage, a route the pack excludes).
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { REPO_ROOT } from './lib/cli.mjs';
import { deviceProjects } from './lib/devices.mjs';
import { loadLocalEnv } from './lib/env.mjs';
import { packEntry } from './lib/qa-config.mjs';
import { exitCodeOf } from './lib/spawn.mjs';
import { openableRoute } from './look.mjs';

const TOOL = 'lanes:races';
/** Read by fixtures/races/plan.ts. */
export const RACES_ENV = 'QA_RACES_PLAN';

const wholeNumber = (name, text) => {
  const value = Number(text);
  if (!Number.isInteger(value) || value < 1)
    throw new Error(`--${name} is a whole number of 1 or more, got "${text}".`);
  return value;
};

/** The plan of a sweep from its arguments; throws with what is wrong. */
export function planRaces(args, { root = REPO_ROOT, now = new Date() } = {}) {
  const { values } = parseArgs({
    args,
    options: {
      pack: { type: 'string' },
      route: { type: 'string' },
      actor: { type: 'string', default: 'anonymous' },
      device: { type: 'string', default: 'desktop-chromium' },
      delay: { type: 'string', default: '3000' },
      limit: { type: 'string', default: '600' },
    },
  });
  const { pack, route, actor: role, device } = values;
  openableRoute({ root, pack, route });
  if (!deviceProjects(root).some(({ name }) => name === device))
    throw new Error(`no device project "${device}".`);
  const { entry, environment } = packEntry(pack, root);
  const roles = Object.keys(entry.actors ?? {});
  if (role !== 'anonymous' && !roles.includes(role))
    throw new Error(
      `${pack} has no actor "${role}" in "${environment}"; the roles are ${roles.join(', ') || '(none)'}.`,
    );
  const time = now.toISOString().slice(0, 19).replace(/[:]/g, '');
  return {
    pack,
    role,
    route,
    device,
    delayMs: wholeNumber('delay', values.delay),
    limitMs: wholeNumber('limit', values.limit) * 1000,
    file: join(root, 'reports', 'races', `${time}-${pack}.json`),
  };
}

/** What a person reads after a sweep. */
export function summary(result, file) {
  const problem = ({ kind, detail }) => `    ${kind}: ${detail}`;
  const list = (title, lines) => (lines.length ? [`  ${title}:`, ...lines] : []);
  const files = (names) => names.map((name) => `    ${name}`);
  return [
    `${TOOL}: ${result.route} of ${result.pack} in ${result.environment} as ${result.role}, ${result.device}: ${result.races.length} race(s) in ${result.tried.length} file(s) delayed ${result.delayMs} ms; kept in ${file}`,
    ...result.races.flatMap(({ file: late, problems }) => [
      `  RACE  when ${late} comes late:`,
      ...problems.map(problem),
    ]),
    ...list('found with no delay too, so no race', result.always.map(problem)),
    ...list('not asked for again, so not delayed', files(result.not_asked)),
    ...list('not tried, the time limit came first', files(result.not_tried)),
  ];
}

function main() {
  loadLocalEnv();
  let plan;
  try {
    plan = planRaces(process.argv.slice(2));
  } catch (error) {
    console.error(`${TOOL}: refused: ${error.message}`);
    return 2;
  }
  const cli = join(REPO_ROOT, 'node_modules', '@playwright', 'test', 'cli.js');
  const config = join('fixtures', 'races', 'playwright.config.ts');
  const run = spawnSync(process.execPath, [cli, 'test', '--config', config], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    windowsHide: true,
    env: { ...process.env, [RACES_ENV]: JSON.stringify(plan), PLAYWRIGHT_NO_COPY_PROMPT: '1' },
  });
  if (exitCodeOf(run) !== 0 || !existsSync(plan.file)) {
    console.error(`${TOOL}: the sweep did not end:\n${run.stdout ?? ''}${run.stderr ?? ''}`.trim());
    return 1;
  }
  const result = JSON.parse(readFileSync(plan.file, 'utf8'));
  const file = relative(REPO_ROOT, plan.file).replace(/\\/g, '/');
  for (const line of summary(result, file)) console.log(line);
  return result.races.length > 0 ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main();
