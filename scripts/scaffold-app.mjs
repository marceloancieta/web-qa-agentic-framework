#!/usr/bin/env node
/**
 * Creates the skeleton of an app pack. Two steps, so nothing is written before someone has seen
 * the plan:
 *
 *   node scripts/scaffold-app.mjs --name <pack> --base-url <url> [--title <t>] [--version <v>]
 *       [--test-id-attribute <attr>] [--login-path <path>]
 *       prints the files it would write and the qa-config entry to add. Writes nothing.
 *   ... --write
 *       writes the pack, and its entry in the default environment of qa-config.example.json, the
 *       configuration the linters read. Refuses when apps/<pack>/ already exists: a pack is never
 *       overwritten, and neither is an entry of its name.
 *
 * The skeleton runs at once: a provider that knows no accounts yet (anonymous only), a home page
 * object, a smoke spec that opens the home page under the page health guard, the accessibility
 * sweep over the app maps, which the a11y lane runs once `npm run app:map` has written one, and the
 * security headers sweep, which checks the root until there is a map.
 * Accounts, pages and cases come later, through the phases. The pack's skill,
 * .claude/skills/<pack>-ui/SKILL.md, is the example of docs/templates/pack-skill.md with the pack's
 * name and title filled in. When the qa-config in effect has no quality gate thresholds, the ones to
 * start from are printed with the entry.
 *
 * Exit codes: 0 planned or written; 1 refused (the pack exists); 2 usage error.
 */

import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { parseArgs } from 'node:util';
import { pathToFileURL } from 'node:url';
import { REPO_ROOT } from './lib/cli.mjs';
import { ts } from './lib/corpus.mjs';
import { gateChecks, readConfig, STARTER_GATE } from './lib/qa-config.mjs';

const NAME = /^[a-z][a-z0-9-]*$/;
const VERSION = /^[a-z0-9][a-z0-9.-]*$/;
const ATTRIBUTE = /^[a-z][a-z0-9-]*$/;

const pascal = (name) =>
  name
    .split('-')
    .map((part) => part.charAt(0).toUpperCase() + part.slice(1))
    .join('');

/** The checked options of a scaffold, or an error naming the first bad one. */
export function planOptions(values) {
  const name = values.name ?? '';
  if (!NAME.test(name))
    throw new Error('--name must match ^[a-z][a-z0-9-]*$ (the folder under apps/).');
  let baseUrl;
  try {
    baseUrl = new URL(values['base-url'] ?? '');
  } catch {
    baseUrl = null;
  }
  if (!baseUrl || !['http:', 'https:'].includes(baseUrl.protocol)) {
    throw new Error('--base-url must be an absolute http(s) URL, such as http://localhost:8080.');
  }
  const version = values.version ?? '0.0.0';
  if (!VERSION.test(version)) throw new Error('--version must match ^[a-z0-9][a-z0-9.-]*$.');
  const testIdAttribute = values['test-id-attribute'];
  if (testIdAttribute !== undefined && !ATTRIBUTE.test(testIdAttribute)) {
    throw new Error('--test-id-attribute must be an attribute name, such as data-test.');
  }
  const loginPath = values['login-path'];
  if (loginPath !== undefined && !loginPath.startsWith('/')) {
    throw new Error('--login-path must start with /, such as /login or /#/login.');
  }
  return {
    name,
    title: values.title ?? pascal(name).replace(/([a-z])([A-Z])/g, '$1 $2'),
    version,
    baseUrl: baseUrl.toString().replace(/\/+$/, ''),
    testIdAttribute,
    loginPath,
  };
}

function manifest(plan) {
  return `${JSON.stringify(
    {
      name: plan.name,
      version: plan.version,
      title: plan.title,
      ...(plan.testIdAttribute ? { testIdAttribute: plan.testIdAttribute } : {}),
      ...(plan.loginPath ? { login_path: plan.loginPath } : {}),
      breakpoints: {},
      third_party_hosts: [],
      secret_keys: [],
      identity_fields: [],
    },
    null,
    2,
  )}\n`;
}

