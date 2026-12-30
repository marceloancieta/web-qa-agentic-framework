// The create-web-qa package (FUT-02): what it ships, how its documents keep their links, and the
// project it generates.
import { spawnSync } from 'node:child_process';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { parse } from 'yaml';
import { create, GITIGNORE, projectName } from '../index.mjs';
import { buildPackage, shippedFiles } from '../../../scripts/create-package.mjs';
import { REPO_ROOT } from '../../../scripts/lib/cli.mjs';
import { gitEnv } from '../../../scripts/lib/git.mjs';
import { mentions } from '../../../scripts/lib/pack-removal.mjs';
import {
  FRAMEWORK_REPOSITORY,
  linkRecords,
  nestedLinks,
  PACKAGE_DIR,
  readRecord,
} from '../../../scripts/lib/product.mjs';
import { ownProject } from '../../../scripts/own-project.mjs';
import { removeApp, trackedRepository } from '../../../scripts/remove-app.mjs';

const readJson = (path) => JSON.parse(readFileSync(join(REPO_ROOT, path), 'utf8'));

/**
 * shippedFiles reads `git ls-files`, so the tests of what ships need the tree to be a checkout of its
 * own. A Stryker sandbox (`npm run mutation`) is a copy under the ignored `.stryker-tmp/` of the
 * repository, where git lists nothing; there they are skipped.
 */
function notOwnCheckout() {
  const run = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    cwd: REPO_ROOT,
    env: gitEnv(),
    encoding: 'utf8',
  });
  if (run.status === 0 && resolve(run.stdout.trim()) === resolve(REPO_ROOT)) return false;
  return 'the tree is not a git checkout of its own, such as a Stryker sandbox';
}
const SHIPPED = { skip: notOwnCheckout() };

test('the package ships the product: these top-level entries, and nothing else', SHIPPED, () => {
  const top = [...new Set(shippedFiles().map((file) => file.split('/')[0]))].sort();
  assert.deepEqual(top, [
    '.actrc',
    '.claude',
    '.editorconfig',
    '.env.example',
    '.gitattributes',
    '.githooks',
    '.github',
    '.gitignore',
    '.mcp.json',
    '.nvmrc',
    '.prettierignore',
    '.prettierrc.json',
    'AGENTS.md',
    'CLAUDE.md',
    'Jenkinsfile',
    'LICENSE',
    'NOTICE',
    'apps',
    'audit-known.json',
    'docker',
    'docs',
    'eslint.config.mjs',
    'fixtures',
    'helpers',
    'install-scripts-known.json',
    'package-lock.json',
    'package.json',
    'playwright.config.ts',
    'qa-config.example.json',
    'schemas',
    'scripts',
    'stryker.config.mjs',
    'stryker.hooks.config.mjs',
    'tsconfig.json',
  ]);
});

test(
  'the product includes the agent setup, templates, core and gates, and leaves out the records',
  SHIPPED,
  () => {
    const files = new Set(shippedFiles());
    for (const file of [
      '.claude/rules/modes.md',
      '.claude/skills/qa-design/SKILL.md',
      '.claude/agents/ui-spec-reviewer.md',
      '.claude/hooks/secret-guard.mjs',
      '.claude/settings.json',
      'docs/templates/registry.md',
      'docs/guides/adopting.md',
      'docs/repository-settings.md',
      'helpers/devices.ts',
      'fixtures/index.ts',
      'scripts/lint-suite.mjs',
      'scripts/framework-update.mjs',
      '.github/workflows/ci.yml',
    ])
      assert.ok(files.has(file), `${file} is shipped`);
    const docs = [...files].filter((file) => file.startsWith('docs/'));
    for (const file of [...files])
      assert.ok(!file.startsWith(`${PACKAGE_DIR}/`), `${file}: the package's own source`);
    assert.ok(!docs.some((file) => file.startsWith('docs/adr/')), 'no decision of the framework');
    for (const file of [
      'docs/backlog.md',
      'CHANGELOG.md',
      'CONTRIBUTING.md',
      'SECURITY.md',
      'CODE_OF_CONDUCT.md',
      'scripts/__tests__/community-files.test.mjs',
      'README.md',
      '.github/workflows/publish.yml',
      'scripts/create-package.mjs',
    ])
      assert.ok(!files.has(file), `${file} is the framework's own`);
  },
);

