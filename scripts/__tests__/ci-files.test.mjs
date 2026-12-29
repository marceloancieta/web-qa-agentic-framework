// The CI files only call the npm scripts (architecture section 5): what a pipeline runs is what a
// person runs on their machine, and a vendor's file never holds logic of its own.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { parse } from 'yaml';
import { REPO_ROOT } from '../lib/cli.mjs';
import { DEPENDENCY_UPDATES } from '../changelog.mjs';
import { APT_CACHE_PATH } from '../ci-browsers.mjs';
import { titleProblem } from '../commit-title.mjs';
import { BASELINE } from '../ci-previous-vitals.mjs';
import { LANES } from '../lanes.mjs';

const scripts = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8')).scripts;
const workflow = parse(readFileSync(join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8'));
const jenkinsfile = readFileSync(join(REPO_ROOT, 'Jenkinsfile'), 'utf8');

// Commands that install or probe the toolchain rather than test anything: gitleaks, which the secret
// scan of the gates needs, the pinned npm the publish job needs for trusted publishing, and the
// Jenkins Node stage's checks of the agent's Node and npm.
const TOOLCHAIN = [
  /^curl -sSfL "https:\/\/github\.com\/gitleaks\/gitleaks\/releases\/download\//,
  /^npm install --ignore-scripts --global npm@\d+\.\d+\.\d+$/,
  /^node -p "process\.(?:versions\.node|platform)\b/,
  /^npm exec -c "node -p process\.platform"$/,
];

/** The one install of the pipelines: no dependency runs code when it is installed (CI-16). */
const INSTALL = 'npm ci --ignore-scripts';

/** Why a command line is not an npm script call, or null when it is one. */
export function notAnNpmScript(line) {
  const command = line.replace(/^(?:[A-Z_]+=\S*\s+)+/, '').trim();
  if (TOOLCHAIN.some((pattern) => pattern.test(command))) return null;
  if (command === INSTALL || /^npm test(?:\s|$)/.test(command)) return null;
  const run = /^npm run ([\w:-]+)(\$\{\{ matrix\.\w+ \}\})?(?:\s|$)/.exec(command);
  if (/^npm (?:ci|install|i)\b/.test(command)) return `"${command}" is not "${INSTALL}"`;
  if (!run) return `"${command}" does not call an npm script`;
  // The workflow names a lane through its matrix (lanes:${{ matrix.lane }}); the lanes test below
  // checks each value of the matrix.
  if (run[2]) return null;
  return Object.hasOwn(scripts, run[1])
    ? null
    : `npm run ${run[1]}: no such script in package.json`;
}

const workflowCommands = () =>
  Object.values(workflow.jobs).flatMap((job) =>
    (job.steps ?? [])
      .filter((step) => typeof step.run === 'string')
      .flatMap((step) => step.run.split('\n'))
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#')),
  );

// Every step of the Jenkinsfile goes through its `shell` helper (`sh` or `bat` by agent), as
// `shell '<command>'`, `shell "<command>"` or `shell(<options>, '<command>')`; a bare `sh` or `bat`
// would run on one platform only.
const jenkinsCommands = () =>
  [...jenkinsfile.matchAll(/\bshell\s*\(?\s*(?:\w+:\s*\w+,\s*)*(['"])((?:\\.|(?!\1).)*)\1/g)].map(
    (match) => match[2].replace(/\\(["'])/g, '$1').trim(),
  );

test('the Jenkinsfile runs no step outside its shell helper', () => {
  const body = jenkinsfile.replace(/def shell\([\s\S]*?\n\}\n/, '');
  assert.deepEqual(body.match(/\b(?:sh|bat)\s*[('"]/g) ?? [], []);
});

test('a command line is an npm script call, a toolchain install, or a finding', () => {
  assert.equal(notAnNpmScript('npm run gates'), null);
  assert.equal(notAnNpmScript('QA_BLOB_REPORT=1 npm test -- --shard=1/4'), null);
  assert.equal(notAnNpmScript('npm ci --ignore-scripts'), null);
  assert.equal(notAnNpmScript('npm install --ignore-scripts --global npm@11.21.0'), null);
  for (const install of ['npm ci', 'npm install', 'npm install --global npm@11.21.0'])
    assert.match(notAnNpmScript(install), /is not "npm ci --ignore-scripts"/, install);
  assert.match(notAnNpmScript('npx playwright test'), /does not call an npm script/);
  assert.match(notAnNpmScript('npm run no-such-script'), /no such script/);
  assert.match(notAnNpmScript('rm -rf reports'), /does not call an npm script/);
});

test('every run step of the GitHub workflow calls an npm script', () => {
  const commands = workflowCommands();
  assert.ok(commands.length > 10);
  assert.deepEqual(commands.map(notAnNpmScript).filter(Boolean), []);
});

test('every step of the Jenkinsfile calls an npm script', () => {
  const commands = jenkinsCommands();
  assert.ok(commands.length > 10);
  assert.deepEqual(commands.map(notAnNpmScript).filter(Boolean), []);
});

/** The install commands of a document's code blocks that let a dependency run code. */
export function openInstalls(markdown) {
  const blocks = [...markdown.matchAll(/^ *```sh\r?\n([\s\S]*?)^ *```/gm)].map(([, code]) => code);
  return blocks
    .flatMap((code) => code.split(/\r?\n|&&/))
    .map((line) => line.trim())
    .filter((line) => /^npm (?:ci|install|i)\b/.test(line) && !/ --ignore-scripts\b/.test(line));
}

test('a documented install without --ignore-scripts is a finding, a mention in prose is not', () => {
  const block = (line) => `Text about \`npm ci\`.\n\n\`\`\`sh\n${line}\n\`\`\`\n`;
  assert.deepEqual(openInstalls(block('npm ci')), ['npm ci']);
  assert.deepEqual(openInstalls(block('cd x && npm install   # first')), ['npm install   # first']);
  assert.deepEqual(openInstalls(block('npm ci --ignore-scripts')), []);
  assert.deepEqual(openInstalls(block('npm run ci:browsers')), []);
});

test('the documents install as the pipelines do', () => {
  const documents = [
    'README.md',
    ...['onboarding.md', 'guides/adopting.md'].map((f) => `docs/${f}`),
  ];
  for (const file of documents) {
    const text = readFileSync(join(REPO_ROOT, file), 'utf8');
    assert.ok(text.includes(INSTALL), file);
    assert.deepEqual(openInstalls(text), [], file);
  }
});

// A CI runner and a Jenkins workspace start with an empty local store, which holds no case: their
// report goes to allure-report, which keeps no definitions and reports the whole run.
test('the GitHub workflow reports its run to allure-report', () => {
  const steps = workflow.jobs.report.steps.filter((step) => step.run === 'npm run tm:report');
  assert.equal(steps.length, 1);
  assert.equal(steps[0].env?.QA_TM_PROVIDER, 'allure-report');
});

test('the Jenkinsfile reports its run to allure-report', () => {
  const reports = jenkinsCommands().filter((command) => command === 'npm run tm:report');
  assert.equal(reports.length, 1);
  assert.match(
    jenkinsfile,
    /withEnv\(\['QA_TM_PROVIDER=allure-report'\]\) \{\n\s*shell 'npm run tm:report'\n\s*\}/,
  );
});

// CI-15: neither pipeline reports to Allure TestOps nor holds a credential for it. The adapter
// stays for a machine that names it (docs/test-management.md).
test('no pipeline reports to Allure TestOps or binds a credential', () => {
  const workflowText = readFileSync(join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8');
  for (const [file, text] of [
    ['ci.yml', workflowText],
    ['Jenkinsfile', jenkinsfile],
  ]) {
    assert.doesNotMatch(
      text,
      /allure-testops|ALLURE_TOKEN|ALLURE_ENDPOINT|ALLURE_PROJECT_ID/,
      file,
    );
  }
  assert.equal(jenkinsfile.match(/withCredentials/g), null);
});

// A lane refuses an option it fixes itself (lanes.mjs), so the Jenkinsfile's WORKERS never reaches
// a lane that fixes its workers.
test('a lane that fixes its workers gets none from the Jenkinsfile', () => {
  const fixed = Object.entries(LANES)
    .filter(([, lane]) => (lane.args ?? []).some((arg) => arg.startsWith('--workers')))
    .map(([name]) => name);
  assert.ok(fixed.includes('destructive'));
  for (const name of fixed) {
    const calls = jenkinsCommands().filter((line) => line.startsWith(`npm run lanes:${name} `));
    assert.ok(calls.length > 0, name);
    for (const call of calls) assert.match(call, /\$\{playwrightOptions\(false\)\}/, name);
  }
});

test('the lanes the workflow runs are scripts, and the quality gate reads each one report', () => {
  const lanes = workflow.jobs.lane.strategy.matrix.lane;
  for (const lane of lanes) assert.ok(Object.hasOwn(scripts, `lanes:${lane}`), lane);
  const gate = workflowCommands().find((line) => line.startsWith('npm run quality:gate'));
  for (const lane of lanes) assert.ok(gate.includes(`reports/lanes/${lane}.json`), lane);
  assert.ok(gate.includes('reports/playwright.json'));
});

// GATE-15: the web vitals lane gates each change once its budgets were calibrated (ADR 0012): it is
// a lane of the matrix and of the Jenkins Lanes stage, and the quality gate reads its report in
// both. Lighthouse, whose scores vary with the hardware, stays in the weekly work only.
test('the web vitals lane gates each change, and Lighthouse stays weekly', () => {
  assert.ok(workflow.jobs.lane.strategy.matrix.lane.includes('web-vitals'));
  const performance = workflow.jobs.performance.steps.map((step) => step.run).filter(Boolean);
  assert.ok(!performance.some((run) => run.includes('lanes:web-vitals')), 'not in the weekly job');
  assert.ok(performance.some((run) => run.startsWith('npm run lanes:lighthouse')));

  const stage = (name) =>
    new RegExp(`stage\\('${name}'\\) \\{([\\s\\S]*?)\\n {4}\\}\\n`).exec(jenkinsfile)?.[1] ?? '';
  const lanes = stage('Lanes');
  assert.match(lanes, /when \{ expression \{ !flakeBuild\(\) \} \}/);
  assert.match(lanes, /shell "npm run lanes:web-vitals -- \$\{playwrightOptions\(false\)\}"/);
  // Before the destructive lane, which restarts Juice Shop.
  assert.ok(lanes.indexOf('lanes:web-vitals') < lanes.indexOf('lanes:destructive'));
  const weekly = stage('Lighthouse lane');
  assert.match(weekly, /when \{ expression \{ flakeBuild\(\) \} \}/);
  assert.match(weekly, /npm run lanes:lighthouse/);
  assert.equal(jenkinsCommands().filter((line) => line.includes('lanes:web-vitals')).length, 1);

  const gates = [
    workflowCommands().find((line) => line.startsWith('npm run quality:gate')),
    jenkinsCommands().find((line) => line.startsWith('npm run quality:gate')),
  ];
  for (const gate of gates) assert.ok(gate.includes('reports/lanes/web-vitals.json'), gate);
  const reportsOf = (gate) => gate.match(/--report \S+/g);
  assert.deepEqual(reportsOf(gates[0]), reportsOf(gates[1]), 'both judge the same reports');
});

// GATE-19: the quality gate compares the web vitals with the last run on main (ADR 0018). The names
// the script looks for are the workflow's own, the token reads and nothing more, only the job that
// needs it holds it, and the fetch cannot fail the run.
test('the report job compares the web vitals with the previous run on main', () => {
  const { lane, report } = workflow.jobs;
  assert.equal(BASELINE.workflow, 'ci.yml');
  assert.deepEqual(workflow.on.push.branches, [BASELINE.branch]);
  assert.ok(lane.strategy.matrix.lane.includes('web-vitals'));
  assert.equal(lane.name, undefined, 'the job keeps the name GitHub gives a matrix entry');
  assert.equal(BASELINE.job, 'lane (web-vitals)');
  const upload = lane.steps.find((step) => step.uses?.startsWith('actions/upload-artifact@'));
  assert.equal(upload.with.name.replace('${{ matrix.lane }}', 'web-vitals'), BASELINE.artifact);
  assert.equal(upload.with['retention-days'], "${{ matrix.lane == 'web-vitals' && 90 || 14 }}");

  const runs = report.steps.map((step) => step.run ?? '');
  const fetch = runs.indexOf('npm run ci:previous-vitals');
  const gate = runs.findIndex((run) => run.startsWith('npm run quality:gate'));
  assert.ok(fetch >= 0 && fetch < gate, 'the fetch comes before the gate');
  assert.match(runs[gate], / --previous reports\/previous\/web-vitals\.json$/);
  assert.equal(report.steps[fetch]['continue-on-error'], true);
  assert.deepEqual(report.steps[fetch].env, { GH_TOKEN: '${{ github.token }}' });
  assert.deepEqual(report.permissions, { contents: 'read', actions: 'read' });
  assert.deepEqual(workflow.permissions, { contents: 'read' });
  for (const [name, job] of Object.entries(workflow.jobs))
    if (name !== 'report') assert.equal(job.permissions, undefined, name);
});

test('the Jenkinsfile gives the quality gate no previous run', () => {
  assert.ok(!jenkinsCommands().some((line) => /--previous|ci:previous-vitals/.test(line)));
});

// CI-06: "Re-run failed jobs" runs a shard again as a new attempt and keeps the lanes' reports of
// the first one. With the attempt in the id, the quality gate refused the mix as another run's.
test('one QA_RUN_ID covers a run and its re-runs: the run id, never the attempt', () => {
  assert.equal(workflow.env.QA_RUN_ID, 'gh-${{ github.run_id }}');
  assert.doesNotMatch(
    readFileSync(join(REPO_ROOT, '.github', 'workflows', 'ci.yml'), 'utf8'),
    /QA_RUN_ID:.*run_attempt/,
  );
});

test('the shard list and its total agree', () => {
  const { shard, total } = workflow.jobs.suite.strategy.matrix;
  assert.deepEqual(
    shard,
    Array.from({ length: total[0] }, (_, index) => index + 1),
  );
});

// Supply chain (CI-03): a tag can be moved to other code after review, a commit cannot. Every action
// is pinned to a full commit SHA, with the version it was in a comment that Dependabot updates too.
const WORKFLOWS = join(REPO_ROOT, '.github', 'workflows');
const workflowFiles = () => readdirSync(WORKFLOWS).filter((name) => /\.ya?ml$/.test(name));
const PINNED = /^[\w.-]+\/[\w./-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/;

/** Why a `uses:` value is not a pinned action, or null when it is one. */
export function notPinned(uses) {
  if (uses.startsWith('./')) return null; // an action of this repository
  return PINNED.test(uses) ? null : `"${uses}" is not owner/repo@<40-hex sha> # vX.Y.Z`;
}

test('a uses value is a full commit SHA with its version, or a finding', () => {
  assert.equal(notPinned(`actions/checkout@${'a'.repeat(40)} # v7.0.1`), null);
  assert.equal(notPinned(`github/codeql-action/init@${'b'.repeat(40)} # v4.39.0`), null);
  assert.equal(notPinned('./.github/actions/setup'), null);
  assert.match(notPinned('actions/checkout@v7'), /is not owner\/repo/);
  assert.match(notPinned(`actions/checkout@${'a'.repeat(40)}`), /is not owner\/repo/);
  assert.match(notPinned(`actions/checkout@${'a'.repeat(7)} # v7.0.1`), /is not owner\/repo/);
});

test('every action of every workflow is pinned to a commit SHA', () => {
  const uses = workflowFiles().flatMap((name) =>
    readFileSync(join(WORKFLOWS, name), 'utf8')
      .split('\n')
      .map((line) => /^\s*(?:-\s+)?uses:\s*(.+?)\s*$/.exec(line)?.[1])
      .filter(Boolean)
      .map((value) => ({ name, value })),
  );
  assert.ok(uses.length > 10);
  assert.deepEqual(
    uses
      .map(({ name, value }) => notPinned(value) && `${name}: ${notPinned(value)}`)
      .filter(Boolean),
    [],
  );
});

test('every run step of every workflow calls an npm script', () => {
  for (const name of workflowFiles()) {
    const jobs = parse(readFileSync(join(WORKFLOWS, name), 'utf8')).jobs;
    const commands = Object.values(jobs)
      .flatMap((job) => (job.steps ?? []).filter((step) => typeof step.run === 'string'))
      .flatMap((step) => step.run.split('\n'))
      .map((line) => line.trim())
      .filter((line) => line && !line.startsWith('#'));
    assert.deepEqual(commands.map(notAnNpmScript).filter(Boolean), [], name);
  }
});

test('Dependabot: every ecosystem waits 14 days, and its titles pass the commit convention', () => {
  const { updates } = parse(readFileSync(join(REPO_ROOT, '.github', 'dependabot.yml'), 'utf8'));
  assert.deepEqual(updates.map((u) => u['package-ecosystem']).sort(), ['github-actions', 'npm']);
  for (const update of updates) {
    const ecosystem = update['package-ecosystem'];
    assert.equal(update.cooldown?.['default-days'], 14, ecosystem);
    assert.equal(update['commit-message']?.include, 'scope', ecosystem);
    // With `include: scope`, Dependabot writes `deps` for runtime and `deps-dev` for development
    // dependencies; the actions have only `deps`.
    const scopes = ecosystem === 'npm' ? ['deps', 'deps-dev'] : ['deps'];
    for (const scope of scopes) {
      const title = `${update['commit-message'].prefix}(${scope}): bump x from 1.0.0 to 1.1.0`;
      assert.ok(DEPENDENCY_UPDATES.includes(title.split(':')[0]), title);
      assert.equal(titleProblem(title), null, title);
    }
  }
});

test("Node's typings stay on the Node major the project supports, and Dependabot leaves them there", () => {
  const major = (version) => Number(/(\d+)/.exec(version)?.[1]);
  const nvmrc = major(readFileSync(join(REPO_ROOT, '.nvmrc'), 'utf8'));
  const manifest = JSON.parse(readFileSync(join(REPO_ROOT, 'package.json'), 'utf8'));
  assert.equal(major(manifest.engines.node), nvmrc, 'engines.node and .nvmrc name one major');
  assert.equal(
    major(manifest.devDependencies['@types/node']),
    nvmrc,
    '@types/node is on that major',
  );
  const { updates } = parse(readFileSync(join(REPO_ROOT, '.github', 'dependabot.yml'), 'utf8'));
  const npm = updates.find((u) => u['package-ecosystem'] === 'npm');
  const rule = (npm.ignore ?? []).find((i) => i['dependency-name'] === '@types/node');
  assert.deepEqual(rule?.['update-types'], ['version-update:semver-major']);
});

// Script injection (DOC-05): text an outsider controls (a pull request's title or body, a branch
// name, a commit message) written into `run:` with ${{ }} is executed as shell code. It reaches a
// script only through `env:`.
const UNTRUSTED =
  /\$\{\{\s*github\.(?:event\.(?:pull_request\.(?:title|body|head\.ref|head\.label)|issue\.(?:title|body)|comment\.body|review\.body|head_commit\.message|commits)|head_ref)\b/;

/** The `run:` scripts of a workflow that write untrusted event text into the shell. */
export function injectedRuns(workflowText) {
  const { jobs = {} } = parse(workflowText) ?? {};
  return Object.entries(jobs).flatMap(([job, { steps = [] }]) =>
    steps
      .filter((step) => typeof step.run === 'string' && UNTRUSTED.test(step.run))
      .map((step) => `${job}: ${step.run.trim()}`),
  );
}

test('untrusted event text in a run script is a finding; through env it is not', () => {
  const step = (run, env) => ({ jobs: { t: { steps: [{ run, env }] } } });
  const yaml = (doc) => JSON.stringify(doc); // JSON is YAML
  assert.equal(
    injectedRuns(yaml(step('npm run commit:title -- "${{ github.event.pull_request.title }}"')))
      .length,
    1,
  );
  assert.equal(injectedRuns(yaml(step('echo ${{ github.head_ref }}'))).length, 1);
  assert.deepEqual(
    injectedRuns(
      yaml(
        step('npm run commit:title -- "$PR_TITLE"', {
          PR_TITLE: '${{ github.event.pull_request.title }}',
        }),
      ),
    ),
    [],
  );
  assert.deepEqual(injectedRuns(yaml(step('echo ${{ github.run_id }}'))), []);
});

test('no workflow writes untrusted event text into a run script', () => {
  for (const name of workflowFiles()) {
    assert.deepEqual(injectedRuns(readFileSync(join(WORKFLOWS, name), 'utf8')), [], name);
  }
});

// The checks docs/repository-settings.md tells the owner to require (DOC-05) exist, run on pull
// requests, and are named as GitHub names them: a required check that never reports blocks every
// merge, and one renamed in a workflow silently stops being required.
// Code scanning reports `CodeQL` itself, once a workflow uploads its analysis: no job has that name.
const CODE_SCANNING_CHECK = 'CodeQL';

test('every required check of the repository settings is reported on every pull request', () => {
  const settings = readFileSync(join(REPO_ROOT, 'docs', 'repository-settings.md'), 'utf8');
  const rows = [...settings.matchAll(/^\s*\| `([\w-]+)` \| \[`([\w.-]+\.ya?ml)`\]/gm)];
  assert.deepEqual(rows.map(([, check]) => check).sort(), [
    CODE_SCANNING_CHECK,
    'required',
    'title',
  ]);
  for (const [, check, file] of rows) {
    const flow = parse(readFileSync(join(WORKFLOWS, file), 'utf8'));
    const events = Array.isArray(flow.on) ? flow.on : Object.keys(flow.on ?? {});
    assert.ok(events.includes('pull_request'), `${file} runs on pull requests`);
    if (check === CODE_SCANNING_CHECK) {
      // A path or branch filter would leave some pull requests waiting for a check that never comes.
      assert.equal(flow.on.pull_request, null, `${file} runs on every pull request`);
      const uses = Object.values(flow.jobs).flatMap((job) => job.steps.map((step) => step.uses));
      assert.ok(uses.some((action) => action?.startsWith('github/codeql-action/analyze@')));
      continue;
    }
    const job = flow.jobs?.[check];
    assert.ok(job, `${file} has a job ${check}`);
    assert.equal(job.name ?? check, check, `${check} keeps its id as its check name`);
    assert.equal(job.strategy, undefined, `${check} is not a matrix, so its name has no suffix`);
  }
});

/** Why a job's steps install the browsers without the apt cache, one line per problem. */
export function aptCacheProblems(steps) {
  return steps.flatMap((step, index) => {
    if (step.run !== 'npm run ci:browsers') return [];
    const before = steps[index - 1] ?? {};
    return [
      ...(String(before.uses).startsWith('actions/cache@') ? [] : ['no cache step before it']),
      ...(before.with?.path === APT_CACHE_PATH ? [] : [`the cache is not ${APT_CACHE_PATH}`]),
      ...(step.env?.QA_APT_CACHE ? [] : ['no QA_APT_CACHE']),
    ];
  });
}

test('a browser install without the apt cache is a finding', () => {
  const cache = { uses: `actions/cache@${'a'.repeat(40)}`, with: { path: APT_CACHE_PATH } };
  const install = { run: 'npm run ci:browsers', env: { QA_APT_CACHE: '1' } };
  assert.deepEqual(aptCacheProblems([cache, install]), []);
  assert.deepEqual(aptCacheProblems([{ run: INSTALL }]), []);
  assert.equal(aptCacheProblems([install]).length, 2);
  assert.deepEqual(aptCacheProblems([cache, { run: 'npm run ci:browsers' }]), ['no QA_APT_CACHE']);
  assert.equal(aptCacheProblems([{ ...cache, with: { path: '~/other' } }, install]).length, 1);
});

test('every job that installs the browsers restores the apt packages first', () => {
  let installs = 0;
  for (const name of workflowFiles()) {
    const jobs = parse(readFileSync(join(WORKFLOWS, name), 'utf8')).jobs;
    for (const [id, job] of Object.entries(jobs)) {
      const steps = job.steps ?? [];
      installs += steps.filter((step) => step.run === 'npm run ci:browsers').length;
      assert.deepEqual(aptCacheProblems(steps), [], `${name}: ${id}`);
    }
  }
  assert.ok(installs >= 6);
});

test('every job of the GitHub workflow has a time limit', () => {
  // Without one, a step that hangs holds its job until GitHub's six-hour limit.
  for (const [name, job] of Object.entries(workflow.jobs)) {
    const minutes = job['timeout-minutes'];
    assert.ok(Number.isInteger(minutes) && minutes > 0, `job ${name} has no timeout-minutes`);
    assert.ok(minutes <= 60, `job ${name}: ${minutes} minutes is more than an hour`);
  }
});

// `required` counts a skipped job as red, so a job that is only the framework's skips its steps in a
// project's repository and never itself (FUT-21).
test('the check of a new project runs in the framework only, and is green elsewhere', () => {
  const job = workflow.jobs['new-project'];
  assert.equal(job.if, undefined);
  assert.match(job.env.FRAMEWORK, /^\$\{\{ github\.repository == '[\w-]+\/[\w-]+' \}\}$/);
  for (const step of job.steps) assert.match(step.if, /^(?:\$\{\{ )?env\.FRAMEWORK == 'true'/);
});

test('the required job depends on every other job of the change', () => {
  const { jobs } = workflow;
  // The weekly jobs (flake, performance) run on the schedule and on demand, never for a change.
  const weekly = (name) => /^github\.event_name == 'schedule' \|\|/.test(jobs[name].if ?? '');
  assert.ok(weekly('flake') && weekly('performance'));
  const others = Object.keys(jobs).filter((name) => name !== 'required' && !weekly(name));
  assert.deepEqual([...jobs.required.needs].sort(), others.sort());
  assert.match(jobs.required.if, /always\(\)/, 'it reports even when a job it needs failed');
});

// App map drift (FUT-11) only reads: a weekly or requested walk of each pack of an environment
// qa-config names, with no secret, no write permission and no part in the checks of a change.
test('the app map drift workflow reads only, on a schedule, in an environment qa-config names', () => {
  const text = readFileSync(join(WORKFLOWS, 'app-map-drift.yml'), 'utf8');
  const flow = parse(text);
  assert.deepEqual(Object.keys(flow.on).sort(), ['schedule', 'workflow_dispatch']);
  assert.deepEqual(flow.permissions, {});
  for (const [name, job] of Object.entries(flow.jobs)) {
    assert.deepEqual(job.permissions, { contents: 'read' }, name);
  }
  assert.doesNotMatch(text, /\$\{\{\s*secrets\./);
  const environments = JSON.parse(readFileSync(join(REPO_ROOT, 'qa-config.example.json'), 'utf8'))
    .app.environments;
  const environment = environments[flow.env.QA_ENV];
  assert.ok(environment, `qa-config names the environment ${flow.env.QA_ENV}`);
  const commands = Object.values(flow.jobs).flatMap((job) =>
    (job.steps ?? []).filter((step) => typeof step.run === 'string').map((step) => step.run.trim()),
  );
  assert.ok(commands.includes('npm run app:drift'));
  // Every local pack of the environment is started before the walk; a public one needs nothing.
  for (const [pack, entry] of Object.entries(environment.packs)) {
    if (/^https?:\/\/localhost[:/]/.test(entry.base_url)) {
      const up = commands.indexOf(`npm run ${pack}:up`);
      assert.ok(up >= 0 && up < commands.indexOf('npm run app:drift'), `${pack} is started first`);
    }
  }
});

// A model in CI (FUT-18, ADR 0016). A workflow that runs the triage summary, or names its key, keeps
// to these limits; each one is a finding when it is broken.
const SUMMARY_KEY = 'QA_SUMMARY_API_KEY';
const SUMMARY_RUN = /^npm run triage:summary(?:\s|$)/;
const SUMMARY_FILES = /^reports\/latest-main\/triage-summary(?:-requests)?\.(?:md|json)$/;

/** What a workflow that calls the summary's model breaks, one line per problem. */
export function summaryProblems(flow) {
  const problems = [];
  const names = (node) => JSON.stringify(node ?? {}).includes(SUMMARY_KEY);
  if (JSON.stringify(Object.keys(flow.on ?? {})) !== '["schedule"]')
    problems.push('it runs on more than the schedule');
  if (JSON.stringify(flow.permissions) !== '{}') problems.push('the workflow has permissions');
  if (names(flow.env)) problems.push('the key is in the environment of the workflow');
  for (const [id, job] of Object.entries(flow.jobs ?? {})) {
    const say = (text) => problems.push(`${id}: ${text}`);
    const steps = job.steps ?? [];
    if (job.if !== "github.ref == 'refs/heads/main'") say('it runs on more than main');
    if (job['continue-on-error'] !== true) say('its failure fails the run');
    if (job.needs !== undefined) say('a job waits for another');
    const scopes = Object.entries(job.permissions ?? { all: 'write' });
    if (scopes.some(([, access]) => access !== 'read')) say('a permission is not read-only');
    if (names({ ...job, steps: [] })) say('the key is outside a step');
    for (const step of steps) {
      if (names(step) && !SUMMARY_RUN.test(step.run ?? '')) say('another step holds the key');
      if (/^actions\/upload-artifact@/.test(step.uses ?? '')) {
        const paths = String(step.with?.path ?? '').split('\n');
        if (!paths.filter(Boolean).every((path) => SUMMARY_FILES.test(path.trim())))
          say('the artifact holds more than the summary and its requests');
      }
    }
  }
  return problems;
}

const summaryFlow = () => parse(readFileSync(join(WORKFLOWS, 'triage-summary.yml'), 'utf8'));

test('the triage summary workflow keeps to the limits of a job that calls a model', () => {
  const flow = summaryFlow();
  assert.deepEqual(summaryProblems(flow), []);
  const steps = Object.values(flow.jobs).flatMap((job) => job.steps);
  const summary = steps.filter((step) => SUMMARY_RUN.test(step.run ?? ''));
  assert.equal(summary.length, 1);
  assert.deepEqual(summary[0].env, {
    QA_SUMMARY_PROVIDER: 'anthropic',
    QA_SUMMARY_MODEL: 'claude-haiku-5-5',
    [SUMMARY_KEY]: `\${{ secrets.${SUMMARY_KEY} }}`,
  });
  assert.equal(steps.filter((step) => String(step.uses).includes('upload-artifact')).length, 1);
});

test('each broken limit of the summary workflow is a finding', () => {
  const findings = (change) => {
    const flow = summaryFlow();
    change(flow, flow.jobs.summary);
    return summaryProblems(flow);
  };
  const key = { [SUMMARY_KEY]: 'x' };
  const upload = (job) => job.steps.find((step) => String(step.uses).includes('upload-artifact'));
  for (const [change, expected] of [
    [(flow) => (flow.on.pull_request = null), /more than the schedule/],
    [(flow) => (flow.on.workflow_dispatch = null), /more than the schedule/],
    [(flow) => delete flow.permissions, /the workflow has permissions/],
    [(flow) => (flow.env = key), /environment of the workflow/],
    [(flow, job) => delete job.if, /more than main/],
    [(flow, job) => delete job['continue-on-error'], /fails the run/],
    [(flow, job) => (job.needs = ['other']), /waits/],
    [(flow, job) => (job.permissions.issues = 'write'), /not read-only/],
    [(flow, job) => delete job.permissions, /not read-only/],
    [(flow, job) => (job.env = key), /outside a step/],
    [(flow, job) => (job.steps[2].env = key), /another step holds the key/],
    [(flow, job) => (upload(job).with.path = 'reports/'), /artifact holds more/],
  ]) {
    const found = findings(change);
    assert.equal(found.length, 1, `${expected}: ${found}`);
    assert.match(found[0], expected);
  }
  // Look-alike: another variable in another step is not the key.
  assert.deepEqual(
    findings((flow, job) => (job.steps[2].env = { QA_SUMMARY_MODEL: 'x' })),
    [],
  );
});

test('no other workflow and no Jenkins build runs the summary or names its key', () => {
  const others = workflowFiles().filter((name) => name !== 'triage-summary.yml');
  assert.ok(others.includes('ci.yml'));
  for (const text of [
    ...others.map((name) => readFileSync(join(WORKFLOWS, name), 'utf8')),
    jenkinsfile,
  ]) {
    assert.doesNotMatch(text, /triage:summary|QA_SUMMARY_/);
  }
});

test('the summary workflow triages every report the quality gate of the run read', () => {
  const reportsOf = (command) => [...command.matchAll(/--report (\S+)/g)].map(([, file]) => file);
  const gate = workflowCommands().find((line) => line.startsWith('npm run quality:gate'));
  const triage = summaryFlow()
    .jobs.summary.steps.map((step) => step.run ?? '')
    .find((run) => run.startsWith('npm run triage '));
  assert.deepEqual(
    reportsOf(triage),
    reportsOf(gate).map((file) => `reports/latest-main/${file}`),
  );
});

// Cited keys over the network (FUT-17): the gates cannot reach such a tracker, so a scheduled job
// does. It only reads, has a time limit, takes the variables the adapters read by default, and no
// check of a change waits for it.
test('the cited status workflow reads a network tracker on a schedule, with a time limit', () => {
  const flow = parse(readFileSync(join(WORKFLOWS, 'cited-status.yml'), 'utf8'));
  assert.deepEqual(Object.keys(flow.on).sort(), ['schedule', 'workflow_dispatch']);
  assert.deepEqual(flow.permissions, {});
  const [job, ...others] = Object.values(flow.jobs);
  assert.deepEqual(others, []);
  assert.deepEqual(job.permissions, { contents: 'read', issues: 'read' });
  assert.ok(Number.isInteger(job['timeout-minutes']) && job['timeout-minutes'] <= 15);
  const check = job.steps.find((step) => step.run === 'npm run cited-status -- --online');
  assert.ok(check, 'the step runs the check with --online');
  assert.deepEqual(Object.keys(check.env).sort(), ['GITHUB_TOKEN', 'JIRA_TOKEN', 'JIRA_USER']);
  assert.equal(
    check.env.GITHUB_TOKEN,
    '${{ github.token }}',
    'the token of the run, no new secret',
  );
  for (const step of job.steps.filter((s) => s !== check)) assert.equal(step.env, undefined);
});

test('the weekly Jenkins build reads a network tracker without stopping the lanes', () => {
  const stage = /stage\('Cited keys'\) \{([\s\S]*?)\n {4}\}\n/.exec(jenkinsfile)?.[1] ?? '';
  assert.match(stage, /when \{ expression \{ flakeBuild\(\) \} \}/);
  assert.match(
    stage,
    /catchError\(buildResult: 'FAILURE', stageResult: 'FAILURE'\) \{\s+shell 'npm run cited-status -- --online'/,
  );
  assert.ok(
    jenkinsfile.indexOf("stage('Cited keys')") < jenkinsfile.indexOf("stage('Flake lane')"),
  );
});

// The workflows on the local machine (CI-05): `act` runs each job in a container of the image
// `.actrc` maps to its runner label, on the compose network, where Juice Shop answers by its service
// name; and it sets ACT, which skips the artifact steps its artifact server cannot serve.
const actrc = readFileSync(join(REPO_ROOT, '.actrc'), 'utf8')
  .split('\n')
  .map((line) => line.trim())
  .filter((line) => line && !line.startsWith('#'));
const compose = parse(readFileSync(join(REPO_ROOT, 'docker', 'compose.yml'), 'utf8'));

/** The artifact steps of a workflow that would also run under act. */
export function artifactStepsUnderAct(workflowText) {
  const { jobs = {} } = parse(workflowText) ?? {};
  return Object.entries(jobs).flatMap(([job, { steps = [] }]) =>
    steps
      .filter((step) => /^actions\/(?:upload|download)-artifact@/.test(step.uses ?? ''))
      .filter((step) => !/!\s*env\.ACT\b/.test(String(step.if ?? '')))
      .map((step) => `${job}: ${step.uses.split('@')[0]}`),
  );
}

test('an artifact step without the act guard is a finding', () => {
  const step = (uses, condition) => ({ jobs: { t: { steps: [{ uses, if: condition }] } } });
  const yaml = (doc) => JSON.stringify(doc);
  const upload = `actions/upload-artifact@${'a'.repeat(40)}`;
  assert.equal(artifactStepsUnderAct(yaml(step(upload, 'always()'))).length, 1);
  assert.equal(artifactStepsUnderAct(yaml(step(upload))).length, 1);
  assert.equal(artifactStepsUnderAct(yaml(step(upload, '${{ env.ACT }}'))).length, 1);
  assert.deepEqual(artifactStepsUnderAct(yaml(step(upload, '${{ always() && !env.ACT }}'))), []);
  assert.deepEqual(artifactStepsUnderAct(yaml(step(`actions/checkout@${'b'.repeat(40)}`))), []);
});

test('no workflow runs an artifact step under act', () => {
  for (const name of workflowFiles()) {
    assert.deepEqual(artifactStepsUnderAct(readFileSync(join(WORKFLOWS, name), 'utf8')), [], name);
  }
});

test('.actrc gives every runner label of every workflow an image', () => {
  const mapped = actrc.map((line) => /^-P\s+([\w.-]+)=\S+$/.exec(line)?.[1]).filter(Boolean);
  const labels = workflowFiles().flatMap((name) =>
    Object.values(parse(readFileSync(join(WORKFLOWS, name), 'utf8')).jobs).map(
      (job) => job['runs-on'],
    ),
  );
  assert.ok(labels.length > 5);
  for (const label of new Set(labels)) assert.ok(mapped.includes(label), label);
});

test('.actrc runs one job at a time on the host network, where Juice Shop is at its CI URL', () => {
  // Every job shares the one Juice Shop of the host, which the destructive lane restarts.
  assert.ok(actrc.includes('--concurrent-jobs 1'), 'one job at a time');
  // The published port binds the host's loopback, which only the host network reaches; the
  // service name would change the origin the application sees (Juice Shop offers its Google
  // login on localhost only).
  assert.ok(actrc.includes('--network host'), 'the host network');
  assert.ok(!actrc.some((line) => /_BASE_URL=/.test(line)), 'no base URL of its own');
  const ci = JSON.parse(readFileSync(join(REPO_ROOT, 'qa-config.example.json'), 'utf8')).app
    .environments.ci.packs['juice-shop'].base_url;
  const published = compose.services['juice-shop'].ports[0].split(':');
  assert.equal(ci, `http://localhost:${published.at(-2)}`, 'CI reaches the published port');
  assert.equal(published[0], '127.0.0.1');
});
