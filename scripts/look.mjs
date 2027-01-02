#!/usr/bin/env node
/**
 * A read-only look at one live page, as a role (CORE-33): what intake needs to see of a page behind
 * a login, or after a control was used, that the app map does not show.
 *
 *   npm run app:look -- --pack <pack> --route </route> [--actor <role>] [--device <project>]
 *                       [--step '<step>' ...] [--headed]
 *
 * The role's session is the one its actor declares in qa-config: the session a person saved
 * (`npm run session:save`), a simulated one, or the newest state a spec run wrote. Without --actor
 * the page is seen as a visitor. Steps use one control each, in order (scripts/lib/look-steps.mjs):
 *
 *   --step 'click button "Filters"' --step 'fill searchbox "Search" with juice'
 *
 * What the page sends to change something is aborted and listed, so a control can be used without
 * saving (helpers/look.ts says how each way out is held). A read still reaches the application.
 *
 * It writes reports/look/<time>-<pack>/, which git ignores: look.json (the views, the requests, the
 * blocked writes and origins) and, for the page and after each step, its accessibility tree and a
 * picture, with secret and personal values hidden. QA_PAGE_EVIDENCE=off keeps look.json alone.
 *
 * Exit codes: 0 done; 1 the look stopped before its end; 2 refused (usage, an actor without a
 * session, a route the pack excludes).
 */

import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { roleStateFile } from './lib/auth-state.mjs';
import { REPO_ROOT } from './lib/cli.mjs';
import { deviceProjects } from './lib/devices.mjs';
import { loadLocalEnv } from './lib/env.mjs';
import { parseStep } from './lib/look-steps.mjs';
import { packEntry } from './lib/qa-config.mjs';
import { blockedOriginsNote } from './lib/read-scope.mjs';
import { exitCodeOf } from './lib/spawn.mjs';

const TOOL = 'app-look';
/** Read by fixtures/look/plan.ts. */
export const LOOK_ENV = 'QA_LOOK_PLAN';

/** The `app.json` of a pack whose route may be opened; throws with why it may not. */
export function openableRoute({ root, pack, route }) {
  if (!pack || !route) throw new Error('--pack <pack> and --route </route> are required.');
  // Git Bash turns `/orders` into a Windows path before this process sees it.
  if (/^[a-z]:[\\/]/i.test(route))
    throw new Error(
      `the shell changed the route into the path ${route}; in Git Bash set MSYS_NO_PATHCONV=1.`,
    );
  if (!route.startsWith('/') || route.startsWith('//'))
    throw new Error('--route is a path inside the application, such as /orders or /#/basket.');
  const appFile = join(root, 'apps', pack, 'app.json');
  if (!existsSync(appFile)) throw new Error(`no app pack "${pack}".`);
  const app = JSON.parse(readFileSync(appFile, 'utf8'));
  const excluded = (app.app_map?.exclude ?? []).find((pattern) => new RegExp(pattern).test(route));
  if (excluded)
    throw new Error(`${route} matches app_map.exclude "${excluded}" of ${pack}: it is not opened.`);
  return app;
}

/** The plan of a look from its arguments; throws with what is wrong. */
export function planLook(args, { root = REPO_ROOT, now = new Date() } = {}) {
  const { values } = parseArgs({
    args,
    options: {
      pack: { type: 'string' },
      route: { type: 'string' },
      actor: { type: 'string' },
      device: { type: 'string', default: 'desktop-chromium' },
      step: { type: 'string', multiple: true, default: [] },
      headed: { type: 'boolean', default: false },
    },
  });
  const { pack, route, device, headed } = values;
  const app = openableRoute({ root, pack, route });
  if (!deviceProjects(root).some(({ name }) => name === device))
    throw new Error(`no device project "${device}".`);
  const { entry, environment } = packEntry(pack, root);
  const role = values.actor && values.actor !== 'anonymous' ? values.actor : null;
  if (role) {
    const actor = entry.actors?.[role];
    if (!actor)
      throw new Error(
        `${pack} has no actor "${role}" in "${environment}"; the roles are ${Object.keys(entry.actors ?? {}).join(', ') || '(none)'}.`,
      );
    // Asked here, so a missing or ended session is said before a browser starts.
    if (actor.session !== 'simulated')
      roleStateFile({ authDir: join(root, '.auth'), environment, pack, role, actor, app, device });
  }
  const steps = values.step.map((text) => ({ text, step: parseStep(text) }));
  const time = now.toISOString().slice(0, 19).replace(/[:]/g, '');
  const dir = join(root, 'reports', 'look', `${time}-${pack}`);
  return { pack, role, route, device, headed, steps, dir };
}

/** What a person reads after a look. */
export function summary(result, folder) {
  const list = (title, items) =>
    items.length ? [`  ${title}:`, ...items.map((i) => `    ${i}`)] : [];
  const note = blockedOriginsNote(result.blocked_origins, result.pack);
  return [
    `${TOOL}: ${result.pack} in ${result.environment} as ${result.role}${result.session ? ` (${result.session} session)` : ''}, ${result.device}; kept in ${folder}/`,
    ...result.views.map(
      ({ after, route, title, tree, picture, no_picture }) =>
        `  ${after}: ${route} "${title}"${tree ? `  ${[tree, picture].filter(Boolean).join(', ')}` : ''}${no_picture ? `  (no picture: ${no_picture})` : ''}`,
    ),
    ...list('writes the page tried, none sent', result.blocked_writes),
    ...(note ? [`  ${note}`] : []),
    ...list('origins a redirect reached, which nothing declares', result.redirected_to),
    ...list('requests the simulated session has no answer for', result.unanswered),
    ...list('not followed', result.not_followed),
    ...(result.error ? [`  stopped: ${result.error}`] : []),
  ];
}

function main() {
  loadLocalEnv();
  let plan;
  try {
    plan = planLook(process.argv.slice(2));
  } catch (error) {
    console.error(`${TOOL}: refused: ${error.message}`);
    return 2;
  }
  const cli = join(REPO_ROOT, 'node_modules', '@playwright', 'test', 'cli.js');
  const config = join('fixtures', 'look', 'playwright.config.ts');
  const run = spawnSync(process.execPath, [cli, 'test', '--config', config], {
    cwd: REPO_ROOT,
    encoding: 'utf8',
    windowsHide: true,
    // No page snapshot beside a failure: it would be a copy of the page nobody covered.
    env: { ...process.env, [LOOK_ENV]: JSON.stringify(plan), PLAYWRIGHT_NO_COPY_PROMPT: '1' },
  });
  const file = join(plan.dir, 'look.json');
  if (exitCodeOf(run) !== 0 || !existsSync(file)) {
    console.error(`${TOOL}: the look did not run:\n${run.stdout ?? ''}${run.stderr ?? ''}`.trim());
    return 1;
  }
  const result = JSON.parse(readFileSync(file, 'utf8'));
  const folder = relative(REPO_ROOT, plan.dir).replace(/\\/g, '/');
  for (const line of summary(result, folder)) console.log(line);
  return result.error ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = main();