test('no suite that ships imports the package, which does not ship', SHIPPED, () => {
  const importing = shippedFiles().filter(
    (file) =>
      /\.(?:mjs|js|ts|mts)$/.test(file) &&
      /(?:from|import\()\s*'[^']*packages\/create-web-qa\//.test(
        readFileSync(join(REPO_ROOT, file), 'utf8'),
      ),
  );
  assert.deepEqual(importing, []);
});

test('links and paths into a development record point at the framework at the release tag', () => {
  const at = (path) => `${FRAMEWORK_REPOSITORY}/blob/v1.2.3/${path}`;
  const text = [
    'See [the backlog](docs/backlog.md#v020) and [ADR 0005](../adr/0005-layers.md).',
    'Owner: `docs/backlog.md`. Kept: `docs/architecture.md`, [guide](guides/running-tests.md).',
    'A folder `docs/adr/` and a [site](https://example.com/docs/backlog.md) stay.',
  ].join('\n');
  assert.equal(
    linkRecords(text, 'docs/guides/x.md', 'v1.2.3'),
    [
      `See [the backlog](docs/backlog.md#v020) and [ADR 0005](${at('docs/adr/0005-layers.md')}).`,
      `Owner: [docs/backlog.md](${at('docs/backlog.md')}). Kept: \`docs/architecture.md\`, [guide](guides/running-tests.md).`,
      'A folder `docs/adr/` and a [site](https://example.com/docs/backlog.md) stay.',
    ].join('\n'),
  );
  // From the root, the same relative link is a record.
  assert.equal(
    linkRecords('[backlog](docs/backlog.md#v020)', 'AGENTS.md', 'v1.2.3'),
    `[backlog](${at('docs/backlog.md')}#v020)`,
  );
});

test('a path that is the text of a link stays as text, and the link leads to the record', () => {
  const at = (path) => `${FRAMEWORK_REPOSITORY}/blob/v1.2.3/${path}`;
  const linked = (text, file = 'AGENTS.md') => linkRecords(text, file, 'v1.2.3');
  assert.equal(
    linked('[`docs/backlog.md`](docs/backlog.md), [the `CHANGELOG.md` of it](CHANGELOG.md#v1)'),
    `[\`docs/backlog.md\`](${at('docs/backlog.md')}), [the \`CHANGELOG.md\` of it](${at('CHANGELOG.md')}#v1)`,
  );
  assert.equal(
    linked('[`CONTRIBUTING.md`](../CONTRIBUTING.md)', 'docs/repository-settings.md'),
    `[\`CONTRIBUTING.md\`](${at('CONTRIBUTING.md')})`,
  );
  // The text of a link that is not a record, an anchor of the page and a site.
  for (const same of [
    '[`docs/backlog.md`](docs/architecture.md)',
    '[`docs/backlog.md`](#open-work)',
    '[`docs/backlog.md`](https://example.com/x)',
  ])
    assert.equal(linked(same), same);
  // Brackets that are not a link do not protect the path in them.
  assert.equal(linked('[see `SECURITY.md`]'), `[see [SECURITY.md](${at('SECURITY.md')})]`);
});

test('a link inside a link is found; an image in a link, code and separate links are not', () => {
  const nested = '[[docs/backlog.md](https://x.test/a)](https://x.test/a)';
  assert.deepEqual(nestedLinks(`See ${nested} now.`), [nested]);
  assert.equal(nestedLinks('[see [a](b) and more](c)').length, 1);
  for (const fine of [
    '[![CI](https://x.test/badge.svg)](https://x.test/runs)',
    '[a](b) and [c](d)',
    '[[1] note](c)',
    '- [ ] a task with [a](b)',
    '`[[a](b)](c)`',
    '```md\n[[a](b)](c)\n```\n',
  ])
    assert.deepEqual(nestedLinks(fine), [], fine);
});