const fixtures = (
  plan,
) => `// The ${plan.title} pack's \`test\`: the core fixtures with this application's way of signing
// actors in. Until the provider says how accounts are created and signed in, only the built-in
// \`anonymous\` actor works.

import type { ActorProvider } from '../../helpers/actors';
import { createTest, expect } from '../../fixtures';

export const provider: ActorProvider = {
  async signIn({ role }) {
    throw new Error(
      \`The ${plan.name} pack cannot sign "\${role}" in yet: write signIn in apps/${plan.name}/fixtures.ts.\`,
    );
  },
};

export const test = createTest(provider);

export { expect };
`;

const homePage = () => `// The page the application opens on.

import type { Locator, Page } from '@playwright/test';

export class HomePage {
  constructor(private readonly page: Page) {}

  async open(): Promise<void> {
    await this.page.goto('');
  }

  /** The first top-level heading, if the page has one. */
  heading(): Locator {
    return this.page.getByRole('heading', { level: 1 }).first();
  }
}
`;

const smokeSpec = (
  plan,
) => `// Smoke: the ${plan.title} home page opens on every device project without page health problems.

import { HomePage } from '../../pages/home-page';
import { expect, test } from '../../fixtures';

test('the home page opens with a title @smoke', async ({ page }) => {
  await new HomePage(page).open();
  await expect(page).toHaveTitle(/\\S/);
});
`;

// The same thin spec in every pack: helpers/a11y-sweep.ts reads the app maps and does the work.
const sweepSpec = (
  plan,
) => `// The accessibility sweep (\`@a11y-sweep\`, selected only by the a11y lane): every route of the app
// maps, as the role each map was walked as, against a11y-known.json. Not registry cases, so the
// titles carry no case id. helpers/a11y-sweep.ts plans the routes and waits for each to be ready;
// in a pairwise environment each project sweeps only the roles the pairwise set gives it.

import { openForSweep, pairwiseSkip, sweepPlan } from '../../../../helpers/a11y-sweep';
import { test } from '../../fixtures';

const plan = sweepPlan('${plan.name}');

test.describe('a11y sweep', { tag: ['@regression', '@a11y-sweep'] }, () => {
  // The sweep's subject is accessibility. What the page health guard finds on a route opened
  // directly (a broken image, an error logged without the steps before it) belongs to the cases
  // of that route's feature, which run with the guard on.
  test.use({
    pageHealth: { off: 'the sweep checks accessibility; page health belongs to the feature cases' },
  });
  for (const problem of plan.problems) {
    test(\`cannot plan: \${problem}\`, () => {
      throw new Error(problem);
    });
  }

  for (const target of plan.targets) {
    test(\`\${target.role} \${target.route}\`, async ({ actor, a11y, thirdParties }, testInfo) => {
      const skip = pairwiseSkip(target, testInfo.project);
      test.skip(skip !== null, skip ?? '');
      const { page } = await actor(target.role);
      await openForSweep(page, target);
      // The page is open and settled: what it loaded from other origins is checked here too.
      await thirdParties.expectNoneNew(page);
      await a11y.expectNoNewViolations(page, { exclude: plan.exclude });
    });
  }
});
`;

// The same thin spec in every pack: helpers/security-headers.ts plans the documents and checks them.
const headersSpec = (
  plan,
) => `// The security headers sweep: every document the app maps open, as the role each map was walked
// as, checked against headers-known.json (helpers/security-headers.ts). Not registry cases, so the
// titles carry no case id; a designed case checks its own pages with
// securityHeaders.expectNoNewGaps(page). In a pairwise environment each project checks only the
// roles the pairwise set gives it.

import { pairwiseSkip } from '../../../../helpers/a11y-sweep';
import { headerTargets } from '../../../../helpers/security-headers';
import { test } from '../../fixtures';

const plan = headerTargets('${plan.name}');

test.describe('security headers', { tag: ['@regression', '@security'] }, () => {
  // The sweep's subject is what the server sends. What the page health guard finds on a route
  // opened directly belongs to the cases of that route's feature, which run with the guard on.
  test.use({
    pageHealth: {
      off: 'the sweep checks response headers; page health belongs to the feature cases',
    },
  });
  for (const problem of plan.problems) {
    test(\`cannot plan: \${problem}\`, () => {
      throw new Error(problem);
    });
  }

  for (const target of plan.targets) {
    test(\`headers \${target.role} \${target.document}\`, async ({
      actor,
      securityHeaders,
    }, testInfo) => {
      const skip = pairwiseSkip(target, testInfo.project);
      test.skip(skip !== null, skip ?? '');
      const { page } = await actor(target.role);
      await page.goto(target.route);
      await securityHeaders.expectNoNewGaps(page);
    });
  }
});
`;

const PACK_SKILL_TEMPLATE = join(REPO_ROOT, 'docs', 'templates', 'pack-skill.md');

/** The pack's skill: the fenced example of the pack skill template, with the pack filled in. */
export function packSkill(plan, template = readFileSync(PACK_SKILL_TEMPLATE, 'utf8')) {
  const example = /^```markdown\r?\n([\s\S]*)^```\s*$/m.exec(template);
  if (!example) throw new Error('the pack skill template has no ```markdown example.');
  return example[1]
    .replaceAll('<pack>', plan.name)
    .replaceAll('<application title>', plan.title)
    .replaceAll('<Application title>', plan.title);
}

const readme = (plan) => `# ${plan.title} pack

Created by \`npm run scaffold:app\`. Fill in what the skeleton does not know yet:

- [ ] \`app.json\`: the application version, layout \`breakpoints\`, \`third_party_hosts\` to block,
      extra \`secret_keys\` and \`identity_fields\`
- [ ] \`fixtures.ts\`: how accounts are created (\`provision\`) and signed in (\`signIn\`)
- [ ] the qa-config entry below, in \`qa-config.json\` (the example already has it)
- [ ] \`docs/app-notes.md\`: facts about the application that tests rely on
- [ ] \`docs/app-map.json\`: \`npm run app:map -- --pack ${plan.name} --write\`
- [ ] \`.claude/skills/${plan.name}-ui/SKILL.md\`: the placeholders the skill still has

## Running it

\`\`\`sh
npx playwright test --project='${plan.name}-*'
\`\`\`

## Layout

| Path | Holds |
|---|---|
| \`specs/smoke/\` | the smoke of the harness (no case ids) |
| \`specs/a11y/\` | the accessibility sweep over the app maps |
| \`specs/security/\` | the security headers sweep |
`;

const appNotes = (plan) => `# ${plan.title}: application notes

Facts about the application that its specs rely on and its pages do not show: layout breakpoints,
messages, how sessions work, what is safe to change. Each one says how it was observed.
`;

/** The qa-config entry the new pack needs, for the user to add. */
export function configEntry(plan) {
  return {
    [plan.name]: {
      base_url: plan.baseUrl,
      allow_writes: false,
      actors: {
        user: {
          account: 'existing',
          username_env: `${plan.name.toUpperCase().replace(/-/g, '_')}_USER`,
          password_env: `${plan.name.toUpperCase().replace(/-/g, '_')}_PASSWORD`,
        },
      },
    },
  };
}

/**
 * What to add to qa-config for the pack, as text: its entry, and the thresholds the quality gate
 * starts from when the configuration in effect under `root` has none.
 */
export function configAdvice(plan, root = REPO_ROOT) {
  const block = (value) => JSON.stringify(value, null, 2);
  const lines = [
    `Add to app.environments.<env>.packs in qa-config.json:\n${block(configEntry(plan))}`,
  ];
  let current = null;
  try {
    current = readConfig(root);
  } catch {
    // A missing or malformed file is for config:check to report, not a file without thresholds.
  }
  if (current && gateChecks(current.config).length === 0)
    lines.push(
      `${current.source} has no quality gate thresholds, and npm run quality:gate judges nothing ` +
        `without them. Add at its top level:\n${block({ quality_gate: STARTER_GATE })}`,
    );
  return lines.join('\n\n');
}

/** The file every checkout has: the linters read it, and a qa-config.json belongs to one machine. */
export const TRACKED_CONFIG = 'qa-config.example.json';

/** The object under `name` in an object of a JSON syntax tree, or undefined. */
const objectAt = (object, name) =>
  object?.properties.find(
    (property) =>
      property.name?.text === name && ts.isObjectLiteralExpression(property.initializer),
  )?.initializer;

/**
 * The text of a configuration with the pack's entry added to its default environment, the rest as
 * it was; null when it has an entry of that name somewhere, or no such environment.
 */