/** A repository of its own with the package's source and `files`, for the build to read. */
function frameworkWith(files) {
  const root = mkdtempSync(join(tmpdir(), 'framework-'));
  mkdirSync(join(root, 'docs'));
  cpSync(join(REPO_ROOT, PACKAGE_DIR), join(root, PACKAGE_DIR), { recursive: true });
  for (const [file, text] of Object.entries(files)) writeFileSync(join(root, file), text);
  for (const args of [
    ['init', '-q'],
    ['add', '-A'],
  ])
    assert.equal(spawnSync('git', args, { cwd: root, env: gitEnv() }).status, 0);
  return root;
}

test('the build refuses a document with a link inside a link, and links the records of the rest', () => {
  const out = () => mkdtempSync(join(tmpdir(), 'built-'));
  const good = frameworkWith({ 'docs/a.md': 'See [`CHANGELOG.md`](../CHANGELOG.md).\n' });
  const { dir } = buildPackage(good, out());
  assert.match(
    readFileSync(join(dir, 'template', 'docs', 'a.md'), 'utf8'),
    /^See \[`CHANGELOG\.md`\]\(https:\/\/\S+\/CHANGELOG\.md\)\.\n$/,
  );
  const bad = frameworkWith({ 'docs/a.md': 'See [the [guide](a.md)](b.md).\n' });
  assert.throws(() => buildPackage(bad, out()), /inside a link:\n {2}docs\/a\.md: \[the \[guide/);
});

/** Every file under `dir`, relative to it, with `/` between folders. */
const filesUnder = (dir) =>
  readdirSync(dir, { recursive: true, withFileTypes: true })
    .filter((entry) => entry.isFile())
    .map((entry) => relative(dir, join(entry.parentPath, entry.name)).replaceAll('\\', '/'));

/** The project the package of this checkout makes, with or without the examples. */
function made(options) {
  const { dir } = buildPackage(REPO_ROOT, mkdtempSync(join(tmpdir(), 'built-')));
  const target = join(mkdtempSync(join(tmpdir(), 'made-')), 'shop-qa');
  const removed = JSON.parse(readFileSync(join(dir, 'examples.json'), 'utf8'));
  const { code, lines } = create(join(dir, 'template'), target, {
    version: '9.9.9',
    repository: FRAMEWORK_REPOSITORY,
    removed,
    examples: options?.examples ? join(dir, 'examples') : null,
  });
  assert.equal(code, 0, lines.join('\n'));
  const read = (path) => readFileSync(join(target, path), 'utf8');
  return { target, removed, read, paths: filesUnder(target) };
}

test('a new project names no example and nothing that publishes the package', SHIPPED, () => {
  const { read, paths, removed } = made();
  assert.ok(removed.length > 0);
  assert.deepEqual(mentions({ paths, read }, removed), []);
  assert.ok(!paths.some((path) => path.startsWith('apps/')));
  assert.deepEqual(JSON.parse(read('.web-qa.json')).removed, removed);

  const manifest = JSON.parse(read('package.json'));
  const framework = readJson('package.json');
  assert.equal(manifest.name, 'shop-qa');
  assert.equal(manifest.author, undefined);
  assert.equal(manifest.description, undefined);
  assert.ok(!Object.keys(manifest.scripts).some((name) => name.startsWith('create:')));
  assert.equal(JSON.parse(read('qa-config.example.json')).project.name, 'shop-qa');
  for (const path of paths.filter((file) => /\.(?:md|ya?ml|json)$/.test(file))) {
    const text = read(path);
    assert.ok(!text.includes(framework.author), `${path} names the framework's author`);
    assert.doesNotMatch(
      text,
      /framework-only|create:(?:pack|publish|check)|npm stage publish/,
      path,
    );
  }
  // The README is the project's, and says once which release it is based on.
  assert.match(read('README.md'), /^# shop-qa\n/);
  assert.equal(read('README.md').match(/release v9\.9\.9/g).length, 1);
  assert.doesNotMatch(read('README.md'), /\{\{|badge/);
  for (const [, path] of read('README.md').matchAll(/\]\((?!https:)([^)#]+)/g))
    assert.ok(paths.includes(path), `the README links to ${path}`);
});

test(
  'a project with the examples has them whole, and still nothing of the package',
  SHIPPED,
  () => {
    const { read, paths, removed } = made({ examples: true });
    const packs = shippedFiles().filter((path) => path.startsWith('apps/'));
    assert.ok(packs.length > 0);
    for (const path of packs) assert.ok(paths.includes(path), path);
    for (const { name } of removed) {
      assert.ok(read('README.md').includes(`apps/${name}/README.md`), name);
      assert.ok(read('CLAUDE.md').includes(`${name}-ui`), name);
    }
    assert.ok(
      Object.keys(JSON.parse(read('qa-config.example.json')).app.environments.ci.packs).length,
    );
    assert.equal(JSON.parse(read('qa-config.example.json')).project.name, 'shop-qa');
    assert.equal(JSON.parse(read('.web-qa.json')).removed, undefined);
    assert.doesNotMatch(read('.github/workflows/ci.yml'), /new-project|framework-only/);
  },
);

// `required` counts a skipped job as red, so a job that is only the framework's skips its steps in a
// copy of the repository and never itself (FUT-21).
test('the check of a new project runs in the framework only, and is green in a copy', () => {
  const file = join(REPO_ROOT, '.github', 'workflows', 'ci.yml');
  const job = parse(readFileSync(file, 'utf8')).jobs['new-project'];
  assert.equal(job.if, undefined);
  assert.match(job.env.FRAMEWORK, /^\$\{\{ github\.repository == '[\w-]+\/[\w-]+' \}\}$/);
  for (const step of job.steps) assert.match(step.if, /^(?:\$\{\{ )?env\.FRAMEWORK == 'true'/);
});

test('the package is the framework release: same version, its repository, its bin and files', () => {
  const manifest = readJson(`${PACKAGE_DIR}/package.json`);
  assert.equal(manifest.name, 'create-web-qa');
  assert.equal(manifest.version, readJson('package.json').version);
  assert.equal(manifest.repository.url, FRAMEWORK_REPOSITORY);
  assert.deepEqual(manifest.bin, { 'create-web-qa': 'index.mjs' });
  assert.deepEqual(manifest.files, ['index.mjs', 'template/', 'examples/', 'examples.json']);
  assert.equal(readJson('package.json').scripts['create:pack'], 'node scripts/create-package.mjs');
});

/** A template folder like the one the package carries, small. */
function template() {
  const dir = mkdtempSync(join(tmpdir(), 'template-'));
  writeFileSync(
    join(dir, 'package.json'),
    JSON.stringify({ name: 'web-qa-agentic-framework', version: '9.9.9', scripts: { gates: 'x' } }),
  );
  writeFileSync(
    join(dir, 'package-lock.json'),
    JSON.stringify({
      name: 'web-qa-agentic-framework',
      version: '9.9.9',
      lockfileVersion: 3,
      packages: {
        '': { name: 'web-qa-agentic-framework', version: '9.9.9', license: 'x' },
        'node_modules/a': { version: '1.0.0' },
      },
    }),
  );
  writeFileSync(join(dir, GITIGNORE), 'node_modules/\n');
  mkdirSync(join(dir, 'docs'));
  writeFileSync(join(dir, 'docs', 'a.md'), '# A\n');
  return dir;
}

test('a project is created from the template, named after its folder, with its release recorded', () => {
  const target = join(mkdtempSync(join(tmpdir(), 'created-')), 'Shop QA');
  const { code, lines } = create(template(), target, {
    version: '0.2.0',
    repository: FRAMEWORK_REPOSITORY,
  });
  assert.equal(code, 0, lines.join('\n'));
  assert.equal(readFileSync(join(target, '.gitignore'), 'utf8'), 'node_modules/\n');
  assert.ok(!existsSync(join(target, GITIGNORE)));
  assert.ok(existsSync(join(target, 'docs', 'a.md')));
  assert.deepEqual(JSON.parse(readFileSync(join(target, 'package.json'), 'utf8')), {
    name: 'shop-qa',
    version: '0.0.0',
    scripts: { gates: 'x' },
    private: true,
  });
  // The lockfile names the project too, so the first install leaves it as it was committed.
  assert.deepEqual(JSON.parse(readFileSync(join(target, 'package-lock.json'), 'utf8')), {
    name: 'shop-qa',
    version: '0.0.0',
    lockfileVersion: 3,
    packages: {
      '': { name: 'shop-qa', version: '0.0.0', license: 'x' },
      'node_modules/a': { version: '1.0.0' },
    },
  });
  assert.deepEqual(JSON.parse(readFileSync(join(target, '.web-qa.json'), 'utf8')), {
    repository: FRAMEWORK_REPOSITORY,
    release: 'v0.2.0',
  });
  assert.match(lines[0], /from web-qa v0\.2\.0/);
  assert.match(lines.join('\n'), /npm ci --ignore-scripts/);
});

test('a folder that holds files is refused, an empty one is used, and a name is always valid', () => {
  const options = { version: '0.2.0', repository: FRAMEWORK_REPOSITORY };
  const used = mkdtempSync(join(tmpdir(), 'used-'));
  writeFileSync(join(used, 'notes.txt'), 'mine\n');
  assert.equal(create(template(), used, options).code, 1);
  assert.equal(readFileSync(join(used, 'notes.txt'), 'utf8'), 'mine\n');
  assert.equal(create(template(), mkdtempSync(join(tmpdir(), 'empty-')), options).code, 0);
  assert.equal(create(template(), undefined, options).code, 2);
  assert.equal(projectName('/tmp/My Tests!'), 'my-tests');
  assert.equal(projectName('/tmp/___'), 'web-qa-project');
});

test('a package name trims its ends, and a long run of hyphens costs linear time', () => {
  assert.equal(projectName('/tmp/--My Tests--'), 'my-tests');
  assert.equal(projectName('/tmp/._x.-'), 'x.');
  assert.equal(projectName('/tmp/a--b'), 'a--b');
  const run = '-'.repeat(50_000);
  const started = performance.now();
  assert.equal(projectName(`/tmp/a${run}b`), `a${run}b`);
  // Retrying from every hyphen would take seconds here; the trim by position takes milliseconds.
  assert.ok(performance.now() - started < 500, 'trimming a long hyphen run is not quadratic');
});

// A copy of the GitHub template reaches the same place in two commands.
test('a copy of the repository becomes the project npm create makes', SHIPPED, () => {
  const copy = mkdtempSync(join(tmpdir(), 'copy-'));
  for (const path of trackedRepository(REPO_ROOT).paths) {
    mkdirSync(dirname(join(copy, path)), { recursive: true });
    cpSync(join(REPO_ROOT, path), join(copy, path));
  }
  for (const args of [
    ['init', '-q'],
    ['add', '-A'],
  ])
    assert.equal(spawnSync('git', args, { cwd: copy, env: gitEnv() }).status, 0);
  assert.equal(ownProject(copy, { name: 'No Name' }).code, 2);
  const plan = ownProject(copy, { name: 'shop-qa' });
  assert.match(plan.lines.at(-1), /^Nothing changed/);
  assert.ok(existsSync(join(copy, 'CHANGELOG.md')));

  assert.equal(removeApp(copy, { examples: true, write: true }).code, 0);
  assert.equal(ownProject(copy, { name: 'shop-qa', write: true }).code, 0);
  const { target, read, paths } = made();
  const version = readJson('package.json').version;
  // The package is built as release 9.9.9, or links to the one its manifest names.
  const same = (text) => text.replaceAll('v9.9.9', `v${version}`);
  const files = filesUnder(copy).filter((path) => !path.startsWith('.git/'));
  assert.deepEqual(files.sort(), paths.sort());
  for (const path of paths.filter((file) => file !== '.web-qa.json'))
    assert.equal(readFileSync(join(copy, path), 'utf8'), same(read(path)), path);
  assert.deepEqual(readRecord(copy), { ...readRecord(target), release: `v${version}` });
});