export function withPackEntry(text, plan) {
  let config;
  try {
    config = JSON.parse(text);
  } catch {
    return null;
  }
  const environments = config.app?.environments ?? {};
  const name = config.app?.default_environment;
  if (!environments[name]?.packs) return null;
  if (Object.values(environments).some((environment) => environment.packs?.[plan.name]))
    return null;
  const root = ts.parseJsonText(TRACKED_CONFIG, text).statements[0].expression;
  const packs = ['app', 'environments', name, 'packs'].reduce(objectAt, root);
  const line = text.lastIndexOf('\n', packs.properties.pos - 1) + 1;
  const margin = /^ */.exec(text.slice(line))[0];
  const entry = JSON.stringify(configEntry(plan), null, 2).split('\n').slice(1, -1);
  const added = entry.map((row) => `\n${margin}${row}`).join('');
  const last = packs.properties.at(-1);
  return last
    ? `${text.slice(0, last.end)},${added}${text.slice(last.end)}`
    : `${text.slice(0, packs.end - 1).trimEnd()}${added}\n${margin}${text.slice(packs.end - 1)}`;
}

/** Every file of the skeleton: path relative to the repository root, and its content. */
export function scaffoldFiles(plan) {
  const dir = `apps/${plan.name}`;
  return [
    [`${dir}/app.json`, manifest(plan)],
    [`${dir}/README.md`, readme(plan)],
    [`${dir}/docs/app-notes.md`, appNotes(plan)],
    [`${dir}/a11y-known.json`, '[]\n'],
    [`${dir}/headers-known.json`, '[]\n'],
    [`${dir}/structure-known.json`, '[]\n'],
    [`${dir}/third-parties-known.json`, '[]\n'],
    [`${dir}/fixtures.ts`, fixtures(plan)],
    [`${dir}/pages/home-page.ts`, homePage()],
    [`${dir}/specs/smoke/home.spec.ts`, smokeSpec(plan)],
    [`${dir}/specs/a11y/sweep.spec.ts`, sweepSpec(plan)],
    [`${dir}/specs/security/headers.spec.ts`, headersSpec(plan)],
    [`.claude/skills/${plan.name}-ui/SKILL.md`, packSkill(plan)],
  ];
}

/**
 * Write the skeleton under `root`, and its entry in the tracked configuration; refuses an existing
 * pack. Returns the paths written.
 */
export function writeScaffold(plan, root = REPO_ROOT) {
  const dir = join(root, 'apps', plan.name);
  if (existsSync(dir))
    throw new Error(`apps/${plan.name}/ already exists; a pack is never overwritten.`);
  const files = scaffoldFiles(plan);
  const taken = files.find(([path]) => existsSync(join(root, path)));
  if (taken) throw new Error(`${taken[0]} already exists; a pack is never overwritten.`);
  for (const [path, content] of files) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), content);
  }
  const written = files.map(([path]) => path);
  const tracked = join(root, TRACKED_CONFIG);
  let config;
  try {
    config = withPackEntry(readFileSync(tracked, 'utf8'), plan);
  } catch (error) {
    if (error.code !== 'ENOENT') throw error;
    return written;
  }
  if (config === null) return written;
  writeFileSync(tracked, config);
  return [...written, TRACKED_CONFIG];
}

function main() {
  let values;
  let plan;
  try {
    ({ values } = parseArgs({
      options: {
        name: { type: 'string' },
        'base-url': { type: 'string' },
        title: { type: 'string' },
        version: { type: 'string' },
        'test-id-attribute': { type: 'string' },
        'login-path': { type: 'string' },
        write: { type: 'boolean', default: false },
      },
    }));
    plan = planOptions(values);
  } catch (error) {
    console.error(`scaffold-app: ${error.message}`);
    process.exit(2);
  }
  if (!values.write) {
    console.log(`scaffold-app: plan for apps/${plan.name}/ (nothing written; add --write):`);
    for (const [path] of scaffoldFiles(plan)) console.log(`  ${path}`);
    console.log(`  ${TRACKED_CONFIG} (the pack's entry in the default environment)`);
    console.log(`\n${configAdvice(plan)}`);
    return;
  }
  try {
    const written = writeScaffold(plan);
    console.log(`scaffold-app: wrote ${written.length} files for apps/${plan.name}/:`);
    for (const path of written) console.log(`  ${path}`);
    console.log(`\n${configAdvice(plan)}`);
  } catch (error) {
    console.error(`scaffold-app: ${error.message}`);
    process.exit(1);
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) main();
